/**
 * Drag-knife compensation.
 *
 * A drag knife's tip trails the holder's axis by a fixed offset. To make the tip
 * follow the artwork, the axis runs one offset ahead of it, and at each corner it
 * swings on an arc around the tip so the blade turns in place.
 */
import {
  arcStep,
  dedupePoints,
  distance,
  makeBounds,
  type Bounds,
  type Point,
  type Polyline,
} from './geometry'

export interface BladeSettings {
  readonly offsetMm: number
  /** Distance to keep cutting past the start of a closed path. */
  readonly overcutMm: number
  /** Largest gap between a swivel arc and its chords. */
  readonly arcToleranceMm?: number
}

const DEFAULT_ARC_TOLERANCE_MM = 0.01

/** Vertices the tip should visit, including closure and overcut. */
function tipPath(line: Polyline, overcutMm: number): Point[] {
  const points = dedupePoints(line.points, line.closed)
  const first = points[0]
  if (!line.closed || !first || points.length < 2) return points

  const path = [...points, first]
  let remaining = overcutMm
  // At most one extra lap, however long the requested overcut.
  for (let i = 0; i < points.length && remaining > 0; i++) {
    const from = points[i]!
    const to = points[(i + 1) % points.length]!
    const length = distance(from, to)
    const t = Math.min(1, remaining / length)
    path.push(t === 1 ? to : { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
    remaining -= length
  }
  return dedupePoints(path, false)
}

/** Shortest signed turn in (-PI, PI], so reversals always swing the same way. */
function turnBetween(from: number, to: number): number {
  let delta = to - from
  while (delta <= -Math.PI) delta += 2 * Math.PI
  while (delta > Math.PI) delta -= 2 * Math.PI
  return delta
}

/**
 * Converts one tip path to the holder path that cuts it. The result is always an
 * open polyline, because the holder does not finish where it started.
 */
export function compensatePolyline(line: Polyline, blade: BladeSettings): Polyline {
  const tolerance = blade.arcToleranceMm ?? DEFAULT_ARC_TOLERANCE_MM
  const offset = line.bladeOffsetMm ?? blade.offsetMm
  const tip = tipPath(line, blade.overcutMm)
  if (offset === 0 || tip.length < 2) return { ...line, points: tip, closed: false }

  const step = arcStep(offset, tolerance)
  const ahead = (p: Point, angle: number): Point => ({
    x: p.x + offset * Math.cos(angle),
    y: p.y + offset * Math.sin(angle),
  })

  const out: Point[] = []
  let heading: number | null = null
  for (let i = 0; i + 1 < tip.length; i++) {
    const from = tip[i]!
    const to = tip[i + 1]!
    const next = Math.atan2(to.y - from.y, to.x - from.x)
    if (heading !== null) {
      const turn = turnBetween(heading, next)
      const steps = Math.ceil(Math.abs(turn) / step)
      for (let k = 1; k < steps; k++) out.push(ahead(from, heading + (turn * k) / steps))
    }
    out.push(ahead(from, next), ahead(to, next))
    heading = next
  }
  return { ...line, points: dedupePoints(out, false), closed: false }
}

export function compensatePolylines(
  polylines: readonly Polyline[],
  blade: BladeSettings,
): Polyline[] {
  return polylines.map((line) => compensatePolyline(line, blade))
}

export interface TestCutOptions {
  readonly origin?: Point
  readonly sizeMm?: number
  /** Clear space between nested shapes. */
  readonly insetMm?: number
  readonly levels?: number
}

/**
 * Nested shapes alternating square and diamond, outermost first. Each fits inside
 * the previous one with at least `insetMm` to spare; levels that no longer fit
 * are left out.
 */
export function generateTestCut(options: TestCutOptions = {}): Polyline[] {
  const { origin = { x: 1, y: 1 }, sizeMm = 20, insetMm = 1.5, levels = 3 } = options
  if (!(sizeMm > 0)) throw new RangeError('sizeMm must be greater than zero')
  if (!(insetMm >= 0)) throw new RangeError('insetMm must not be negative')

  const cx = origin.x + sizeMm / 2
  const cy = origin.y + sizeMm / 2
  const out: Polyline[] = []
  let reach = sizeMm / 2
  for (let level = 0; level < levels && reach > 0; level++) {
    const square = level % 2 === 0
    const corners: [number, number][] = square
      ? [[-1, -1], [1, -1], [1, 1], [-1, 1]]
      : [[0, -1], [1, 0], [0, 1], [-1, 0]]
    out.push({
      role: 'artwork',
      closed: true,
      points: corners.map(([x, y]) => ({ x: cx + x * reach, y: cy + y * reach })),
    })
    // Diamond points sit straight in from the square's sides. Square corners
    // touch a diamond of half-diagonal r at r / 2, less the inset measured
    // perpendicular to the slanted edge.
    reach = square ? reach - insetMm : (reach - insetMm * Math.SQRT2) / 2
  }
  return out
}

export interface SweepOptions {
  readonly fromMm: number
  readonly toMm: number
  readonly steps: number
  readonly sizeMm: number
}

export interface SweepTile {
  readonly offsetMm: number
  /** Small squares cut beside the tile to tell it apart. */
  readonly marks: number
  readonly polylines: readonly Polyline[]
}

const SWEEP_COLUMNS = 5
const SWEEP_GAP_MM = 5
const MARK_MM = 1.5
const MARK_PITCH_MM = 3

/** Evenly spaced blade offsets, smallest first. */
export function sweepOffsets({ fromMm, toMm, steps }: SweepOptions): number[] {
  if (steps < 2) return [fromMm]
  return Array.from({ length: steps }, (_, i) =>
    Number((fromMm + ((toMm - fromMm) * i) / (steps - 1)).toFixed(3)),
  )
}

/**
 * The same test shapes once for each blade offset in a range. Tile n has n small
 * squares beside it, so tiles can be told apart after weeding or turning.
 */
export function generateOffsetSweep(options: SweepOptions): SweepTile[] {
  const { sizeMm } = options
  const marksPerRow = Math.max(1, Math.floor((sizeMm - MARK_MM) / MARK_PITCH_MM) + 1)
  const markRows = Math.ceil(options.steps / marksPerRow)
  const pitchX = sizeMm + SWEEP_GAP_MM
  const pitchY = sizeMm + SWEEP_GAP_MM + markRows * MARK_PITCH_MM
  return sweepOffsets(options).map((offsetMm, i) => {
    const x = (i % SWEEP_COLUMNS) * pitchX
    const y = Math.floor(i / SWEEP_COLUMNS) * pitchY
    const shapes = generateTestCut({ origin: { x, y }, sizeMm, insetMm: sizeMm * 0.075, levels: 3 })
    const marks = Array.from({ length: i + 1 }, (_, m): Polyline => {
      const left = x + (m % marksPerRow) * MARK_PITCH_MM
      const top = y + sizeMm + MARK_PITCH_MM - MARK_MM + Math.floor(m / marksPerRow) * MARK_PITCH_MM
      return {
        role: 'artwork',
        closed: true,
        points: [
          { x: left, y: top },
          { x: left + MARK_MM, y: top },
          { x: left + MARK_MM, y: top + MARK_MM },
          { x: left, y: top + MARK_MM },
        ],
      }
    })
    const polylines = [...shapes, ...marks].map((line) => ({ ...line, bladeOffsetMm: offsetMm }))
    return { offsetMm, marks: i + 1, polylines }
  })
}

export interface CalibrationTile {
  readonly offsetMm: number
  readonly bounds: Bounds
  /** Already compensated: send to the driver as is. */
  readonly toolpath: readonly Polyline[]
}

export interface CalibrationOptions extends TestCutOptions {
  /** Offsets to compare, cut left to right in this order. */
  readonly offsetsMm?: readonly number[]
  readonly gapMm?: number
  readonly overcutMm?: number
}

/**
 * A row of identical test cuts, each compensated for a different blade offset.
 * The tile with the sharpest, fully closed corners shows the right setting.
 */
export function generateOffsetCalibration(options: CalibrationOptions = {}): CalibrationTile[] {
  const {
    offsetsMm = [0.15, 0.2, 0.25, 0.3, 0.35],
    gapMm = 5,
    overcutMm = 0.5,
    origin = { x: 1, y: 1 },
    sizeMm = 20,
  } = options
  return offsetsMm.map((offsetMm, i) => {
    const x = origin.x + i * (sizeMm + gapMm)
    const shapes = generateTestCut({ ...options, sizeMm, origin: { x, y: origin.y } })
    return {
      offsetMm,
      bounds: makeBounds(x, origin.y, x + sizeMm, origin.y + sizeMm),
      toolpath: compensatePolylines(shapes, { offsetMm, overcutMm }),
    }
  })
}
