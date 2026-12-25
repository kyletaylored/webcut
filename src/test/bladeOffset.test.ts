import { describe, expect, it } from 'vitest'
import {
  compensatePolyline,
  generateOffsetCalibration,
  generateTestCut,
} from '../core/bladeOffset'
import { computeBounds, distance, tracePoints, type Point, type Polyline } from '../core/geometry'
import { closed, distanceToPath, open, square } from './helpers'

/**
 * Simulates a real drag knife: the tip is towed behind the holder on a link of
 * fixed length. Independent of how the compensation is worked out.
 */
function towTip(holder: readonly Point[], offset: number, tipStart: Point): Point[] {
  let tip = tipStart
  const trail = [tip]
  for (let i = 1; i < holder.length; i++) {
    const from = holder[i - 1]!
    const to = holder[i]!
    const steps = Math.max(1, Math.ceil(distance(from, to) / 0.002))
    for (let k = 1; k <= steps; k++) {
      const c = {
        x: from.x + ((to.x - from.x) * k) / steps,
        y: from.y + ((to.y - from.y) * k) / steps,
      }
      const pull = distance(tip, c)
      tip = {
        x: c.x + ((tip.x - c.x) * offset) / pull,
        y: c.y + ((tip.y - c.y) * offset) / pull,
      }
      trail.push(tip)
    }
  }
  return trail
}

const circle: Polyline = closed(
  ...Array.from({ length: 60 }, (_, i): [number, number] => [
    5 * Math.cos((i * Math.PI) / 30),
    5 * Math.sin((i * Math.PI) / 30),
  ]),
)

describe('compensatePolyline', () => {
  it.each<[string, Polyline]>([
    ['square', square(10)],
    ['square, other way round', closed([0, 0], [0, 10], [10, 10], [10, 0])],
    ['star point', closed([0, 0], [10, 1], [0, 2])],
    ['open zigzag', open([0, 0], [5, 5], [10, 0], [15, 5])],
    ['circle', circle],
  ])('makes a towed knife follow a %s', (_, line) => {
    const offset = 0.25
    const target = tracePoints(line)
    const { points } = compensatePolyline(line, { offsetMm: offset, overcutMm: 0.5 })
    const trail = towTip(points, offset, line.points[0]!)

    for (const p of trail) expect(distanceToPath(p, target)).toBeLessThan(0.02)
    for (const p of target) expect(distanceToPath(p, trail)).toBeLessThan(0.02)
  })

  it('would miss corners without compensation', () => {
    const line = square(10)
    const trail = towTip(tracePoints(line), 0.25, { x: -0.25, y: 0 })
    expect(distanceToPath({ x: 10, y: 0 }, trail)).toBeGreaterThan(0.1)
  })

  it('runs one offset ahead and swings around each corner', () => {
    const { points } = compensatePolyline(open([0, 0], [10, 0], [10, 10]), {
      offsetMm: 0.5,
      overcutMm: 0,
    })
    expect(points[0]).toEqual({ x: 0.5, y: 0 })
    expect(points[1]).toEqual({ x: 10.5, y: 0 })
    expect(points.at(-1)!.x).toBeCloseTo(10)
    expect(points.at(-1)!.y).toBeCloseTo(10.5)
    for (const p of points.slice(1, -1)) {
      expect(distance(p, { x: 10, y: 0 })).toBeCloseTo(0.5)
    }
  })

  it('overcuts past the start, across corners, by at most one lap', () => {
    const cut = (overcutMm: number) =>
      compensatePolyline(square(10), { offsetMm: 0, overcutMm }).points
    expect(cut(0).at(-1)).toEqual({ x: 0, y: 0 })
    expect(cut(2).at(-1)).toEqual({ x: 2, y: 0 })
    expect(cut(12).at(-1)).toEqual({ x: 10, y: 2 })
    expect(cut(500)).toHaveLength(9)
  })

  it('does not overcut open paths', () => {
    expect(
      compensatePolyline(open([0, 0], [5, 0]), { offsetMm: 0, overcutMm: 2 }).points,
    ).toHaveLength(2)
  })

  it('turns full reversals the same way every time', () => {
    const run = () =>
      compensatePolyline(open([0, 0], [5, 0], [0, 0]), { offsetMm: 0.25, overcutMm: 0 })
    expect(run()).toEqual(run())
    expect(run().points.every((p) => p.y >= -1e-12)).toBe(true)
  })

  it('ignores repeated points', () => {
    expect(
      compensatePolyline(open([0, 0], [5, 0], [5, 0], [5, 5]), { offsetMm: 0.25, overcutMm: 0 }),
    ).toEqual(compensatePolyline(open([0, 0], [5, 0], [5, 5]), { offsetMm: 0.25, overcutMm: 0 }))
  })
})

describe('calibration cuts', () => {
  it('nests each shape inside the last with the requested clearance', () => {
    const shapes = generateTestCut({ sizeMm: 30, insetMm: 1.5, levels: 4 })
    expect(shapes).toHaveLength(4)
    for (let i = 1; i < shapes.length; i++) {
      const outer = tracePoints(shapes[i - 1]!)
      const gap = Math.min(...shapes[i]!.points.map((p) => distanceToPath(p, outer)))
      expect(gap).toBeCloseTo(1.5, 6)
    }
  })

  it('leaves out levels that do not fit', () => {
    expect(generateTestCut({ sizeMm: 5, insetMm: 2, levels: 10 })).toHaveLength(2)
  })

  it('cuts one tile per offset without overlap', () => {
    const tiles = generateOffsetCalibration({ offsetsMm: [0.1, 0.5], sizeMm: 10, gapMm: 4 })
    expect(tiles.map((tile) => tile.offsetMm)).toEqual([0.1, 0.5])
    const [first, second] = tiles.map((tile) => computeBounds(tile.toolpath)!)
    expect(first!.maxX).toBeLessThan(second!.minX)
    expect(first!.minX).toBeGreaterThanOrEqual(0)
  })
})
