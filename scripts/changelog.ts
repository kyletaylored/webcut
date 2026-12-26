/** Reads and updates a changelog in the Keep a Changelog 1.1.0 format. */

export type Bump = 'major' | 'minor' | 'patch'

const HEADING = /^## \[([^\]]+)\](?: - (\S+))?$/
const LINK = /^\[([^\]]+)\]: (\S+)$/
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const CHANGE_TYPES = ['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']

export interface Entry {
  readonly version: string
  readonly date: string | undefined
  readonly body: string
}

const lines = (text: string) => text.split(/\r?\n/)

/** The entries in file order. The links at the end belong to no entry. */
export function readEntries(changelog: string): Entry[] {
  const entries: { version: string; date: string | undefined; body: string[] }[] = []
  for (const line of lines(changelog)) {
    const heading = HEADING.exec(line)
    if (heading) entries.push({ version: heading[1]!, date: heading[2], body: [] })
    else if (!LINK.test(line)) entries.at(-1)?.body.push(line)
  }
  return entries.map((entry) => ({ ...entry, body: entry.body.join('\n').trim() }))
}

const hasChanges = (entry: Entry) => /^- \S/m.test(entry.body)

/** The version after `current`: a kind of bump, or an exact later version. */
export function nextVersion(current: string, request: string): string {
  const from = VERSION.exec(current)
  if (!from) throw new Error(`The current version "${current}" is not in the form 1.2.3.`)
  const [major, minor, patch] = from.slice(1).map(Number) as [number, number, number]
  if (request === 'major') return `${major + 1}.0.0`
  if (request === 'minor') return `${major}.${minor + 1}.0`
  if (request === 'patch') return `${major}.${minor}.${patch + 1}`
  const to = VERSION.exec(request)
  if (!to) throw new Error('Say which version to release: major, minor, patch, or one like 1.2.3.')
  const [a, b, c] = to.slice(1).map(Number) as [number, number, number]
  if ((a - major || b - minor || c - patch) <= 0) {
    throw new Error(`Version ${request} does not come after ${current}.`)
  }
  return request
}

function linkLines(versions: readonly string[], repository: string): string[] {
  return versions.map((version, i) => {
    const previous = versions[i + 1]
    if (version === 'Unreleased') return `[Unreleased]: ${repository}/compare/v${previous}...HEAD`
    return previous === undefined
      ? `[${version}]: ${repository}/releases/tag/v${version}`
      : `[${version}]: ${repository}/compare/v${previous}...v${version}`
  })
}

/** Moves everything under Unreleased into a new version. */
export function releaseChangelog(changelog: string, version: string, date: string, repository: string): string {
  const entries = readEntries(changelog)
  const unreleased = entries.find((entry) => entry.version === 'Unreleased')
  if (!unreleased) throw new Error('CHANGELOG.md has no "## [Unreleased]" section.')
  if (!hasChanges(unreleased)) throw new Error('Nothing is listed under Unreleased in CHANGELOG.md.')
  const kept = lines(changelog)
    .filter((line) => !LINK.test(line))
    .join('\n')
    .trimEnd()
    .replace('## [Unreleased]', () => `## [Unreleased]\n\n## [${version}] - ${date}`)
  const versions = entries.flatMap((entry) =>
    entry === unreleased ? ['Unreleased', version] : [entry.version],
  )
  return `${kept}\n\n${linkLines(versions, repository).join('\n')}\n`
}

/** Everything that would make a release of `version` wrong. */
export function changelogProblems(changelog: string, version: string, repository: string): string[] {
  const problems: string[] = []
  const entries = readEntries(changelog)
  if (entries[0]?.version !== 'Unreleased') problems.push('The first section must be "## [Unreleased]".')
  const latest = entries[1]
  if (latest?.version !== version) {
    problems.push(`The latest release listed is ${latest?.version ?? 'missing'}, but package.json says ${version}.`)
  }
  for (const entry of entries.slice(1)) {
    if (!VERSION.test(entry.version)) problems.push(`"${entry.version}" is not a version like 1.2.3.`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date ?? '')) problems.push(`${entry.version} needs a date like 2026-01-31.`)
    if (!hasChanges(entry)) problems.push(`${entry.version} lists no changes.`)
  }
  for (const line of lines(changelog)) {
    if (/^##\s/.test(line) && !HEADING.test(line)) problems.push(`"${line}" is not a version heading.`)
    const type = /^###\s+(.*)$/.exec(line)?.[1]
    if (type !== undefined && !CHANGE_TYPES.includes(type)) {
      problems.push(`"${type}" is not a kind of change. Use ${CHANGE_TYPES.join(', ')}.`)
    }
  }
  const links = lines(changelog).filter((line) => LINK.test(line))
  const expected = linkLines(entries.map((entry) => entry.version), repository)
  if (links.join('\n') !== expected.join('\n')) {
    problems.push(`The links at the end should be:\n${expected.join('\n')}`)
  }
  return problems
}
