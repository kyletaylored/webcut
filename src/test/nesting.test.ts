import { describe, expect, it } from 'vitest'
import { computeBounds, type Polyline } from '../core/geometry'
import { layoutJob } from '../core/layout'
import { nestPieces, placePiece, splitParts, type NestOptions, type Piece } from '../core/nesting'
import { buildCutJob } from '../core/pipeline'
import { parseRecipe, type CutRecipeInput } from '../core/recipe'
import { defaultProfile } from '../drivers/profiles'
import { closed, distanceToPath, square } from './helpers'

const base: NestOptions = { widthMm: 100, lengthMm: null, spacingMm: 3, rotate: true, method: 'box' }
const place = (pieces: readonly Piece[], copies: number, options: Partial<NestOptions> = {}) => {
  const result = nestPieces(pieces, copies, { ...base, ...options })
  return { ...result, placed: result.placements.map((at) => placePiece(pieces[at.piece]!, at)) }
}

/** Shortest distance between the outlines of two pieces. */
function gap(a: readonly Polyline[], b: readonly Polyline[]): number {
  const loop = (line: Polyline) => [...line.points, line.points[0]!]
  const from = (p: readonly Polyline[], q: readonly Polyline[]) =>
    Math.min(...p.flatMap((l) => l.points.flatMap((v) => q.map((m) => distanceToPath(v, loop(m))))))
  return Math.min(from(a, b), from(b, a))
}

function expectClear(placed: readonly Polyline[][], spacing: number) {
  placed.forEach((a, i) => {
    for (const b of placed.slice(0, i)) expect(gap(a, b)).toBeGreaterThan(spacing - 1e-6)
  })
}

const triangle: Piece = [closed([0, 0], [30, 0], [0, 30])]
const ell: Piece = [closed([0, 0], [30, 0], [30, 8], [8, 8], [8, 30], [0, 30])]

describe('nestPieces', () => {
  it('fills the width before moving along the feed', () => {
    const { placements } = place([[square(30)]], 4)
    expect(placements.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [33, 0],
      [66, 0],
      [0, 33],
    ])
  })

  it('uses the full width when pieces fit exactly', () => {
    expect(place([[square(50)]], 2, { spacingMm: 0 }).placements[1]).toMatchObject({ x: 50, y: 0 })
  })

  it.each(['box', 'contour'] as const)('keeps the spacing and stays on the roll: %s', (method) => {
    const { placed, unplaced } = place([triangle, ell, [square(12)]], 5, { method })
    expect(unplaced).toEqual([])
    expect(placed).toHaveLength(15)
    expectClear(placed, 3)
    const box = computeBounds(placed.flat())!
    expect(box.minX).toBeGreaterThanOrEqual(-1e-6)
    expect(box.minY).toBeGreaterThanOrEqual(-1e-6)
    expect(box.maxX).toBeLessThanOrEqual(100 + 1e-6)
  })

  it('packs outlines more tightly than boxes', () => {
    const length = (method: 'box' | 'contour') =>
      computeBounds(place([ell], 12, { method }).placed.flat())!.maxY
    expect(length('contour')).toBeLessThan(length('box') * 0.95)
  })

  it('turns a piece that only fits sideways, unless told not to', () => {
    const long: Piece = [closed([0, 0], [120, 0], [120, 10], [0, 10])]
    expect(place([long], 1).placements[0]!.rotateDeg).toBe(90)
    expect(place([long], 2, { rotate: false }).unplaced).toEqual([0, 0])
  })

  it.each(['box', 'contour'] as const)('stops at the end of the sheet: %s', (method) => {
    const { placements, unplaced } = place([[square(30)]], 10, { method, lengthMm: 70 })
    expect(placements).toHaveLength(6)
    expect(unplaced).toHaveLength(4)
  })

  it('gives the same layout every time', () => {
    const run = () => place([triangle, ell], 6, { method: 'contour' }).placements
    expect(run()).toEqual(run())
  })
})

describe('splitParts', () => {
  it('keeps holes and overlapping details with their shape', () => {
    const lines = [square(20), square(5, 5, 5), square(10, 40), square(10, 15, 15)]
    expect(splitParts(lines).map((part) => part.length)).toEqual([3, 1])
  })
})

describe('nested jobs', () => {
  const job = (input: CutRecipeInput, art = [square(100)], rollWidthMm = 330) =>
    buildCutJob(art, parseRecipe(input), defaultProfile, { rollWidthMm })

  it('stays within the roll, including the blade swing', () => {
    const { layout, report } = job({ nest: { enabled: true, copies: 7, spacingMm: 5 } })
    expect(layout.copies).toBe(7)
    expect(layout.polylines).toHaveLength(7)
    expect(report.hasErrors).toBe(false)
  })

  it('blocks a job whose copies do not all fit', () => {
    const { report } = job({ nest: { enabled: true, copies: 7, sheetLengthMm: 220 } })
    expect(report.hasErrors).toBe(true)
    expect(report.diagnostics[0]).toMatchObject({ code: 'nest-overflow' })
    expect(report.diagnostics[0]!.message).toContain('1 nested piece does not fit')
  })

  it('reports an empty job when nothing fits', () => {
    const codes = job({ nest: { enabled: true } }, [square(400)]).report.diagnostics.map((d) => d.code)
    expect(codes).toEqual(['nest-overflow', 'empty-job'])
  })

  it('draws weeding boxes around the job or each piece', () => {
    const weed = (scope: 'job' | 'copy') => {
      const result = job({
        nest: { enabled: true, copies: 4 },
        weeding: { box: { enabled: true, scope, marginMm: 4 } },
      })
      expect(result.report.hasErrors).toBe(false)
      return result.layout.polylines.filter((line) => line.role === 'weed').length
    }
    expect(weed('job')).toBe(1)
    expect(weed('copy')).toBe(4)
  })

  it('can place separate shapes on their own', () => {
    const art = [square(20), square(20, 200)]
    const width = (separateParts: boolean) =>
      layoutJob(art, parseRecipe({ nest: { enabled: true, separateParts } })).bounds!.width
    expect(width(false)).toBe(220)
    expect(width(true)).toBeLessThan(50)
  })
})
