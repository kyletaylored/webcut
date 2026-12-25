import { describe, expect, it } from 'vitest'
import type { Point } from '../core/geometry'
import { importSvg, parseTransform, SvgImportError } from '../core/svgImport'
import shapes from './fixtures/shapes.svg?raw'
import { distanceToPath } from './helpers'

/** Wraps content in a document where one user unit is one millimetre. */
const mm = (content: string, attributes = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100" ${attributes}>${content}</svg>`

function onlyPath(content: string, chordToleranceMm?: number) {
  const { polylines, warnings } = importSvg(mm(content), chordToleranceMm ? { chordToleranceMm } : {})
  expect(warnings).toEqual([])
  expect(polylines).toHaveLength(1)
  return polylines[0]!
}

function expectPoints(actual: readonly Point[], expected: [number, number][]) {
  expect(actual).toHaveLength(expected.length)
  expected.forEach(([x, y], i) => {
    expect(actual[i]!.x).toBeCloseTo(x, 6)
    expect(actual[i]!.y).toBeCloseTo(y, 6)
  })
}

describe('units', () => {
  const rect = '<rect width="96" height="48"/>'
  it.each([
    ['no size at all', '', 25.4, 12.7],
    ['viewBox only', 'viewBox="0 0 200 200"', 25.4, 12.7],
    ['physical size', 'width="2in" height="2in" viewBox="0 0 96 96"', 50.8, 25.4],
    ['one dimension', 'width="96mm" viewBox="0 0 96 48"', 96, 48],
    ['percentages', 'width="100%" height="100%" viewBox="0 0 96 48"', 25.4, 12.7],
    ['stretched', 'width="10mm" height="10mm" viewBox="0 0 96 48" preserveAspectRatio="none"', 10, 10],
  ])('%s', (_, attributes, width, height) => {
    const { bounds } = importSvg(`<svg ${attributes}>${rect}</svg>`)
    expect(bounds!.width).toBeCloseTo(width, 6)
    expect(bounds!.height).toBeCloseTo(height, 6)
  })

  it('centres content and removes the viewBox origin', () => {
    const { bounds } = importSvg(
      '<svg width="20mm" height="10mm" viewBox="5 5 10 10"><rect x="5" y="5" width="10" height="10"/></svg>',
    )
    expect(bounds!.minX).toBeCloseTo(5, 6)
    expect(bounds!.minY).toBeCloseTo(0, 6)
  })

  it('reads physical units inside shapes', () => {
    const { bounds } = importSvg('<svg><rect width="1cm" height="5mm"/></svg>')
    expect(bounds!.width).toBeCloseTo(10, 6)
    expect(bounds!.height).toBeCloseTo(5, 6)
  })
})

describe('path data', () => {
  it('handles relative, implicit and axis commands', () => {
    const line = onlyPath('<path d="m1 1 2 0 0 2h-2z"/>')
    expect(line.closed).toBe(true)
    expectPoints(line.points, [[1, 1], [3, 1], [3, 3], [1, 3]])
  })

  it('handles packed numbers and exponents', () => {
    expectPoints(onlyPath('<path d="M.5.5L1e1-2,3-4"/>').points, [[0.5, 0.5], [10, -2], [3, -4]])
  })

  it('handles packed arc flags', () => {
    const packed = onlyPath('<path d="M10 10a5 5 0 0110 0"/>')
    expect(packed).toEqual(onlyPath('<path d="M10 10 a5,5 0 0,1 10,0"/>'))
    expect(Math.min(...packed.points.map((p) => p.y))).toBeCloseTo(5, 1)
  })

  it('resumes from the subpath start after a close', () => {
    const { polylines } = importSvg(mm('<path d="M10 10h5v5zl-5 0"/>'))
    expect(polylines).toHaveLength(2)
    expectPoints(polylines[1]!.points, [[10, 10], [5, 10]])
  })

  it('reflects control points for smooth curves', () => {
    expect(onlyPath('<path d="M0 0C0 5 10 5 10 0S20-5 20 0"/>')).toEqual(
      onlyPath('<path d="M0 0C0 5 10 5 10 0C10-5 20-5 20 0"/>'),
    )
    expect(onlyPath('<path d="M0 0Q5 5 10 0T20 0"/>')).toEqual(
      onlyPath('<path d="M0 0Q5 5 10 0Q15-5 20 0"/>'),
    )
  })

  it('treats a path that returns to its start as closed', () => {
    expect(onlyPath('<path d="M0 0H5V5H0V0"/>')).toMatchObject({ closed: true })
    expect(onlyPath('<path d="M0 0H5V5H0"/>')).toMatchObject({ closed: false })
  })

  it('keeps geometry before an error and warns', () => {
    const { polylines, warnings } = importSvg(mm('<path d="M0 0L5 5L6 oops"/>'))
    expectPoints(polylines[0]!.points, [[0, 0], [5, 5]])
    expect(warnings[0]).toContain('invalid data')
  })
})

describe('flattening tolerance', () => {
  const cubic = (t: number): Point => {
    const s = 1 - t
    return {
      x: 3 * s * t * t * 60 + t ** 3 * 60,
      y: 3 * s * s * t * 50 + 3 * s * t * t * -30 + t ** 3 * 20,
    }
  }

  it.each([0.5, 0.05, 0.005])('keeps cubics within %d mm', (tolerance) => {
    const { points } = onlyPath('<path d="M0 0C0 50 60-30 60 20"/>', tolerance)
    for (let i = 0; i <= 500; i++) {
      expect(distanceToPath(cubic(i / 500), points)).toBeLessThanOrEqual(tolerance + 1e-9)
    }
  })

  it.each([0.5, 0.05, 0.005])('keeps scaled circles within %d mm', (tolerance) => {
    const line = onlyPath('<circle r="2" transform="translate(50 50) scale(10 4)"/>', tolerance)
    const ring = [...line.points, line.points[0]!]
    for (let i = 0; i < 360; i++) {
      const angle = (i * Math.PI) / 180
      const p = { x: 50 + 20 * Math.cos(angle), y: 50 + 8 * Math.sin(angle) }
      expect(distanceToPath(p, ring)).toBeLessThanOrEqual(tolerance + 1e-9)
    }
  })

  it('uses fewer points at a looser tolerance', () => {
    const count = (t: number) => onlyPath('<circle cx="50" cy="50" r="20"/>', t).points.length
    expect(count(0.5)).toBeLessThan(count(0.005))
  })
})

describe('document structure', () => {
  it('composes nested transforms', () => {
    const line = onlyPath(
      '<g transform="translate(10,20)"><g transform="rotate(90)"><path transform="scale(2)" d="M0 0L5 0"/></g></g>',
    )
    expectPoints(line.points, [[10, 20], [10, 30]])
  })

  it('rotates about a given centre', () => {
    const m = parseTransform('rotate(180 5 5)')
    expect(m[4]).toBeCloseTo(10)
    expect(m[5]).toBeCloseTo(10)
  })

  it('resolves reused shapes and symbols, and survives cycles', () => {
    const { polylines, warnings } = importSvg(
      mm(`<defs><rect id="r" width="2" height="2"/><g id="loop"><use href="#loop"/></g></defs>
        <symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol>
        <use xlink:href="#r" x="5" y="6"/><use href="#s" x="20" y="0" width="4" height="4"/>
        <use href="#loop"/>`),
    )
    expect(polylines).toHaveLength(2)
    expectPoints(polylines[0]!.points, [[5, 6], [7, 6], [7, 8], [5, 8]])
    expectPoints(polylines[1]!.points, [[20, 0], [24, 0], [24, 4], [20, 4]])
    expect(warnings).toHaveLength(1)
  })

  it('skips hidden shapes and definitions', () => {
    const { polylines } = importSvg(
      mm(`<rect width="1" height="1" display="none"/><g style="display: none"><rect width="1" height="1"/></g>
        <g visibility="hidden"><rect width="1" height="1"/><rect width="3" height="3" visibility="visible"/></g>
        <clipPath><rect width="1" height="1"/></clipPath>`),
    )
    expect(polylines).toHaveLength(1)
  })

  it('warns about content that cannot be cut faithfully', () => {
    const { warnings } = importSvg(
      mm('<text>Hi</text><image/><rect width="5" height="5" clip-path="url(#c)"/>'),
    )
    expect(warnings).toHaveLength(3)
  })

  it('reads doctypes, comments, CDATA and prefixed names', () => {
    const { polylines } = importSvg(`\uFEFF<?xml version="1.0"?>
      <!DOCTYPE svg [ <!ENTITY note "a > b"> ]>
      <svg:svg xmlns:svg="http://www.w3.org/2000/svg"><!-- <rect/> --><style><![CDATA[a > b {}]]></style>
      <other:rect width="1" height="1"/><svg:rect width="4" height="4"/></svg:svg>`)
    expect(polylines).toHaveLength(1)
  })

  it.each(['', 'plain text', '<html></html>', '<svg><g></svg>', '<svg><rect width=5/></svg>', '<svg'])(
    'rejects %j',
    (source) => {
      expect(() => importSvg(source)).toThrow(SvgImportError)
    },
  )

  it('applies a transform about its origin', () => {
    const { bounds, warnings } = importSvg(
      mm('<rect width="10" height="10" transform="rotate(90)" transform-origin="5 5"/>'),
    )
    expect(warnings).toEqual([])
    expect(bounds!.minX).toBeCloseTo(0, 6)
    expect(bounds!.minY).toBeCloseTo(0, 6)
  })

  it('warns when a transform origin or inline transform is not applied', () => {
    const count = (attributes: string) =>
      importSvg(mm(`<rect width="5" height="5" ${attributes}/>`)).warnings.length
    expect(count('transform="rotate(9)" transform-origin="center"')).toBe(1)
    expect(count('transform="rotate(9)" style="transform-origin: 5px 5px"')).toBe(1)
    expect(count('style="rotate: 9deg"')).toBe(1)
  })

  it('honours transform and visibility on the root', () => {
    const rect = '<rect width="10" height="10"/>'
    expect(importSvg(mm(rect, 'style="display:none"')).polylines).toEqual([])
    expect(importSvg(mm(rect, 'visibility="hidden"')).polylines).toEqual([])
    expect(importSvg(mm(rect, 'transform="scale(2)"')).bounds!.width).toBeCloseTo(20, 6)
  })

  it('draws one alternative of a switch', () => {
    const { bounds, polylines } = importSvg(
      mm(`<switch><foreignObject requiredExtensions="x"/><rect systemLanguage="de" width="9" height="9"/>
        <rect width="4" height="4"/><rect width="5" height="5"/></switch>`),
    )
    expect(polylines).toHaveLength(1)
    expect(bounds!.width).toBeCloseTo(4, 6)
  })

  it('accepts any prefix bound to the SVG namespace', () => {
    const { polylines } = importSvg(
      '<ns0:svg xmlns:ns0="http://www.w3.org/2000/svg"><ns0:rect width="4" height="4"/></ns0:svg>',
    )
    expect(polylines).toHaveLength(1)
  })

  it.each([
    '<circle r="1e15"/>',
    '<rect width="1" height="1" transform="scale(1e15)"/>',
    '<path d="M0 0C1e15 0 0 1e15 1e15 1e15"/>',
  ])('skips absurdly large shapes: %s', (content) => {
    const { polylines, warnings } = importSvg(mm(content))
    expect(polylines).toEqual([])
    expect(warnings).toHaveLength(1)
  })

  it('imports the shapes fixture', () => {
    const { polylines, bounds, warnings } = importSvg(shapes)
    expect(warnings).toEqual([])
    expect(polylines.map((line) => line.closed)).toEqual([
      true, true, true, true, true, true, true, false,
    ])
    expect(bounds!.minX).toBeCloseTo(2, 6)
    expect(bounds!.maxX).toBeCloseTo(56, 6)
    expect(bounds!.maxY).toBeCloseTo(37, 6)
  })

  it('imports a long path quickly enough to be usable', () => {
    const d = `M0 0${'l.01 .01'.repeat(50_000)}`
    expect(onlyPath(`<path d="${d}"/>`).points).toHaveLength(50_001)
  }, 5000)
})
