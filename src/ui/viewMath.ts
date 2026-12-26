/**
 * Maps the mat to the screen. The mat is seen from the front of the machine, so
 * the origin is in the corner of the screen that matches the machine's.
 */
import type { Bounds, Point } from '../core/geometry'
import type { OriginCorner } from '../core/recipe'
import type { Timeline } from '../core/simulate'

export interface View {
  /** Pixels per millimetre. */
  readonly scale: number
  /** Screen position of the machine origin. */
  readonly originX: number
  readonly originY: number
  /** 1 when x runs right on screen, -1 when it runs left. */
  readonly dirX: 1 | -1
  /** 1 when y runs down on screen, -1 when it runs up. */
  readonly dirY: 1 | -1
}

/** Which way the axes run on screen for an origin corner. */
export function axisDirections(corner: OriginCorner): Pick<View, 'dirX' | 'dirY'> {
  return { dirX: corner.endsWith('right') ? -1 : 1, dirY: corner.startsWith('front') ? -1 : 1 }
}

export const MIN_SCALE = 0.05
export const MAX_SCALE = 200
export const RULER_PX = 24
const MARGIN_PX = 28
/** Room under the front edge for its label and the floating bars. */
const FRONT_MARGIN_PX = 84

export const toScreen = (view: View, p: Point): Point => ({
  x: view.originX + view.dirX * p.x * view.scale,
  y: view.originY + view.dirY * p.y * view.scale,
})

export const toMat = (view: View, p: Point): Point => ({
  x: (view.dirX * (p.x - view.originX)) / view.scale,
  y: (view.dirY * (p.y - view.originY)) / view.scale,
})

const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))

/** Zooms while keeping the mat point under `at` still. */
export function zoomAt(view: View, at: Point, factor: number): View {
  const scale = clampScale(view.scale * factor)
  const ratio = scale / view.scale
  return {
    ...view,
    scale,
    originX: at.x + (view.originX - at.x) * ratio,
    originY: at.y + (view.originY - at.y) * ratio,
  }
}

interface Size {
  readonly width: number
  readonly height: number
}

/** Shows the full roll width, with the edge the feed starts from near its side of the screen. */
export function fitMat(
  size: Size,
  rollWidthMm: number,
  job: Bounds | null,
  corner: OriginCorner = 'front-right',
): View {
  const { dirX, dirY } = axisDirections(corner)
  const width = Math.max(1, size.width - RULER_PX)
  const height = Math.max(1, size.height - RULER_PX)
  const depth = Math.max(rollWidthMm / 3, job ? job.maxY : 0)
  const scale = clampScale(
    Math.min(
      (width - 2 * MARGIN_PX) / rollWidthMm,
      Math.max(1, height - MARGIN_PX - FRONT_MARGIN_PX) / depth,
    ),
  )
  return {
    scale,
    originX: (width - dirX * rollWidthMm * scale) / 2,
    originY: dirY < 0 ? height - FRONT_MARGIN_PX : 2 * MARGIN_PX,
    dirX,
    dirY,
  }
}

export function fitJob(size: Size, job: Bounds, corner: OriginCorner = 'front-right'): View {
  const { dirX, dirY } = axisDirections(corner)
  const width = Math.max(1, size.width - RULER_PX)
  const height = Math.max(1, size.height - RULER_PX - FRONT_MARGIN_PX + MARGIN_PX)
  const scale = clampScale(
    Math.min(
      Math.max(1, width - 3 * MARGIN_PX) / Math.max(job.width, 1),
      Math.max(1, height - 3 * MARGIN_PX) / Math.max(job.height, 1),
    ),
  )
  return {
    scale,
    originX: width / 2 - dirX * ((job.minX + job.maxX) / 2) * scale,
    originY: height / 2 - dirY * ((job.minY + job.maxY) / 2) * scale,
    dirX,
    dirY,
  }
}

/** Label spacing in mm (1, 2 or 5 times a power of ten) at least `minPx` apart. */
export function rulerStep(scale: number, minPx = 64): { major: number; minor: number } {
  const target = minPx / scale
  const power = 10 ** Math.floor(Math.log10(target))
  const lead = [1, 2, 5, 10].find((n) => n * power >= target * (1 - 1e-9)) ?? 10
  return { major: lead * power, minor: (lead * power) / (lead === 2 ? 4 : 5) }
}

/** Multiples of `step` within a range, free of accumulated rounding error. */
export function ticks(from: number, to: number, step: number): number[] {
  const out: number[] = []
  for (let i = Math.ceil(from / step - 1e-9); i * step <= to + 1e-9; i++) out.push(i * step)
  return out
}

const n = (value: number) => Math.round(value * 1000) / 1000

export interface JobDrawing {
  readonly cut: string
  readonly weed: string
  readonly outOfBounds: string
  readonly travel: string
  /** Where the blade goes down for each path, in cut order. */
  readonly starts: readonly Point[]
}

export function drawJob(
  timeline: Timeline,
  /** Weeding and blade alignment cuts, which are drawn apart from the artwork. */
  isWeed: (path: number) => boolean,
  outOfBounds: ReadonlySet<number>,
): JobDrawing {
  const parts = { cut: [] as string[], weed: [] as string[], outOfBounds: [] as string[] }
  const travel: string[] = []
  const starts: Point[] = []
  const { x, y, cutting, path } = timeline
  for (let i = 1; i < x.length; i++) {
    const at = `${n(x[i]!)} ${n(y[i]!)}`
    const index = path[i]!
    const layer = parts[outOfBounds.has(index) ? 'outOfBounds' : isWeed(index) ? 'weed' : 'cut']
    if (cutting[i]) {
      layer.push(`L${at}`)
      continue
    }
    travel.push(`M${n(x[i - 1]!)} ${n(y[i - 1]!)}L${at}`)
    if (index >= 0) {
      layer.push(`M${at}`)
      starts.push({ x: x[i]!, y: y[i]! })
    }
  }
  return {
    cut: parts.cut.join(''),
    weed: parts.weed.join(''),
    outOfBounds: parts.outOfBounds.join(''),
    travel: travel.join(''),
    starts,
  }
}

/** Path data that can be cut short at any stop, for drawing simulator progress. */
export interface ProgressDrawing {
  readonly cut: string
  readonly travel: string
  /** Length of each string once the given stop has been reached. */
  readonly cutEnd: Uint32Array
  readonly travelEnd: Uint32Array
}

export function drawProgress(timeline: Timeline): ProgressDrawing {
  const { x, y, cutting } = timeline
  const cut: string[] = []
  const travel: string[] = []
  const cutEnd = new Uint32Array(x.length)
  const travelEnd = new Uint32Array(x.length)
  let cutLength = 0
  let travelLength = 0
  for (let i = 0; i < x.length; i++) {
    const at = `${n(x[i]!)} ${n(y[i]!)}`
    if (cutting[i]) {
      const part = cutting[i - 1] ? `L${at}` : `M${n(x[i - 1]!)} ${n(y[i - 1]!)}L${at}`
      cut.push(part)
      cutLength += part.length
    } else if (i > 0) {
      const part = `M${n(x[i - 1]!)} ${n(y[i - 1]!)}L${at}`
      travel.push(part)
      travelLength += part.length
    }
    cutEnd[i] = cutLength
    travelEnd[i] = travelLength
  }
  return { cut: cut.join(''), travel: travel.join(''), cutEnd, travelEnd }
}
