/** Flattens curves to chords within a tolerance measured after transformation. */
import { applyMatrix, arcStep, multiply, rotation, type Matrix, type Point } from './geometry'

/**
 * Stops absurdly large shapes from exhausting memory. Shapes that reach this at
 * normal tolerances are bigger than the importer accepts.
 */
const MAX_SEGMENTS = 20_000

function segmentCount(wanted: number): number {
  return Math.min(MAX_SEGMENTS, Math.max(1, Math.ceil(wanted)))
}

/** Appends points after `p0` along a cubic Bezier. */
export function flattenCubic(
  out: Point[],
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
  tolerance: number,
): void {
  // Chord error is at most |B''| / (8 n^2), and |B''| peaks at a control point.
  const bend = Math.max(
    Math.hypot(p0.x - 2 * p1.x + p2.x, p0.y - 2 * p1.y + p2.y),
    Math.hypot(p1.x - 2 * p2.x + p3.x, p1.y - 2 * p2.y + p3.y),
  )
  const n = segmentCount(Math.sqrt((0.75 * bend) / tolerance))
  for (let i = 1; i < n; i++) {
    const t = i / n
    const s = 1 - t
    const a = s * s * s
    const b = 3 * s * s * t
    const c = 3 * s * t * t
    const d = t * t * t
    out.push({
      x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
      y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    })
  }
  out.push(p3)
}

/** Appends points after `p0` along a quadratic Bezier. */
export function flattenQuadratic(
  out: Point[],
  p0: Point,
  p1: Point,
  p2: Point,
  tolerance: number,
): void {
  const third = (a: number, b: number) => a + (2 / 3) * (b - a)
  flattenCubic(
    out,
    p0,
    { x: third(p0.x, p1.x), y: third(p0.y, p1.y) },
    { x: third(p2.x, p1.x), y: third(p2.y, p1.y) },
    p2,
    tolerance,
  )
}

/** Longest radius of the ellipse the matrix makes from a unit circle. */
function largestRadius([a, b, c, d]: Matrix): number {
  const sum = a * a + b * b + c * c + d * d
  const det = a * d - b * c
  return Math.sqrt((sum + Math.sqrt(Math.max(0, sum * sum - 4 * det * det))) / 2)
}

/**
 * Appends points after the start of an elliptical arc given by its centre, in the
 * space before `matrix` is applied. Angles are radians on the unrotated ellipse.
 */
export function flattenEllipse(
  out: Point[],
  center: Point,
  rx: number,
  ry: number,
  rotateDeg: number,
  start: number,
  sweep: number,
  matrix: Matrix,
  tolerance: number,
): void {
  const place = multiply(
    multiply(matrix, [1, 0, 0, 1, center.x, center.y]),
    multiply(rotation(rotateDeg), [rx, 0, 0, ry, 0, 0]),
  )
  const n = segmentCount(Math.abs(sweep) / arcStep(largestRadius(place), tolerance) - 1e-9)
  for (let i = 1; i <= n; i++) {
    const angle = start + (sweep * i) / n
    out.push(applyMatrix(place, { x: Math.cos(angle), y: Math.sin(angle) }))
  }
}

export interface ArcParameters {
  readonly rx: number
  readonly ry: number
  readonly rotateDeg: number
  readonly largeArc: boolean
  readonly sweep: boolean
}

/** Appends points after `from` along an SVG endpoint-form arc. */
export function flattenArc(
  out: Point[],
  from: Point,
  to: Point,
  arc: ArcParameters,
  matrix: Matrix,
  tolerance: number,
): void {
  const end = applyMatrix(matrix, to)
  let rx = Math.abs(arc.rx)
  let ry = Math.abs(arc.ry)
  if (from.x === to.x && from.y === to.y) return
  if (rx === 0 || ry === 0) {
    out.push(end)
    return
  }

  // Endpoint to centre conversion, following the SVG implementation notes.
  const phi = (arc.rotateDeg * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const hx = (from.x - to.x) / 2
  const hy = (from.y - to.y) / 2
  const x1 = cos * hx + sin * hy
  const y1 = -sin * hx + cos * hy
  const lambda = (x1 / rx) ** 2 + (y1 / ry) ** 2
  if (lambda > 1) {
    rx *= Math.sqrt(lambda)
    ry *= Math.sqrt(lambda)
  }
  const scaled = (x1 / rx) ** 2 + (y1 / ry) ** 2
  const factor =
    Math.sqrt(Math.max(0, (1 - scaled) / scaled)) * (arc.largeArc === arc.sweep ? -1 : 1)
  const cx = (factor * rx * y1) / ry
  const cy = (-factor * ry * x1) / rx
  const start = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx)
  let sweep = Math.atan2((-y1 - cy) / ry, (-x1 - cx) / rx) - start
  if (arc.sweep && sweep < 0) sweep += 2 * Math.PI
  if (!arc.sweep && sweep > 0) sweep -= 2 * Math.PI

  const center = {
    x: cos * cx - sin * cy + (from.x + to.x) / 2,
    y: sin * cx + cos * cy + (from.y + to.y) / 2,
  }
  flattenEllipse(out, center, rx, ry, arc.rotateDeg, start, sweep, matrix, tolerance)
  // Land exactly on the endpoint, so the next segment starts without a gap.
  out[out.length - 1] = end
}
