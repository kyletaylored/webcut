/**
 * Shared geometry primitives.
 *
 * Layout space is millimetres with x running across the roll and y running
 * along the feed direction, y-down as in SVG. The driver alone maps layout
 * space to machine axes.
 */
export interface Point {
  readonly x: number
  readonly y: number
}

/** `align` is the short cut that points the blade before a job. It is not part of the design. */
export type PolylineRole = 'artwork' | 'weed' | 'align'

export interface Polyline {
  readonly points: readonly Point[]
  /** Closed polylines do not repeat their first point at the end. */
  readonly closed: boolean
  readonly role: PolylineRole
  /** Names the path so edits, layers and selections can refer to it. */
  readonly id?: string
  /** Cut layer. Weeding cuts are always on the weeding layer. */
  readonly layer?: string
  /** Replaces the blade offset of the pass, for calibration tiles. */
  readonly bladeOffsetMm?: number
}

export interface Bounds {
  readonly minX: number
  readonly minY: number
  readonly maxX: number
  readonly maxY: number
  readonly width: number
  readonly height: number
}

/** Affine matrix in SVG order: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export type Matrix = readonly [a: number, b: number, c: number, d: number, e: number, f: number]

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

/** Returns the matrix that applies `n` first and then `m`. */
export function multiply(m: Matrix, n: Matrix): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

export function applyMatrix(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

export function rotation(degrees: number): Matrix {
  const radians = (degrees * Math.PI) / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  return [cos, sin, -sin, cos, 0, 0]
}

export function transformPolylines(polylines: readonly Polyline[], m: Matrix): Polyline[] {
  return polylines.map((line) => ({ ...line, points: line.points.map((p) => applyMatrix(m, p)) }))
}

export function translatePolylines(
  polylines: readonly Polyline[],
  dx: number,
  dy: number,
): Polyline[] {
  return transformPolylines(polylines, [1, 0, 0, 1, dx, dy])
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y)
}

export function makeBounds(minX: number, minY: number, maxX: number, maxY: number): Bounds {
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
}

/** Returns null when there are no points. */
export function computeBounds(polylines: readonly Polyline[]): Bounds | null {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const line of polylines) {
    for (const p of line.points) {
      if (p.x < minX) minX = p.x
      if (p.x > maxX) maxX = p.x
      if (p.y < minY) minY = p.y
      if (p.y > maxY) maxY = p.y
    }
  }
  return minX === Infinity ? null : makeBounds(minX, minY, maxX, maxY)
}

/**
 * Drops consecutive points closer than `epsilon`. For closed polylines the
 * trailing point is dropped too when it coincides with the first.
 */
export function dedupePoints(points: readonly Point[], closed: boolean, epsilon = 1e-9): Point[] {
  const out: Point[] = []
  for (const p of points) {
    const last = out[out.length - 1]
    if (!last || distance(last, p) > epsilon) out.push(p)
  }
  while (closed && out.length > 1 && distance(out[0]!, out[out.length - 1]!) <= epsilon) out.pop()
  return out
}

/** The full vertex sequence to trace, repeating the first point when closed. */
export function tracePoints(line: Polyline): readonly Point[] {
  const first = line.points[0]
  return line.closed && first ? [...line.points, first] : line.points
}

/** Angular step whose chord stays within `tolerance` of a circle of `radius`. */
export function arcStep(radius: number, tolerance: number): number {
  if (radius <= tolerance) return Math.PI / 4
  return Math.min(Math.PI / 4, 2 * Math.acos(1 - tolerance / radius))
}
