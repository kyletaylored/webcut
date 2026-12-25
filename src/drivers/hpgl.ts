/** Compiles layout-space polylines to HPGL ASCII. No DOM or serial access. */
import { tracePoints, type Point, type Polyline } from '../core/geometry'
import type { MachineProfile } from '../core/recipe'

export type HpglProfile = Pick<MachineProfile, 'axes' | 'hpgl' | 'media' | 'origin'>

export interface HpglOutput {
  readonly hpgl: string
  readonly byteLength: number
  readonly pathCount: number
  /** Paths too small to move the machine by one unit. */
  readonly droppedPaths: number
}

/**
 * Builds the function that maps layout millimetres to whole machine units.
 * `feedLengthMm` is the job's feed extent, needed only when the feed is inverted.
 */
export function createAxisMapper(
  profile: HpglProfile,
  feedLengthMm: number,
): (p: Point) => Point {
  const { axes, hpgl, media, origin } = profile
  const across = media.cuttingWidthMm
  const extentX = axes.swapXY ? feedLengthMm : across
  const extentY = axes.swapXY ? across : feedLengthMm
  return (p) => {
    const a = p.x + origin.offsetMm.x
    const f = p.y + origin.offsetMm.y
    const x = axes.swapXY ? f : a
    const y = axes.swapXY ? a : f
    return {
      x: Math.round((axes.invertX ? extentX - x : x) * hpgl.unitsPerMm),
      y: Math.round((axes.invertY ? extentY - y : y) * hpgl.unitsPerMm),
    }
  }
}

/**
 * True when the axis rules would cut a mirror image. Layout space is y-down and
 * machine space is y-up, so a faithful mapping flips handedness exactly once.
 */
export function axesMirrorOutput(axes: MachineProfile['axes']): boolean {
  const flips = Number(axes.swapXY) + Number(axes.invertX) + Number(axes.invertY)
  return flips % 2 === 0
}

/** The job's furthest feed position, which inverted feed axes measure from. */
export function jobFeedLength(polylines: readonly Polyline[], profile: HpglProfile): number {
  let feedLength = 0
  for (const line of polylines) {
    for (const p of line.points) feedLength = Math.max(feedLength, p.y + profile.origin.offsetMm.y)
  }
  return feedLength
}

export interface MachineMove {
  readonly at: Point
  /** Whole machine units. */
  readonly unit: Point
}

/**
 * The positions one path visits, skipping steps too small to move the machine.
 * A path with fewer than two positions is not cut.
 */
export function machineMoves(line: Polyline, toMachine: (p: Point) => Point): MachineMove[] {
  const moves: MachineMove[] = []
  for (const at of tracePoints(line)) {
    const unit = toMachine(at)
    const last = moves[moves.length - 1]?.unit
    if (!last || last.x !== unit.x || last.y !== unit.y) moves.push({ at, unit })
  }
  return moves
}

/** Bounds are not enforced here: run diagnostics before sending a job. */
export function compileHpgl(polylines: readonly Polyline[], profile: HpglProfile): HpglOutput {
  for (const line of polylines) {
    if (!line.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
      throw new RangeError('Cannot compile a path with non-finite coordinates')
    }
  }

  const toMachine = createAxisMapper(profile, jobFeedLength(polylines, profile))
  const perCommand = profile.hpgl.maxPointsPerCommand
  const commands = ['IN', 'PA', 'SP1']
  let pathCount = 0
  let droppedPaths = 0

  for (const line of polylines) {
    const coords = machineMoves(line, toMachine).map(({ unit }) => `${unit.x},${unit.y}`)
    if (coords.length < 2) {
      droppedPaths++
      continue
    }
    pathCount++
    commands.push(`PU${coords[0]}`)
    for (let i = 1; i < coords.length; i += perCommand) {
      commands.push(`PD${coords.slice(i, i + perCommand).join(',')}`)
    }
  }

  commands.push('PU0,0', 'SP0')
  const hpgl = `${commands.join(';')};`
  // Output is pure ASCII, so characters and bytes are the same count.
  return { hpgl, byteLength: hpgl.length, pathCount, droppedPaths }
}
