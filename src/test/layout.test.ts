import { describe, expect, it } from 'vitest'
import { computeBounds } from '../core/geometry'
import { layoutJob, transformArtwork } from '../core/layout'
import { parseRecipe, type CutRecipeInput, type OriginCorner } from '../core/recipe'
import { closed, square } from './helpers'

const layout = (input: CutRecipeInput, art = [square(10)]) => layoutJob(art, parseRecipe(input))
const boundsOf = (polylines: Parameters<typeof computeBounds>[0]) => {
  const { minX, minY, maxX, maxY } = computeBounds(polylines)!
  return [minX, minY, maxX, maxY]
}

describe('transformArtwork', () => {
  it('scales, then rotates clockwise on screen, then mirrors', () => {
    const [line] = transformArtwork(
      [closed([1, 0], [0, 0], [0, 1])],
      parseRecipe({ transform: { scaleX: 2, rotateDeg: 90, mirrorX: true } }).transform,
    )
    // (1,0) scales to (2,0), turns to (0,2), and mirrors to (0,2).
    expect(line!.points[0]!.x).toBeCloseTo(0)
    expect(line!.points[0]!.y).toBeCloseTo(2)
    // (0,1) turns to (-1,0) and mirrors to (1,0).
    expect(line!.points[2]!.x).toBeCloseTo(1)
    expect(line!.points[2]!.y).toBeCloseTo(0)
  })
})

describe('layoutJob', () => {
  it('moves the job to its placement wherever the artwork sits', () => {
    const { bounds } = layout({ placement: { xMm: 4, yMm: 6 } }, [square(10, -50, 300)])
    expect(bounds).toEqual({ minX: 4, minY: 6, maxX: 14, maxY: 16, width: 10, height: 10 })
  })

  it('repeats across columns, then rows, with clear gaps', () => {
    const { polylines, copies } = layout({ grid: { columns: 2, rows: 2, gapXMm: 5, gapYMm: 3 } })
    expect(copies).toBe(4)
    expect(polylines.map((line) => boundsOf([line]))).toEqual([
      [1, 1, 11, 11],
      [16, 1, 26, 11],
      [1, 14, 11, 24],
      [16, 14, 26, 24],
    ])
  })

  it('draws one box around the job', () => {
    const { polylines } = layout({
      grid: { columns: 2, gapXMm: 5 },
      weeding: { box: { enabled: true, marginMm: 3 } },
    })
    const weed = polylines.filter((line) => line.role === 'weed')
    expect(weed).toHaveLength(1)
    expect(boundsOf(weed)).toEqual([1, 1, 32, 17])
    expect(boundsOf(polylines.filter((line) => line.role === 'artwork'))).toEqual([4, 4, 29, 14])
  })

  it('separates per-copy boxes by the gap', () => {
    const { polylines } = layout({
      grid: { columns: 2, gapXMm: 5 },
      weeding: { box: { enabled: true, marginMm: 3, scope: 'copy' } },
    })
    const weed = polylines.filter((line) => line.role === 'weed')
    expect(weed.map((line) => boundsOf([line]))).toEqual([
      [1, 1, 17, 17],
      [22, 1, 38, 17],
    ])
  })

  it.each([
    [0, 0, 1, 2],
    [0, 5, 2, 2],
    [5, 0, 2, 2],
  ])('never cuts a shared box edge twice (gaps %d, %d)', (gapXMm, gapYMm, boxes, dividers) => {
    const { polylines, bounds } = layout({
      grid: { columns: 2, rows: 2, gapXMm, gapYMm },
      weeding: {
        box: { enabled: true, marginMm: 3, scope: 'copy' },
        lines: { betweenRows: gapYMm === 0, betweenColumns: gapXMm === 0 },
      },
    })
    const weed = polylines.filter((line) => line.role === 'weed')
    expect(weed.filter((line) => line.closed)).toHaveLength(boxes)
    expect(weed.filter((line) => !line.closed)).toHaveLength(dividers)
    expect(bounds).toMatchObject({ width: 32 + gapXMm, height: 32 + gapYMm })
  })

  it('centres weeding lines in the gaps and runs them edge to edge', () => {
    const { polylines } = layout({
      grid: { columns: 2, rows: 2, gapXMm: 4, gapYMm: 6 },
      weeding: { box: { enabled: true, marginMm: 2 }, lines: { betweenRows: true, betweenColumns: true } },
    })
    const lines = polylines.filter((line) => line.role === 'weed' && !line.closed)
    // Artwork starts at 3,3 inside the box, which spans 1..29 by 1..31.
    expect(lines.map((line) => boundsOf([line]))).toEqual([
      [1, 16, 29, 16],
      [15, 1, 15, 31],
    ])
  })

  it('leaves the source artwork untouched', () => {
    const art = [square(10)]
    const before = structuredClone(art)
    layout({ transform: { mirrorX: true, scaleX: 3 }, grid: { columns: 3 } }, art)
    expect(art).toEqual(before)
  })

  it('keeps artwork upright and near the origin for every origin corner', () => {
    // An L whose foot points to larger x and y.
    const art = [closed([0, 0], [10, 0], [10, 2], [2, 2], [2, 20], [0, 20])]
    const foot = (corner: OriginCorner) => {
      const { polylines, bounds, firstCopy } = layoutJob(
        art,
        parseRecipe({ grid: { columns: 2 }, placement: { xMm: 5, yMm: 5 } }),
        { corner },
      )
      expect(bounds).toMatchObject({ minX: 5, minY: 5, width: 25, height: 20 })
      expect(firstCopy).toMatchObject({ minX: 5, minY: 5, width: 10, height: 20 })
      const { x, y } = polylines[0]!.points[0]!
      return [x, y]
    }
    expect(foot('front-right')).toEqual([5, 5])
    expect(foot('front-left')).toEqual([15, 5])
    expect(foot('back-right')).toEqual([5, 25])
    expect(foot('back-left')).toEqual([15, 25])
  })

  it('returns an empty layout for no artwork', () => {
    expect(layout({ weeding: { box: { enabled: true } } }, [])).toEqual({
      polylines: [],
      bounds: null,
      copies: 0,
      firstCopy: null,
      unplaced: 0,
    })
  })
})
