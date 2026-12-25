import { describe, expect, it } from 'vitest'
import { sampleCommand, sampleSource } from '../app/sample'
import { createShareUrl, isShareHash, MAX_SHARE_URL_LENGTH, MAX_UNPACKED_BYTES, readShareHash } from '../app/shareUrl'
import { applyCommand } from '../core/commands'
import { createProject, parseProject } from '../core/project'

const PAGE = 'https://example.com/webcut/'
const project = applyCommand(createProject(sampleSource), sampleCommand)

describe('share links', () => {
  it('carry a whole project', async () => {
    const named = applyCommand(project, { type: 'rename', name: 'Café ★ badge' })
    const share = await createShareUrl(named, `${PAGE}#old`)
    if (!share.ok) throw new Error('too long')
    const { hash, href } = new URL(share.url)
    expect(href.startsWith(`${PAGE}#project=1.`)).toBe(true)
    expect(hash).toMatch(/^#project=1\.[\w-]+$/)
    expect(isShareHash(hash)).toBe(true)
    expect(parseProject(await readShareHash(hash))).toEqual(named)
  })

  it('refuse a project that would make the link too long', async () => {
    let seed = 1
    const noise = Array.from({ length: 6000 }, () => (seed = (seed * 48271) % 2147483647)).join(' ')
    const big = createProject({ kind: 'svg', fileName: 'big.svg', svg: `<svg><!--${noise}--></svg>` })
    const share = await createShareUrl(big, PAGE)
    expect(share.ok).toBe(false)
    if (!share.ok) expect(share.length).toBeGreaterThan(MAX_SHARE_URL_LENGTH)
  })

  it('stop unpacking when a small link holds too much', async () => {
    const zeros = new Blob([new Uint8Array(MAX_UNPACKED_BYTES + 1)]).stream()
    const packed = await new Response(zeros.pipeThrough(new CompressionStream('deflate-raw'))).bytes()
    const bomb = btoa(String.fromCharCode(...packed)).replaceAll('+', '-').replaceAll('/', '_')
    expect(bomb.length).toBeLessThan(MAX_SHARE_URL_LENGTH)
    await expect(readShareHash(`#project=1.${bomb}`)).rejects.toThrow('too much data')
  })

  it.each([
    ['another version', '#project=2.abc', 'different version'],
    ['cut short', '', 'incomplete'],
    ['not base64', '#project=1.***', 'incomplete'],
    ['not compressed', '#project=1.aGVsbG8', 'incomplete'],
  ])('explain a bad link: %s', async (_, hash, message) => {
    const share = await createShareUrl(project, PAGE)
    const cut = share.ok ? new URL(share.url).hash.slice(0, -40) : ''
    await expect(readShareHash(hash || cut)).rejects.toThrow(message)
  })

  it('leave other hashes alone', () => {
    expect(isShareHash('')).toBe(false)
    expect(isShareHash('#top')).toBe(false)
  })
})
