import { describe, expect, it } from 'vitest'
import { combinePaths, outlinePaths } from '../core/booleanOps'
import { prepareArtwork } from '../core/edits'
import { computeBounds, type Polyline } from '../core/geometry'
import { parseRecipe, type CutRecipeInput } from '../core/recipe'
import { closed, open, square } from './helpers'

/** Signed area by the shoelace formula. */
const area = ({ points }: Polyline) =>
  points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]!
    return sum + (p.x * q.y - q.x * p.y) / 2
  }, 0)
const total = (lines: readonly Polyline[]) => lines.reduce((sum, line) => sum + area(line), 0)

describe('combinePaths', () => {
  const a = [square(10)]
  const b = [square(10, 5, 5)]

  it.each([
    ['union', 175],
    ['subtract', 75],
    ['intersect', 25],
  ] as const)('%s', (op, expected) => {
    const result = combinePaths(op, [a, b])
    expect(result).toHaveLength(1)
    expect(result[0]!.closed).toBe(true)
    expect(total(result)).toBeCloseTo(expected)
  })

  it('ignores which way round paths are drawn', () => {
    const backwards = [closed([5, 5], [5, 15], [15, 15], [15, 5])]
    expect(total(combinePaths('union', [a, backwards]))).toBeCloseTo(175)
    expect(total(combinePaths('subtract', [a, backwards]))).toBeCloseTo(75)
  })

  it('makes a hole when a cutout is fully inside, and keeps holes an object has', () => {
    const holed = combinePaths('subtract', [a, [square(2, 4, 4)]])
    expect(holed).toHaveLength(2)
    expect(total(holed)).toBeCloseTo(96)
    expect(total(combinePaths('union', [holed, [square(5, 10, 0)]]))).toBeCloseTo(121)
  })

  it('applies every other object in turn', () => {
    const result = combinePaths('subtract', [a, [square(5)], [square(5, 5, 5)]])
    expect(total(result)).toBeCloseTo(50)
  })

  it('leaves its inputs alone', () => {
    const before = structuredClone([a, b])
    combinePaths('union', [a, b])
    expect([a, b]).toEqual(before)
  })
})

describe('outlinePaths', () => {
  it('moves the edge out by the offset, with round corners', () => {
    const [line, ...rest] = outlinePaths([square(10)], 2, 0.001)
    expect(rest).toEqual([])
    expect(computeBounds([line!])).toMatchObject({ minX: -2, minY: -2, maxX: 12, maxY: 12 })
    expect(area(line!)).toBeCloseTo(100 + 4 * 10 * 2 + Math.PI * 4, 1)
  })

  it('joins neighbours, fills holes and swallows islands', () => {
    expect(outlinePaths([square(10), square(10, 13)], 2)).toHaveLength(1)
    expect(outlinePaths([square(10), square(10, 15)], 2)).toHaveLength(2)
    const frame = [
      closed([0, 0], [30, 0], [30, 3], [0, 3]),
      closed([0, 27], [30, 27], [30, 30], [0, 30]),
      closed([0, 0], [3, 0], [3, 30], [0, 30]),
      closed([27, 0], [30, 0], [30, 30], [27, 30]),
    ]
    const filled = outlinePaths([...frame, square(4, 13, 13)], 0)
    expect(filled).toHaveLength(1)
    expect(total(filled)).toBeCloseTo(900)
  })

  it('goes around open paths too', () => {
    const [line] = outlinePaths([open([0, 0], [10, 0])], 1)
    expect(computeBounds([line!])).toMatchObject({
      width: expect.closeTo(12, 1),
      height: expect.closeTo(2, 1),
    })
  })
})

describe('prepareArtwork', () => {
  const source = [square(20), square(4, 30, 30)]
  const prepare = (input: CutRecipeInput) => prepareArtwork(source, parseRecipe(input))

  it('names every path and puts it on the first layer', () => {
    const { polylines, warnings } = prepare({})
    expect(polylines.map(({ id, layer }) => [id, layer])).toEqual([
      ['p0', 'artwork'],
      ['p1', 'artwork'],
    ])
    expect(warnings).toEqual([])
  })

  it('replaces the paths it combines and never changes the source', () => {
    const before = structuredClone(source)
    const { polylines } = prepare({
      edits: [
        { type: 'shape', id: 'e1', shape: 'rect', widthMm: 10, heightMm: 10, rightMm: 7, upMm: -7 },
        { type: 'boolean', id: 'e2', op: 'subtract', paths: ['p0', 'e1'] },
      ],
      layers: [{ id: 'artwork', name: 'Artwork' }, { id: 'badge', name: 'Badge', paths: ['e2'] }],
    })
    expect(polylines.map(({ id, layer }) => [id, layer])).toEqual([
      ['p1', 'artwork'],
      ['e2', 'badge'],
      ['e2', 'badge'],
    ])
    expect(total(polylines.filter((line) => line.id === 'e2'))).toBeCloseTo(300)
    expect(source).toEqual(before)
  })

  it('places shapes as they read on screen, where artwork x runs left', () => {
    const { polylines } = prepare({
      edits: [{ type: 'shape', id: 'e1', shape: 'ellipse', widthMm: 6, heightMm: 2, rightMm: 5, upMm: 3 }],
    })
    // The source spans 0 to 34 on both axes, so its middle is at 17.
    const box = computeBounds(polylines.filter((line) => line.id === 'e1'))!
    expect((box.minX + box.maxX) / 2).toBeCloseTo(12, 1)
    expect((box.minY + box.maxY) / 2).toBeCloseTo(20, 1)
    expect(box.width).toBeCloseTo(6, 1)
  })

  it('rounds the corners of a rectangle', () => {
    const { polylines } = prepare({
      edits: [{ type: 'shape', id: 'e1', shape: 'rect', widthMm: 10, heightMm: 6, cornerMm: 2 }],
    })
    const shape = polylines.find((line) => line.id === 'e1')!
    expect(area(shape)).toBeCloseTo(60 - (4 - Math.PI) * 4, 0)
  })

  it('keeps the border width on the finished cut when artwork is scaled', () => {
    const { polylines } = prepare({
      transform: { scaleX: 2, scaleY: 2 },
      edits: [{ type: 'outline', id: 'e1', paths: ['p0'], offsetMm: 2 }],
    })
    expect(computeBounds(polylines.filter((line) => line.id === 'e1'))!.width * 2).toBeCloseTo(44)
    expect(polylines).toHaveLength(3)
  })

  it('can replace what it outlines', () => {
    const { polylines } = prepare({ edits: [{ type: 'outline', id: 'e1', keep: false }] })
    expect(polylines.map((line) => line.id)).toEqual(['e1', 'e1'])
  })

  it('explains steps that no longer make sense', () => {
    const { polylines, warnings } = prepare({
      edits: [
        { type: 'boolean', id: 'e1', op: 'subtract', paths: ['p9', 'p0'] },
        { type: 'boolean', id: 'e2', op: 'intersect', paths: ['p0', 'p1'] },
      ],
    })
    expect(polylines).toEqual([])
    expect(warnings).toEqual([
      'Combine e1 refers to 1 missing path.',
      'Combine e1 was skipped because it needs at least two paths.',
      'Combine e2 leaves nothing to cut.',
    ])
  })
})
