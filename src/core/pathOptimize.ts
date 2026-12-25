/** Cut ordering and vertex reduction. Run before blade compensation. */
import { computeBounds, dedupePoints, distance, type Point, type Polyline } from './geometry'

export interface OrderOptions {
  /** Where the pen is before the first cut. */
  readonly start?: Point
  /** Let closed paths begin at whichever vertex is nearest. */
  readonly rotateClosed?: boolean
}

interface Candidate {
  readonly index: number
  readonly vertex: number
  readonly distance: number
}

/**
 * Greedy nearest-neighbour ordering. Open paths may be reversed and closed paths
 * may start at any vertex. Ties go to the earlier path, so output is stable.
 */
export function orderPolylines(
  polylines: readonly Polyline[],
  options: OrderOptions = {},
): Polyline[] {
  const { rotateClosed = true } = options
  let pen = options.start ?? { x: 0, y: 0 }
  const remaining = polylines
    .filter((line) => line.points.length > 0)
    .map((line) => ({ line, bounds: computeBounds([line])! }))
  const out: Polyline[] = []

  while (remaining.length > 0) {
    let best: Candidate = { index: 0, vertex: 0, distance: Infinity }
    for (let index = 0; index < remaining.length; index++) {
      const { line, bounds } = remaining[index]!
      const dx = Math.max(bounds.minX - pen.x, 0, pen.x - bounds.maxX)
      const dy = Math.max(bounds.minY - pen.y, 0, pen.y - bounds.maxY)
      if (Math.hypot(dx, dy) >= best.distance) continue

      const last = line.points.length - 1
      const stride = line.closed ? (rotateClosed ? 1 : line.points.length) : Math.max(1, last)
      for (let vertex = 0; vertex <= last; vertex += stride) {
        const d = distance(pen, line.points[vertex]!)
        if (d < best.distance) best = { index, vertex, distance: d }
      }
    }
    const { line } = remaining.splice(best.index, 1)[0]!
    const next = startAt(line, best.vertex)
    out.push(next)
    pen = endPoint(next)
  }
  return out
}

function startAt(line: Polyline, vertex: number): Polyline {
  if (vertex === 0) return line
  const points = line.closed
    ? [...line.points.slice(vertex), ...line.points.slice(0, vertex)]
    : line.points.toReversed()
  return { ...line, points }
}

/** Where the pen ends up after cutting a non-empty path. */
export function endPoint(line: Polyline): Point {
  return line.closed ? line.points[0]! : line.points[line.points.length - 1]!
}

/** Total pen-up distance, including the move to the first path. */
export function travelDistance(
  polylines: readonly Polyline[],
  start: Point = { x: 0, y: 0 },
): number {
  let pen = start
  let total = 0
  for (const line of polylines) {
    if (line.points.length === 0) continue
    total += distance(pen, line.points[0]!)
    pen = endPoint(line)
  }
  return total
}

/** Bounds the work on very long straight runs, at the cost of a few extra points. */
const MAX_RUN = 500

/**
 * True when every point between `from` and `to` lies within `tolerance` of the
 * straight segment and the run never doubles back.
 */
function isStraightRun(
  points: readonly Point[],
  from: number,
  to: number,
  tolerance: number,
): boolean {
  const a = points[from]!
  const b = points[to]!
  const length = distance(a, b)
  if (length === 0) return false
  const ux = (b.x - a.x) / length
  const uy = (b.y - a.y) / length
  let progress = 0
  for (let i = from + 1; i < to; i++) {
    const px = points[i]!.x - a.x
    const py = points[i]!.y - a.y
    if (Math.abs(px * uy - py * ux) > tolerance) return false
    const along = px * ux + py * uy
    if (along < progress || along > length) return false
    progress = along
  }
  return true
}

/**
 * Removes vertices that lie on a straight run. Every removed vertex is within
 * `toleranceMm` of the result, so error never builds up along gentle curves.
 */
export function mergeCollinear(line: Polyline, toleranceMm = 0.005): Polyline {
  let points = dedupePoints(line.points, line.closed)
  if (points.length < 3) return { ...line, points }

  if (line.closed) {
    // Begin at a real corner so a straight run across the seam merges as well.
    const n = points.length
    const corner = points.findIndex((p, i) => {
      const triple = [points[(i + n - 1) % n]!, p, points[(i + 1) % n]!]
      return !isStraightRun(triple, 0, 2, toleranceMm)
    })
    if (corner > 0) points = [...points.slice(corner), ...points.slice(0, corner)]
    points.push(points[0]!)
  }

  const out: Point[] = [points[0]!]
  let anchor = 0
  for (let i = 2; i < points.length; i++) {
    if (i - anchor > MAX_RUN || !isStraightRun(points, anchor, i, toleranceMm)) {
      anchor = i - 1
      out.push(points[anchor]!)
    }
  }
  if (!line.closed) out.push(points[points.length - 1]!)
  return { ...line, points: out }
}
