import { describe, expect, it } from 'vitest'
import { changelogProblems, nextVersion, readEntries, releaseChangelog } from '../../scripts/changelog'

const repository = 'https://example.com/webcut'
const before = `# Changelog

## [Unreleased]

### Fixed

- A thing, costing $& nothing

## [0.1.0] - 2026-01-02

### Added

- First release

[Unreleased]: ${repository}/compare/v0.1.0...HEAD
[0.1.0]: ${repository}/releases/tag/v0.1.0
`

describe('nextVersion', () => {
  it('bumps each part', () => {
    expect(nextVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(nextVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(nextVersion('1.2.3', 'patch')).toBe('1.2.4')
  })

  it('takes an exact version only if it is later', () => {
    expect(nextVersion('0.9.0', '0.10.0')).toBe('0.10.0')
    expect(() => nextVersion('0.10.0', '0.9.0')).toThrow('does not come after')
    expect(() => nextVersion('0.1.0', '0.1.0')).toThrow('does not come after')
    expect(() => nextVersion('0.1.0', '')).toThrow('Say which version')
  })
})

describe('releaseChangelog', () => {
  const after = releaseChangelog(before, '0.1.1', '2026-02-03', repository)

  it('moves the unreleased changes into the new version', () => {
    expect(readEntries(after)).toEqual([
      { version: 'Unreleased', date: undefined, body: '' },
      { version: '0.1.1', date: '2026-02-03', body: '### Fixed\n\n- A thing, costing $& nothing' },
      { version: '0.1.0', date: '2026-01-02', body: '### Added\n\n- First release' },
    ])
  })

  it('leaves a changelog that passes the check', () => {
    expect(changelogProblems(before, '0.1.0', repository)).toEqual([])
    expect(changelogProblems(after, '0.1.1', repository)).toEqual([])
  })

  it('refuses to release nothing', () => {
    expect(() => releaseChangelog(after, '0.1.2', '2026-02-04', repository)).toThrow('Nothing is listed')
  })
})

describe('changelogProblems', () => {
  it('reports a version that has no entry', () => {
    expect(changelogProblems(before, '0.2.0', repository)[0]).toContain('package.json says 0.2.0')
  })

  it('reports unknown kinds of change, bad dates and stale links', () => {
    const broken = before.replace('### Fixed', '### Misc').replace('2026-01-02', 'today').replace('...HEAD', '...main')
    expect(changelogProblems(broken, '0.1.0', repository)).toHaveLength(3)
  })
})
