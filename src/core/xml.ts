/**
 * Minimal XML reader for SVG import. The browser parser needs a DOM, which the
 * core must not depend on. Text content is kept only for `style` elements.
 */
export interface XmlElement {
  readonly name: string
  readonly attributes: ReadonlyMap<string, string>
  readonly children: XmlElement[]
  text: string
}

export class XmlError extends Error {
  override readonly name = 'XmlError'
}

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) => {
    if (name) return NAMED_ENTITIES[name] ?? whole
    const code = hex ? parseInt(hex, 16) : parseInt(decimal, 10)
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

const NAME = /[^\s/>=<"']+/y
const ATTRIBUTE = /\s+([^\s/>=<"']+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y
const SVG_PREFIX = /\sxmlns:([^\s=]+)\s*=\s*["']http:\/\/www\.w3\.org\/2000\/svg["']/
const TAG_END = /\s*(\/?)>/y

function matchAt(pattern: RegExp, source: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index
  return pattern.exec(source)
}

/** Returns the index just past `end`, searching from `from`. */
function skipPast(source: string, end: string, from: number): number {
  const at = source.indexOf(end, from)
  if (at < 0) throw new XmlError(`Missing "${end}"`)
  return at + end.length
}

function skipDoctype(source: string, from: number): number {
  const bracket = source.indexOf('[', from)
  const close = source.indexOf('>', from)
  if (bracket < 0 || close < bracket) return skipPast(source, '>', from)
  return skipPast(source, '>', skipPast(source, ']', bracket))
}

/** Parses a document and returns its root element. Throws XmlError. */
export function parseXml(source: string): XmlElement {
  const svgPrefix = SVG_PREFIX.exec(source)?.[1] ?? 'svg'
  // Other prefixes stay on the name, so foreign elements never match.
  const localName = (name: string) =>
    name.startsWith(`${svgPrefix}:`) ? name.slice(svgPrefix.length + 1) : name
  const document: XmlElement = { name: '', attributes: new Map(), children: [], text: '' }
  const stack: XmlElement[] = [document]
  let i = 0

  while (i < source.length) {
    const parent = stack[stack.length - 1]!
    const open = source.indexOf('<', i)
    const textEnd = open < 0 ? source.length : open
    if (parent.name === 'style') parent.text += decode(source.slice(i, textEnd))
    if (open < 0) break
    i = open

    if (source.startsWith('<!--', i)) {
      i = skipPast(source, '-->', i + 4)
    } else if (source.startsWith('<![CDATA[', i)) {
      const end = skipPast(source, ']]>', i + 9)
      if (parent.name === 'style') parent.text += source.slice(i + 9, end - 3)
      i = end
    } else if (source.startsWith('<?', i)) {
      i = skipPast(source, '?>', i + 2)
    } else if (source.startsWith('<!', i)) {
      i = skipDoctype(source, i)
    } else if (source.startsWith('</', i)) {
      const end = skipPast(source, '>', i)
      const name = localName(source.slice(i + 2, end - 1).trim())
      if (stack.length < 2 || parent.name !== name) throw new XmlError(`Unexpected </${name}>`)
      stack.pop()
      i = end
    } else {
      const name = matchAt(NAME, source, i + 1)
      if (!name) throw new XmlError('Malformed tag')
      i = NAME.lastIndex
      const attributes = new Map<string, string>()
      for (let m = matchAt(ATTRIBUTE, source, i); m; m = matchAt(ATTRIBUTE, source, i)) {
        attributes.set(m[1]!, decode(m[2] ?? m[3] ?? ''))
        i = ATTRIBUTE.lastIndex
      }
      const end = matchAt(TAG_END, source, i)
      if (!end) throw new XmlError(`Malformed <${name[0]}> tag`)
      i = TAG_END.lastIndex
      const element: XmlElement = {
        name: localName(name[0]),
        attributes,
        children: [],
        text: '',
      }
      parent.children.push(element)
      if (!end[1]) stack.push(element)
    }
  }

  if (stack.length > 1) throw new XmlError(`Missing </${stack[stack.length - 1]!.name}>`)
  const root = document.children[0]
  if (!root) throw new XmlError('No root element')
  return root
}
