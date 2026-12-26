/** Compiles layout-space polylines to HPGL ASCII. No DOM or serial access. */
import { computeBounds, tracePoints, type Point, type Polyline } from '../core/geometry'
import type { MachineProfile } from '../core/recipe'

export type HpglProfile = Pick<MachineProfile, 'axes' | 'hpgl' | 'media' | 'origin'>

export interface CompileOptions {
  /**
   * Feed length to measure inverted feed axes from. Passes of one job must share
   * the whole job's length, or they would not line up. Defaults to these paths'.
   */
  readonly feedLengthMm?: number
}

export interface HpglOutput {
  readonly hpgl: string
  readonly byteLength: number
  /** Not counting blade alignment cuts. */
  readonly pathCount: number
  /** Paths too small to move the machine by one unit. */
  readonly droppedPaths: number
}

/**
 * Builds the function that maps layout millimetres to whole machine units.
 * `feedLengthMm` comes from `jobFeedLength`, and matters only when the feed is
 * inverted. The pointer offset along the feed is always measured the way the
 * machine counts, so correcting it works the same on inverted feeds.
 */
export function createAxisMapper(
  profile: HpglProfile,
  feedLengthMm: number,
): (p: Point) => Point {
  const { axes, hpgl, media, origin } = profile
  const across = media.cuttingWidthMm
  const unitsAcross = hpgl.unitsPerMm * hpgl.scaleAcross
  const unitsFeed = hpgl.unitsPerMm * hpgl.scaleFeed
  const acrossInverted = axes.swapXY ? axes.invertY : axes.invertX
  const feedInverted = axes.swapXY ? axes.invertX : axes.invertY
  return (p) => {
    const offsetAcross = p.x + origin.offsetMm.x
    const a = Math.round((acrossInverted ? across - offsetAcross : offsetAcross) * unitsAcross)
    const feed = (feedInverted ? feedLengthMm - p.y : p.y) + origin.offsetMm.y
    const f = Math.round(feed * unitsFeed)
    return axes.swapXY ? { x: f, y: a } : { x: a, y: f }
  }
}

/**
 * True when the axis rules would cut a mirror image. Machine space is always
 * right-handed seen from above. Layout space is left-handed when the origin is at
 * front right or back left, so there a faithful mapping flips handedness once.
 */
export function axesMirrorOutput(
  axes: MachineProfile['axes'],
  corner: MachineProfile['origin']['corner'],
): boolean {
  const flips = Number(axes.swapXY) + Number(axes.invertX) + Number(axes.invertY)
  const leftHanded = corner === 'front-right' || corner === 'back-left'
  return (flips % 2 === 1) !== leftHanded
}

/**
 * The feed position that inverted feed axes count back from. It leaves the same
 * gap before the job as there is in the layout. The blade alignment cut lies in
 * that gap, so it does not count.
 */
export function jobFeedLength(polylines: readonly Polyline[]): number {
  let first = Infinity
  let last = -Infinity
  for (const line of polylines) {
    if (line.role === 'align') continue
    for (const p of line.points) {
      first = Math.min(first, p.y)
      last = Math.max(last, p.y)
    }
  }
  return last < first ? 0 : first + last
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
export function compileHpgl(
  polylines: readonly Polyline[],
  profile: HpglProfile,
  options: CompileOptions = {},
): HpglOutput {
  return compileGroups([{ polylines }], profile, options)
}

/**
 * A lap around the edge of the job with the blade up, to check the origin,
 * direction and fit before cutting. Null when there is nothing to go around.
 */
export function compileDryRun(toolpath: readonly Polyline[], profile: HpglProfile): string | null {
  const bounds = computeBounds(toolpath.filter((line) => line.role !== 'align'))
  if (!bounds || ![bounds.width, bounds.height].every(Number.isFinite)) return null
  const { minX, minY, maxX, maxY } = bounds
  const toMachine = createAxisMapper(profile, jobFeedLength(toolpath))
  const lap = [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
    { x: minX, y: minY },
  ].map(toMachine)
  return `IN;PA;SP1;${lap.map(({ x, y }) => `PU${x},${y};`).join('')}PU0,0;SP0;`
}

export interface HpglPass {
  readonly name: string
  readonly polylines: readonly Polyline[]
}

/** Keeps a pass name inside a quoted HPGL string: printable ASCII, no quotes or semicolons. */
const markerText = (text: string) => text.replace(/[^ !#-:<-~]/g, '?').slice(0, 60)

/**
 * One program that runs every pass without stopping, with a comment before each.
 * Comments are an extension that some cutters reject, so these files are for
 * reading and for other software. Jobs streamed to a cutter never contain them.
 */
export function compileMarkedPasses(passes: readonly HpglPass[], profile: HpglProfile): HpglOutput {
  const groups = passes.map(({ name, polylines }, i) => ({
    marker: `CO"Pass ${i + 1} of ${passes.length}: ${markerText(name)}"`,
    polylines,
  }))
  return compileGroups(groups, profile, {})
}

interface PathGroup {
  readonly marker?: string
  readonly polylines: readonly Polyline[]
}

function compileGroups(
  groups: readonly PathGroup[],
  profile: HpglProfile,
  options: CompileOptions,
): HpglOutput {
  const polylines = groups.flatMap((group) => group.polylines)
  for (const line of polylines) {
    if (!line.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
      throw new RangeError('Cannot compile a path with non-finite coordinates')
    }
  }

  const feedLength = options.feedLengthMm ?? jobFeedLength(polylines)
  const toMachine = createAxisMapper(profile, feedLength)
  const perCommand = profile.hpgl.maxPointsPerCommand
  const commands = ['IN', 'PA', 'SP1']
  let pathCount = 0
  let droppedPaths = 0

  for (const group of groups) {
    if (group.marker) commands.push(group.marker)
    for (const line of group.polylines) {
      const coords = machineMoves(line, toMachine).map(({ unit }) => `${unit.x},${unit.y}`)
      if (coords.length < 2) {
        droppedPaths++
        continue
      }
      if (line.role !== 'align') pathCount++
      commands.push(`PU${coords[0]}`)
      for (let i = 1; i < coords.length; i += perCommand) {
        commands.push(`PD${coords.slice(i, i + perCommand).join(',')}`)
      }
    }
  }

  commands.push('PU0,0', 'SP0')
  const hpgl = `${commands.join(';')};`
  // Output is pure ASCII, so characters and bytes are the same count.
  return { hpgl, byteLength: hpgl.length, pathCount, droppedPaths }
}
