/** Turns a toolpath into a timed list of moves, in the order the machine runs them. */
import { createAxisMapper, jobFeedLength, machineMoves, type HpglProfile } from '../drivers/hpgl'
import type { Point, Polyline } from './geometry'

export interface SimulationSpeeds {
  readonly cutMmPerSecond: number
  readonly travelMmPerSecond: number
}

/** Nominal speeds. The real ones are set on the cutter and are not known here. */
export const NOMINAL_SPEEDS: SimulationSpeeds = { cutMmPerSecond: 80, travelMmPerSecond: 300 }

/** Parallel arrays: move `i` runs from stop `i - 1` to stop `i`. Stop 0 is home. */
export interface Timeline {
  readonly x: Float64Array
  readonly y: Float64Array
  /** Seconds from the start at which each stop is reached. */
  readonly time: Float64Array
  /** 1 when the blade is down for the move into this stop. */
  readonly cutting: Uint8Array
  /** Toolpath index for each stop, or -1 for home. */
  readonly path: Int32Array
  readonly durationSeconds: number
}

/** Where machine position (0, 0) falls in layout space. */
function homePoint(profile: HpglProfile, feedLengthMm: number): Point {
  const { axes, media, origin } = profile
  const acrossInverted = axes.swapXY ? axes.invertY : axes.invertX
  const feedInverted = axes.swapXY ? axes.invertX : axes.invertY
  return {
    x: (acrossInverted ? media.cuttingWidthMm : 0) - origin.offsetMm.x,
    y: feedInverted ? feedLengthMm + origin.offsetMm.y : 0 - origin.offsetMm.y,
  }
}

export function buildTimeline(
  toolpath: readonly Polyline[],
  profile: HpglProfile,
  speeds: SimulationSpeeds = NOMINAL_SPEEDS,
): Timeline {
  const feedLength = jobFeedLength(toolpath)
  const toMachine = createAxisMapper(profile, feedLength)
  const home = homePoint(profile, feedLength)

  const x = [home.x]
  const y = [home.y]
  const time = [0]
  const cutting = [0]
  const path = [-1]
  const moveTo = (p: Point, cut: boolean, index: number) => {
    const last = x.length - 1
    const length = Math.hypot(p.x - x[last]!, p.y - y[last]!)
    x.push(p.x)
    y.push(p.y)
    time.push(time[last]! + length / (cut ? speeds.cutMmPerSecond : speeds.travelMmPerSecond))
    cutting.push(cut ? 1 : 0)
    path.push(index)
  }

  toolpath.forEach((line, index) => {
    const moves = machineMoves(line, toMachine)
    if (moves.length < 2) return
    moves.forEach(({ at }, i) => moveTo(at, i > 0, index))
  })
  if (x.length > 1) moveTo(home, false, -1)

  return {
    x: Float64Array.from(x),
    y: Float64Array.from(y),
    time: Float64Array.from(time),
    cutting: Uint8Array.from(cutting),
    path: Int32Array.from(path),
    durationSeconds: time[time.length - 1]!,
  }
}

export interface BladeState {
  readonly x: number
  readonly y: number
  readonly cutting: boolean
  /** The last stop already reached. */
  readonly stop: number
  /** Toolpath index being cut or travelled to, or -1. */
  readonly path: number
}

export function bladeAt(timeline: Timeline, seconds: number): BladeState {
  const { x, y, time, cutting, path } = timeline
  const last = time.length - 1
  if (seconds >= timeline.durationSeconds) {
    return { x: x[last]!, y: y[last]!, cutting: false, stop: last, path: path[last]! }
  }
  // Find the last stop reached by now.
  let low = 0
  let high = last
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (time[middle]! <= seconds) low = middle
    else high = middle - 1
  }
  const next = low + 1
  const span = time[next]! - time[low]!
  const t = span > 0 ? Math.max(0, (seconds - time[low]!) / span) : 0
  return {
    x: x[low]! + (x[next]! - x[low]!) * t,
    y: y[low]! + (y[next]! - y[low]!) * t,
    cutting: cutting[next] === 1,
    stop: low,
    path: path[next]!,
  }
}
