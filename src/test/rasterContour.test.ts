import { describe, expect, it } from 'vitest'
import { outlinePaths } from '../core/booleanOps'
import { computeBounds } from '../core/geometry'
import { createProject, loadProjectArtwork } from '../core/project'
import {
  decodeCoverage,
  detectCoverage,
  encodeCoverage,
  MAX_TRACED_SHAPES,
  RasterError,
  simplifyLoop,
  traceCoverage,
  traceSilhouette,
  type RasterImage,
} from '../core/rasterContour'

type Paint = (x: number, y: number) => readonly [number, number, number, number]

function paint(width: number, height: number, color: Paint): RasterImage {
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(color(x + 0.5, y + 0.5), (y * width + x) * 4)
  }
  return { width, height, data }
}

const disc = (x: number, y: number, r: number) => Math.hypot(x - 50, y - 50) < r
/** A ring of radius 30 with a hole of radius 10. */
const ring = paint(100, 100, (x, y) => [200, 30, 30, disc(x, y, 30) && !disc(x, y, 10) ? 255 : 0])
const options = { widthMm: 50, threshold: 0.5, holes: false, minAreaMm2: 1 }

describe('detectCoverage', () => {
  it('uses transparency when there is any', () => {
    const { method, values } = detectCoverage(ring)
    expect(method).toBe('alpha')
    expect(values[50 * 100 + 70]).toBe(255)
    expect(values[0]).toBe(0)
  })

  it('separates an opaque image from the colour around its border', () => {
    const image = paint(100, 100, (x, y) => (disc(x, y, 30) ? [20, 90, 160, 255] : [250, 248, 245, 255]))
    const coverage = detectCoverage(image)
    expect(coverage.method).toBe('edge')
    expect(computeBounds(traceSilhouette(coverage, options))!.width).toBeCloseTo(30, 0)
  })

  it('refuses data that is not an image', () => {
    expect(() => detectCoverage({ width: 2, height: 2, data: [1, 2, 3] })).toThrow(RasterError)
  })
})

describe('traceSilhouette', () => {
  const coverage = detectCoverage(ring)

  it('finds the outer edge at the right size and place', () => {
    const [line, ...rest] = traceSilhouette(coverage, options)
    expect(rest).toEqual([])
    const box = computeBounds([line!])!
    expect(box.width).toBeCloseTo(30, 0)
    expect((box.minX + box.maxX) / 2).toBeCloseTo(25, 1)
    for (const p of line!.points) expect(Math.abs(Math.hypot(p.x - 25, p.y - 25) - 15)).toBeLessThan(0.4)
    expect(line!.points.length).toBeLessThan(120)
  })

  it('cuts holes only when asked', () => {
    const lines = traceSilhouette(coverage, { ...options, holes: true })
    expect(lines).toHaveLength(2)
  })

  it('ignores specks', () => {
    const specks = paint(100, 100, (x, y) => [0, 0, 0, disc(x, y, 30) || (x < 4 && y < 4) ? 255 : 0])
    const speckled = detectCoverage(specks)
    expect(traceSilhouette(speckled, { ...options, minAreaMm2: 5 })).toHaveLength(1)
    expect(traceSilhouette(speckled, { ...options, minAreaMm2: 0 })).toHaveLength(2)
  })

  it('closes shapes that touch the edge of the image', () => {
    const full = detectCoverage(paint(10, 10, (x) => [0, 0, 0, x < 9 ? 255 : 0]))
    const [line] = traceSilhouette(full, { ...options, widthMm: 10 })
    expect(line!.closed).toBe(true)
    expect(computeBounds([line!])!.minX).toBeCloseTo(0, 0)
  })

  it('makes a die-cut border at a set distance', () => {
    const silhouette = traceSilhouette(coverage, options)
    const border = outlinePaths(silhouette, 2)
    expect(border).toHaveLength(1)
    const width = computeBounds(silhouette)!.width
    expect(computeBounds(border)!.width).toBeCloseTo(width + 4, 2)
  })
})

describe('traceCoverage', () => {
  it('keeps touching corners apart or together depending on the middle', () => {
    const grid = (strength: number) => ({
      width: 2,
      height: 2,
      values: Uint8Array.from([strength, 0, 0, strength]),
    })
    expect(traceCoverage(grid(200), 0.5)).toHaveLength(2)
    expect(traceCoverage(grid(255), 0.4)).toHaveLength(1)
  })
})

describe('simplifyLoop', () => {
  it('keeps corners and drops points between them', () => {
    const loop = [0, 1, 2, 3].map((x) => ({ x, y: 0 })).concat([{ x: 3, y: 3 }, { x: 0, y: 3 }])
    expect(simplifyLoop(loop, 0.1)).toEqual([
      { x: 0, y: 0 },
      { x: 3, y: 0 },
      { x: 3, y: 3 },
      { x: 0, y: 3 },
    ])
  })
})

describe('saved coverage', () => {
  it('survives a round trip to 16 levels, with short and very long runs', () => {
    const values = new Uint8Array(200 * 200)
    for (let i = 0; i < 300; i++) values[i] = (i * 37) % 256
    values.fill(255, 5000, 5016)
    const saved = encodeCoverage({ width: 200, height: 200, values })
    const back = decodeCoverage(saved, 200, 200)
    expect(back.values).toEqual(values.map((v) => Math.round(v / 17) * 17))
    expect(saved.length).toBeLessThan(500)
  })

  it.each(['', 'A', '!!!!', 'D___________'])('rejects damaged data %j', (text) => {
    expect(() => decodeCoverage(text, 10, 10)).toThrow(RasterError)
  })

  it('loads as project artwork, upright', () => {
    const corner = paint(40, 20, (x, y) => [0, 0, 0, x > 5 && x < 15 && y > 2 && y < 10 ? 255 : 0])
    const project = createProject(
      {
        kind: 'raster',
        fileName: 'a.png',
        widthPx: 40,
        heightPx: 20,
        coverage: encodeCoverage(detectCoverage(corner)),
        widthMm: 40,
        threshold: 0.5,
        holes: false,
        minAreaMm2: 1,
      },
      { edits: [{ type: 'outline', id: 'e1', offsetMm: 2, keep: false }] },
    )
    const { polylines } = loadProjectArtwork(project)
    expect(polylines).toHaveLength(1)
    const box = computeBounds(polylines)!
    expect(box.width).toBeCloseTo(14, 0)
    // The subject is at the image's top left, which is furthest from the origin.
    expect(box.minX).toBeCloseTo(-17, 0)
    expect(box.minY).toBeCloseTo(-12, 0)
  })
})

describe('very noisy images', () => {
  it('are traced in linear time and refused if they stay in pieces', () => {
    const size = 400
    const values = Uint8Array.from({ length: size * size }, (_, i) =>
      (i % 2 === 0) !== (Math.floor(i / size) % 2 === 0) ? 255 : 0,
    )
    const noise = { width: size, height: size, values }
    expect(traceCoverage(noise, 0.6).length).toBeGreaterThan(MAX_TRACED_SHAPES)
    const settings = { ...options, threshold: 0.6 }
    expect(() => traceSilhouette(noise, { ...settings, minAreaMm2: 0 })).toThrow(RasterError)
    expect(traceSilhouette(noise, settings)).toEqual([])
  }, 3000)
})
