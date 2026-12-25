import { describe, expect, it } from 'vitest'
import { tracePoints, type Polyline } from '../core/geometry'
import { mergeCollinear, orderPolylines, travelDistance } from '../core/pathOptimize'
import { closed, distanceToPath, open, square } from './helpers'

describe('orderPolylines', () => {
  it('visits the nearest path next', () => {
    const near = square(1, 2, 0)
    const middle = square(1, 10, 0)
    const far = square(1, 50, 0)
    const input = [far, near, middle]
    const output = orderPolylines(input)
    expect(output.map((line) => Math.min(...line.points.map((p) => p.x)))).toEqual([2, 10, 50])
    expect(travelDistance(output)).toBeLessThan(travelDistance(input))
  })

  it('reverses open paths when the far end is nearer', () => {
    expect(orderPolylines([open([10, 0], [5, 0], [1, 0])])[0]).toEqual(
      open([1, 0], [5, 0], [10, 0]),
    )
  })

  it('starts closed paths at the nearest vertex unless told not to', () => {
    const line = closed([10, 10], [0, 10], [0, 1], [10, 1])
    expect(orderPolylines([line])[0]!.points[0]).toEqual({ x: 0, y: 1 })
    expect(orderPolylines([line], { rotateClosed: false })[0]).toEqual(line)
  })

  it('breaks ties by input order and drops empty paths', () => {
    const a = open([0, 5], [0, 9])
    const b = open([5, 0], [9, 0])
    expect(orderPolylines([open(), a, b])[0]).toEqual(a)
    expect(orderPolylines([b, a])[0]).toEqual(b)
  })
})

describe('mergeCollinear', () => {
  it('removes points along straight runs, including across the seam', () => {
    const line = closed([5, 0], [10, 0], [10, 5], [10, 10], [0, 10], [0, 0])
    const merged = mergeCollinear(line)
    expect(merged.points).toHaveLength(4)
    expect(merged.points).not.toContainEqual({ x: 5, y: 0 })
  })

  it('stays fast on very long straight runs', () => {
    const line: Polyline = {
      points: Array.from({ length: 100_000 }, (_, i) => ({ x: i / 100, y: 0 })),
      closed: false,
      role: 'artwork',
    }
    const { points } = mergeCollinear(line)
    expect(points.length).toBeLessThan(250)
    expect(points.at(-1)).toEqual(line.points.at(-1))
  }, 3000)

  it('keeps reversals', () => {
    const line = open([0, 0], [10, 0], [5, 0])
    expect(mergeCollinear(line)).toEqual(line)
  })

  it('does not let error build up along a gentle curve', () => {
    const arc = open(
      ...Array.from({ length: 2000 }, (_, i): [number, number] => {
        const angle = (i / 1999) * Math.PI
        return [50 * Math.cos(angle), 50 * Math.sin(angle)]
      }),
    )
    const merged = mergeCollinear(arc, 0.01)
    expect(merged.points.length).toBeLessThan(200)
    for (const p of arc.points) {
      expect(distanceToPath(p, tracePoints(merged))).toBeLessThanOrEqual(0.01 + 1e-9)
    }
    expect(merged.points.at(-1)).toEqual(arc.points.at(-1))
  })
})
