import { describe, expect, it } from 'vitest'
import config from '../../vite.config'

const SITE = 'https://kyletaylored.com/webcut/'

/** Text files by path from the root of the repository. */
const texts = import.meta.glob<string>(
  ['/index.html', '/{guide,faq,privacy,terms}/index.html', '/public/*.{txt,xml}', '/*.md', '/profiles/schema/*.json'],
  { query: '?raw', import: 'default', eager: true },
)
const read = (path: string) => texts[`/${path}`]!
/** Not loaded, only used to see which files exist. */
const files = { ...texts, ...import.meta.glob('/public/*', { query: '?raw' }) }
const exists = (path: string) => `/${path}` in files

const pages = [
  { file: 'index.html', url: SITE },
  { file: 'guide/index.html', url: `${SITE}guide/` },
  { file: 'faq/index.html', url: `${SITE}faq/` },
  { file: 'privacy/index.html', url: `${SITE}privacy/` },
  { file: 'terms/index.html', url: `${SITE}terms/` },
]

const attribute = (html: string, pattern: RegExp) => pattern.exec(html)?.[1]
const describedBy = (html: string) => attribute(html, /name="description"\s+content="([^"]+)"/)

/** The source file that a published address comes from. */
function sourceOf(url: string): string {
  const path = url.slice(SITE.length)
  return path === '' || path.endsWith('/') ? `${path}index.html` : `public/${path}`
}

describe('published pages', () => {
  it.each(pages)('$file describes itself with its own address', ({ file, url }) => {
    const html = read(file)
    expect(attribute(html, /rel="canonical" href="([^"]+)"/)).toBe(url)
    expect(attribute(html, /property="og:url" content="([^"]+)"/)).toBe(url)
    expect(attribute(html, /<title>([^<]+)</)!.length).toBeLessThanOrEqual(65)
    expect(describedBy(html)!.length).toBeLessThanOrEqual(160)
    expect(html.match(/<h1/g)).toHaveLength(1)
  })

  it('have different titles and descriptions', () => {
    const html = pages.map(({ file }) => read(file))
    expect(new Set(html.map((page) => attribute(page, /<title>([^<]+)</))).size).toBe(pages.length)
    expect(new Set(html.map(describedBy)).size).toBe(pages.length)
  })

  it('are all built and listed in the sitemap', () => {
    const listed = [...read('public/sitemap.xml').matchAll(/<loc>([^<]+)</g)].map((match) => match[1])
    expect(listed).toEqual(pages.map(({ url }) => url))
    expect(config.build?.rolldownOptions?.input).toEqual(pages.map(({ file }) => file))
  })

  it('only name addresses on this site that exist', () => {
    const text = [...pages.map(({ file }) => file), 'public/llms.txt'].map(read).join('\n')
    const urls = text.match(/https:\/\/kyletaylored\.com\/webcut\/[^\s"')<]*/g)!
    for (const url of urls) expect(exists(sourceOf(url)), url).toBe(true)
  })

  it('have structured data that parses, with no invented rating', () => {
    const json = attribute(read('index.html'), /application\/ld\+json">([^<]+)</)
    const data = JSON.parse(json!)
    expect(data).toMatchObject({ '@type': 'WebApplication', url: SITE, offers: { price: 0 } })
    expect(data).not.toHaveProperty('aggregateRating')
  })
})

describe('llms.txt', () => {
  it('has a title, a summary, then sections of links to files that exist', () => {
    const text = read('public/llms.txt')
    expect(text).toMatch(/^# webcut\n\n> .+\n/)
    const sections = text.split(/^## /m).slice(1)
    expect(sections.length).toBeGreaterThan(0)
    for (const section of sections) {
      for (const line of section.trim().split('\n').slice(2)) {
        expect(line).toMatch(/^- \[[^\]]+\]\(https:[^)]+\): .+/)
      }
    }
    const raw = /https:\/\/raw\.githubusercontent\.com\/kyletaylored\/webcut\/main\/([^)]+)/g
    for (const [, path] of text.matchAll(raw)) expect(exists(path!), path).toBe(true)
  })
})
