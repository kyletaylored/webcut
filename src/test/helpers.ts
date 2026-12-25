import type { Point, Polyline } from '../core/geometry'

export function closed(...points: [number, number][]): Polyline {
  return { points: points.map(([x, y]) => ({ x, y })), closed: true, role: 'artwork' }
}

export function open(...points: [number, number][]): Polyline {
  return { ...closed(...points), closed: false }
}

export function square(size: number, x = 0, y = 0): Polyline {
  return closed([x, y], [x + size, y], [x + size, y + size], [x, y + size])
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  const t =
    lengthSquared === 0
      ? 0
      : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Shortest distance from a point to a path. */
export function distanceToPath(p: Point, path: readonly Point[]): number {
  let best = Infinity
  for (let i = 1; i < path.length; i++) {
    best = Math.min(best, distanceToSegment(p, path[i - 1]!, path[i]!))
  }
  return best
}
