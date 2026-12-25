/** Finds the path under the pointer. */
import { computeBounds, distance, tracePoints, type Point, type Polyline } from '../core/geometry'

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return distance(p, a)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/**
 * The closest path within `reach` of the point. Failing that, the smallest closed
 * path around it, so clicking inside a shape selects it rather than its border.
 */
export function pathAt(lines: readonly Polyline[], p: Point, reach: number): Polyline | null {
  let near: { line: Polyline; distance: number } | null = null
  let around: { line: Polyline; area: number } | null = null
  for (const line of lines) {
    const box = computeBounds([line])
    if (!line.id || !box) continue
    if (p.x < box.minX - reach || p.x > box.maxX + reach) continue
    if (p.y < box.minY - reach || p.y > box.maxY + reach) continue
    const points = tracePoints(line)
    let inside = false
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]!
      const b = points[i]!
      const d = distanceToSegment(p, a, b)
      if (d <= reach && (!near || d < near.distance)) near = { line, distance: d }
      if (a.y > p.y !== b.y > p.y && p.x < a.x + ((p.y - a.y) * (b.x - a.x)) / (b.y - a.y)) {
        inside = !inside
      }
    }
    const area = box.width * box.height
    if (line.closed && inside && (!around || area < around.area)) around = { line, area }
  }
  return near?.line ?? around?.line ?? null
}
