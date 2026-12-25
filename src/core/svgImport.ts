/**
 * SVG import: shapes and paths to millimetre polylines.
 *
 * Every visible shape is cut along its outline whatever its fill or stroke.
 * Anything that cannot be cut faithfully is reported as a warning.
 */
import { flattenArc, flattenCubic, flattenEllipse, flattenQuadratic } from './flatten'
import {
  IDENTITY,
  applyMatrix,
  computeBounds,
  dedupePoints,
  multiply,
  rotation,
  type Bounds,
  type Matrix,
  type Point,
  type Polyline,
} from './geometry'
import { parseXml, XmlError, type XmlElement } from './xml'

export interface SvgImportOptions {
  /** Largest allowed gap between a curve and its chords. */
  readonly chordToleranceMm?: number
}

export interface SvgImportResult {
  readonly polylines: readonly Polyline[]
  readonly bounds: Bounds | null
  readonly warnings: readonly string[]
}

export class SvgImportError extends Error {
  override readonly name = 'SvgImportError'
}

/** CSS fixes one inch at 96 px. */
const MM_PER_PX = 25.4 / 96

/** One kilometre. Anything further out is a broken file, not artwork. */
const MAX_COORDINATE_MM = 1_000_000

const PX_PER_UNIT: Record<string, number> = {
  '': 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  pt: 96 / 72,
  pc: 16,
  em: 16,
  rem: 16,
  ex: 8,
}

const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?'
const LENGTH = new RegExp(`^\\s*(${NUMBER})\\s*([a-z]*|%)\\s*$`, 'i')

/** Converts a length to user units, or returns null when absent or invalid. */
function parseLength(text: string | undefined, percentOf: number | null): number | null {
  const match = text === undefined ? null : LENGTH.exec(text)
  if (!match) return null
  const value = Number(match[1])
  if (match[2] === '%') return percentOf === null ? null : (value / 100) * percentOf
  const scale = PX_PER_UNIT[match[2]!.toLowerCase()]
  return scale === undefined ? null : value * scale
}

function parseNumbers(text: string | undefined): number[] {
  return (text?.match(new RegExp(NUMBER, 'gi')) ?? []).map(Number)
}

export function parseTransform(text: string): Matrix {
  let result = IDENTITY
  for (const [, name, args] of text.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)) {
    const v = parseNumbers(args)
    const [a = 0, b, c] = v
    const tan = Math.tan((a * Math.PI) / 180)
    let next: Matrix
    switch (name) {
      case 'matrix':
        if (v.length !== 6) throw new SvgImportError(`Invalid transform: ${text}`)
        next = [v[0]!, v[1]!, v[2]!, v[3]!, v[4]!, v[5]!]
        break
      case 'translate':
        next = [1, 0, 0, 1, a, b ?? 0]
        break
      case 'scale':
        next = [a, 0, 0, b ?? a, 0, 0]
        break
      case 'rotate': {
        const [x, y] = [b ?? 0, c ?? 0]
        next = multiply(multiply([1, 0, 0, 1, x, y], rotation(a)), [1, 0, 0, 1, -x, -y])
        break
      }
      case 'skewX':
        next = [1, 0, tan, 1, 0, 0]
        break
      case 'skewY':
        next = [1, tan, 0, 1, 0, 0]
        break
      default:
        throw new SvgImportError(`Unsupported transform: ${name}`)
    }
    result = multiply(result, next)
  }
  return result
}

interface Viewport {
  readonly width: number
  readonly height: number
}

interface Context {
  readonly matrix: Matrix
  readonly viewport: Viewport
  readonly visible: boolean
}

function parseViewBox(text: string | undefined): [number, number, number, number] | null {
  const [x, y, w, h] = parseNumbers(text)
  if (x === undefined || y === undefined || !w || !h || w < 0 || h < 0) return null
  return [x, y, w, h]
}

/** Maps a viewBox onto a viewport according to preserveAspectRatio. */
function viewBoxMatrix(element: XmlElement, viewport: Viewport): Matrix {
  const box = parseViewBox(element.attributes.get('viewBox'))
  if (!box) return IDENTITY
  const [x, y, w, h] = box
  const sx = viewport.width / w
  const sy = viewport.height / h
  const rule = element.attributes.get('preserveAspectRatio') ?? ''
  if (/\bnone\b/.test(rule)) return [sx, 0, 0, sy, -x * sx, -y * sy]
  const s = /\bslice\b/.test(rule) ? Math.max(sx, sy) : Math.min(sx, sy)
  const align = (keyword: RegExpExecArray | null) =>
    keyword?.[1] === 'Min' ? 0 : keyword?.[1] === 'Max' ? 1 : 0.5
  const ax = align(/x(Min|Mid|Max)/.exec(rule))
  const ay = align(/Y(Min|Mid|Max)/.exec(rule))
  return [
    s,
    0,
    0,
    s,
    (viewport.width - w * s) * ax - x * s,
    (viewport.height - h * s) * ay - y * s,
  ]
}

function rootViewport(root: XmlElement): Viewport {
  const width = parseLength(root.attributes.get('width'), null)
  const height = parseLength(root.attributes.get('height'), null)
  const box = parseViewBox(root.attributes.get('viewBox'))
  // Without a usable size, one viewBox unit is one px. Without a viewBox, fall
  // back to the CSS default size, which only affects percentage lengths.
  const [w, h] = box ? [box[2], box[3]] : [300, 150]
  return {
    width: width ?? (height !== null && box ? (height * w) / h : w),
    height: height ?? (width !== null && box ? (width * h) / w : h),
  }
}

/** Presentation value from the inline style, else from the attribute. */
function presentation(element: XmlElement, property: string): string | undefined {
  const style = element.attributes.get('style') ?? ''
  for (const declaration of style.split(';')) {
    const colon = declaration.indexOf(':')
    if (colon > 0 && declaration.slice(0, colon).trim() === property) {
      return declaration.slice(colon + 1).replace('!important', '').trim()
    }
  }
  return element.attributes.get(property)?.trim()
}

/** Containers whose contents only render when referenced, and non-visual elements. */
const SKIPPED = new Set([
  'defs', 'symbol', 'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient',
  'filter', 'style', 'script', 'title', 'desc', 'metadata', 'view', 'animate', 'animateMotion',
  'animateTransform', 'set',
])

/** Only one child of a switch is drawn. Prefers one with no conditions. */
function chooseAlternative(element: XmlElement): XmlElement | undefined {
  const supported = element.children.filter((child) => !child.attributes.has('requiredExtensions'))
  return supported.find((child) => !child.attributes.has('systemLanguage')) ?? supported[0]
}

class Importer {
  readonly polylines: Polyline[] = []
  readonly warnings = new Set<string>()
  private readonly byId = new Map<string, XmlElement>()
  private readonly activeUses = new Set<XmlElement>()

  constructor(
    private readonly root: XmlElement,
    private readonly tolerance: number,
  ) {
    this.index(root)
  }

  private index(element: XmlElement): void {
    const id = element.attributes.get('id')
    if (id !== undefined && !this.byId.has(id)) this.byId.set(id, element)
    if (element.name === 'style' && /display\s*:\s*none|visibility\s*:|transform\s*:/.test(element.text)) {
      this.warnings.add('Style sheet rules that hide or transform shapes were ignored.')
    }
    element.children.forEach((child) => this.index(child))
  }

  visit(element: XmlElement, parent: Context): void {
    if (SKIPPED.has(element.name) || element.name.includes(':')) return
    if (presentation(element, 'display') === 'none') return

    const visibility = presentation(element, 'visibility')
    const visible =
      visibility === undefined || visibility === 'inherit'
        ? parent.visible
        : visibility === 'visible'
    for (const property of ['clip-path', 'mask']) {
      if ((presentation(element, property) ?? 'none') !== 'none') {
        this.warnings.add(`A ${property} was ignored, so hidden parts of a shape will be cut.`)
      }
    }
    if (/(^|;)\s*(transform(-origin|-box)?|translate|rotate|scale)\s*:/.test(element.attributes.get('style') ?? '')) {
      this.warnings.add('A transform in an inline style was ignored.')
    }

    const transform = element.attributes.get('transform')
    const context: Context = {
      visible,
      viewport: parent.viewport,
      matrix: transform
        ? multiply(parent.matrix, this.transformAbout(element, transform, parent.viewport))
        : parent.matrix,
    }

    switch (element.name) {
      case 'g':
      case 'a':
        element.children.forEach((child) => this.visit(child, context))
        break
      case 'switch': {
        const chosen = chooseAlternative(element)
        if (chosen) this.visit(chosen, context)
        break
      }
      case 'svg':
        if (element === this.root) this.visitContents(element, context)
        else this.visitViewport(element, element, context)
        break
      case 'use':
        this.visitUse(element, context)
        break
      case 'text':
        if (visible) this.warnings.add('Text was skipped. Convert it to paths before importing.')
        break
      case 'image':
      case 'foreignObject':
        if (visible) this.warnings.add(`An embedded ${element.name} was skipped.`)
        break
      default:
        if (visible) this.shape(element, context)
    }
  }

  /** The element's transform, applied about its transform-origin. */
  private transformAbout(element: XmlElement, transform: string, viewport: Viewport): Matrix {
    const matrix = parseTransform(transform)
    const text = element.attributes.get('transform-origin')
    if (text === undefined) return matrix
    const parts = text.trim().split(/\s+/)
    const x = parseLength(parts[0], viewport.width)
    const y = parts[1] === undefined ? viewport.height / 2 : parseLength(parts[1], viewport.height)
    if (x === null || y === null) {
      this.warnings.add('A transform origin could not be read, so a shape may be out of place.')
      return matrix
    }
    return multiply(multiply([1, 0, 0, 1, x, y], matrix), [1, 0, 0, 1, -x, -y])
  }

  /** Draws `content`'s children in the box given by `placement`'s attributes. */
  visitViewport(content: XmlElement, placement: XmlElement, context: Context): void {
    const { width: vw, height: vh } = context.viewport
    const read = (name: string, percentOf: number, fallback: number) =>
      parseLength(placement.attributes.get(name) ?? content.attributes.get(name), percentOf) ??
      fallback
    const x = parseLength(placement.attributes.get('x'), vw) ?? 0
    const y = parseLength(placement.attributes.get('y'), vh) ?? 0
    const viewport = { width: read('width', vw, vw), height: read('height', vh, vh) }
    const matrix = multiply(context.matrix, [1, 0, 0, 1, x, y])
    this.visitContents(content, { ...context, matrix, viewport })
  }

  visitContents(element: XmlElement, context: Context): void {
    const box = parseViewBox(element.attributes.get('viewBox'))
    const inner: Context = {
      ...context,
      matrix: multiply(context.matrix, viewBoxMatrix(element, context.viewport)),
      viewport: box ? { width: box[2], height: box[3] } : context.viewport,
    }
    element.children.forEach((child) => this.visit(child, inner))
  }

  private visitUse(element: XmlElement, context: Context): void {
    const href = element.attributes.get('href') ?? element.attributes.get('xlink:href') ?? ''
    const target = href.startsWith('#') ? this.byId.get(href.slice(1)) : undefined
    if (!target || this.activeUses.has(target)) {
      this.warnings.add('A reference to a missing, external or circular shape was skipped.')
      return
    }
    this.activeUses.add(target)
    if (target.name === 'symbol' || target.name === 'svg') {
      this.visitViewport(target, element, context)
    } else {
      const x = parseLength(element.attributes.get('x'), context.viewport.width) ?? 0
      const y = parseLength(element.attributes.get('y'), context.viewport.height) ?? 0
      this.visit(target, { ...context, matrix: multiply(context.matrix, [1, 0, 0, 1, x, y]) })
    }
    this.activeUses.delete(target)
  }

  private add(points: readonly Point[], closed: boolean): void {
    if (!points.every((p) => Math.abs(p.x) <= MAX_COORDINATE_MM && Math.abs(p.y) <= MAX_COORDINATE_MM)) {
      this.warnings.add('A shape with invalid or extremely large coordinates was skipped.')
      return
    }
    const first = points[0]
    const last = points[points.length - 1]
    // A path that returns to its start is closed for cutting, with or without Z.
    const returns =
      points.length > 3 && !!first && !!last && Math.hypot(last.x - first.x, last.y - first.y) < 1e-6
    const isClosed = closed || returns
    const clean = dedupePoints(points, isClosed, 1e-6)
    if (clean.length < 2) return
    this.polylines.push({ points: clean, closed: isClosed, role: 'artwork' })
  }

  private shape(element: XmlElement, { matrix, viewport }: Context): void {
    const { width: vw, height: vh } = viewport
    const diagonal = Math.hypot(vw, vh) / Math.SQRT2
    const length = (name: string, percentOf: number) =>
      parseLength(element.attributes.get(name), percentOf)
    const at = (x: number, y: number) => applyMatrix(matrix, { x, y })

    switch (element.name) {
      case 'path':
        this.path(element.attributes.get('d') ?? '', matrix)
        break
      case 'rect': {
        const x = length('x', vw) ?? 0
        const y = length('y', vh) ?? 0
        const w = length('width', vw) ?? 0
        const h = length('height', vh) ?? 0
        if (w <= 0 || h <= 0) break
        const rawX = length('rx', vw)
        const rawY = length('ry', vh)
        const rx = Math.min(Math.max(0, rawX ?? rawY ?? 0), w / 2)
        const ry = Math.min(Math.max(0, rawY ?? rawX ?? 0), h / 2)
        if (rx === 0 || ry === 0) {
          this.add([at(x, y), at(x + w, y), at(x + w, y + h), at(x, y + h)], true)
          break
        }
        const out = [at(x + rx, y)]
        const corner = (cx: number, cy: number, start: number) =>
          flattenEllipse(
            out, { x: cx, y: cy }, rx, ry, 0, start, Math.PI / 2, matrix, this.tolerance,
          )
        out.push(at(x + w - rx, y))
        corner(x + w - rx, y + ry, -Math.PI / 2)
        out.push(at(x + w, y + h - ry))
        corner(x + w - rx, y + h - ry, 0)
        out.push(at(x + rx, y + h))
        corner(x + rx, y + h - ry, Math.PI / 2)
        out.push(at(x, y + ry))
        corner(x + rx, y + ry, Math.PI)
        this.add(out, true)
        break
      }
      case 'circle':
      case 'ellipse': {
        const cx = length('cx', vw) ?? 0
        const cy = length('cy', vh) ?? 0
        const isCircle = element.name === 'circle'
        const rx = (isCircle ? length('r', diagonal) : (length('rx', vw) ?? length('ry', vh))) ?? 0
        const ry = isCircle ? rx : (length('ry', vh) ?? rx)
        if (rx <= 0 || ry <= 0) break
        const out: Point[] = []
        flattenEllipse(
          out, { x: cx, y: cy }, rx, ry, 0, 0, 2 * Math.PI, matrix, this.tolerance,
        )
        this.add([at(cx + rx, cy), ...out.slice(0, -1)], true)
        break
      }
      case 'line':
        this.add(
          [
            at(length('x1', vw) ?? 0, length('y1', vh) ?? 0),
            at(length('x2', vw) ?? 0, length('y2', vh) ?? 0),
          ],
          false,
        )
        break
      case 'polyline':
      case 'polygon': {
        const numbers = parseNumbers(element.attributes.get('points'))
        const points: Point[] = []
        for (let i = 0; i + 1 < numbers.length; i += 2) {
          points.push(at(numbers[i]!, numbers[i + 1]!))
        }
        this.add(points, element.name === 'polygon')
        break
      }
      default:
        this.warnings.add(`Unsupported element <${element.name}> was skipped.`)
    }
  }

  private path(d: string, matrix: Matrix): void {
    const complete = tracePath(d, matrix, this.tolerance, (points, closed) =>
      this.add(points, closed),
    )
    if (!complete) {
      this.warnings.add('A path has invalid data and was imported only up to the error.')
    }
  }
}

const PATH_NUMBER = new RegExp(`[\\s,]*(${NUMBER})`, 'iy')
const PATH_SEPARATOR = /[\s,]*/y
const PATH_FLAG = /[\s,]*([01])/y
const PATH_COMMAND = /[\s,]*([MLHVCSQTAZ])/iy
const ARGUMENTS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }

/**
 * Walks path data and emits one flattened subpath at a time. Returns false if the
 * data is malformed; everything before the error has been emitted by then.
 */
function tracePath(
  d: string,
  matrix: Matrix,
  tolerance: number,
  emit: (points: readonly Point[], closed: boolean) => void,
): boolean {
  let index = 0
  const take = (pattern: RegExp): string | null => {
    pattern.lastIndex = index
    const match = pattern.exec(d)
    if (!match) return null
    index = pattern.lastIndex
    return match[1]!
  }

  let command = ''
  let previous = ''
  let current: Point = { x: 0, y: 0 }
  let start: Point = current
  /** Last control point, for the smooth commands. */
  let control: Point = current
  let out: Point[] = []
  const place = (p: Point) => applyMatrix(matrix, p)
  const finish = (closed: boolean) => {
    if (out.length > 1) emit(out, closed)
    out = []
  }

  const atEnd = () => {
    PATH_SEPARATOR.lastIndex = index
    PATH_SEPARATOR.exec(d)
    return PATH_SEPARATOR.lastIndex === d.length
  }

  while (!atEnd()) {
    const letter = take(PATH_COMMAND)
    if (letter) command = letter
    // Coordinates repeat the last command, except that nothing repeats Z.
    else if (command === '' || command === 'Z' || command === 'z') break
    if (previous === '' && command.toUpperCase() !== 'M') break

    const type = command.toUpperCase()
    const v: number[] = []
    for (let i = 0; i < ARGUMENTS[type]!; i++) {
      const text = take(type === 'A' && (i === 3 || i === 4) ? PATH_FLAG : PATH_NUMBER)
      if (text === null) {
        finish(false)
        return false
      }
      v.push(Number(text))
    }

    const base = command === type ? { x: 0, y: 0 } : current
    const point = (i: number): Point => ({ x: base.x + v[i]!, y: base.y + v[i + 1]! })

    if (type === 'M') {
      finish(false)
      current = start = point(0)
      out = [place(current)]
      previous = 'M'
      // Further coordinate pairs after a move are lines.
      command = command === 'M' ? 'L' : 'l'
      continue
    }
    if (type === 'Z') {
      finish(true)
      current = start
      previous = 'Z'
      continue
    }
    if (out.length === 0) out = [place(current)]

    const reflected = { x: 2 * current.x - control.x, y: 2 * current.y - control.y }
    let next: Point
    switch (type) {
      case 'H':
        next = { x: base.x + v[0]!, y: current.y }
        out.push(place(next))
        break
      case 'V':
        next = { x: current.x, y: base.y + v[0]! }
        out.push(place(next))
        break
      case 'C':
      case 'S': {
        const smooth = type === 'S'
        const c1 = smooth ? ('CS'.includes(previous) ? reflected : current) : point(0)
        control = point(smooth ? 0 : 2)
        next = point(smooth ? 2 : 4)
        flattenCubic(out, place(current), place(c1), place(control), place(next), tolerance)
        break
      }
      case 'Q':
      case 'T':
        control = type === 'Q' ? point(0) : 'QT'.includes(previous) ? reflected : current
        next = point(type === 'Q' ? 2 : 0)
        flattenQuadratic(out, place(current), place(control), place(next), tolerance)
        break
      case 'A':
        next = point(5)
        flattenArc(
          out,
          current,
          next,
          { rx: v[0]!, ry: v[1]!, rotateDeg: v[2]!, largeArc: v[3] === 1, sweep: v[4] === 1 },
          matrix,
          tolerance,
        )
        break
      default:
        next = point(0)
        out.push(place(next))
    }
    current = next
    previous = type
  }

  finish(false)
  return atEnd()
}

/** Parses SVG source. Throws SvgImportError when it is not usable SVG. */
export function importSvg(source: string, options: SvgImportOptions = {}): SvgImportResult {
  const { chordToleranceMm = 0.025 } = options
  if (!(chordToleranceMm > 0)) {
    throw new SvgImportError('Chord tolerance must be greater than zero')
  }

  let root: XmlElement
  try {
    root = parseXml(source.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error instanceof XmlError) throw new SvgImportError(`Not valid SVG: ${error.message}`)
    throw error
  }
  if (root.name !== 'svg') throw new SvgImportError('The file is not an SVG document')

  const importer = new Importer(root, chordToleranceMm)
  importer.visit(root, {
    matrix: [MM_PER_PX, 0, 0, MM_PER_PX, 0, 0],
    viewport: rootViewport(root),
    visible: true,
  })
  return {
    polylines: importer.polylines,
    bounds: computeBounds(importer.polylines),
    warnings: [...importer.warnings],
  }
}
