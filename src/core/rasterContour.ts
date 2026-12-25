/**
 * Finds the silhouette of a bitmap. Decoding the image file is the caller's job:
 * this module only sees pixels.
 */
import { areaD } from 'clipper2-ts'
import { distance, type Point, type Polyline } from './geometry'

export interface RasterImage {
  readonly width: number
  readonly height: number
  /** RGBA, one byte per channel. */
  readonly data: ArrayLike<number>
}

/** How strongly each pixel belongs to the subject, from 0 to 255. */
export interface Coverage {
  readonly width: number
  readonly height: number
  readonly values: Uint8Array
}

export class RasterError extends Error {
  override readonly name = 'RasterError'
}

/** Longest side kept for tracing. Larger images are scaled down before import. */
export const MAX_RASTER_PX = 800
/** More than this is noise, and would stall later steps. */
export const MAX_TRACED_SHAPES = 4000

/** Colour distance from the background that counts as fully part of the subject. */
const SOLID_COLOR_DISTANCE = 64

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1]!

/** Averages each pixel with its neighbours, which smooths jagged edges. */
function soften({ width, height, values }: Coverage): Coverage {
  const out = new Uint8Array(values.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let dy = -1; dy <= 1; dy++) {
        const row = Math.min(height - 1, Math.max(0, y + dy)) * width
        for (let dx = -1; dx <= 1; dx++) {
          sum += values[row + Math.min(width - 1, Math.max(0, x + dx))]!
        }
      }
      out[y * width + x] = Math.round(sum / 9)
    }
  }
  return { width, height, values: out }
}

/**
 * Separates the subject from its background: by transparency when the image has
 * any, and otherwise by difference from the colour found around the border.
 */
export function detectCoverage(image: RasterImage): Coverage & { readonly method: 'alpha' | 'edge' } {
  const { width, height, data } = image
  if (width < 1 || height < 1 || data.length !== width * height * 4) {
    throw new RasterError('The image has no usable pixels.')
  }
  const count = width * height
  const values = new Uint8Array(count)
  let clear = 0
  for (let i = 0; i < count; i++) {
    values[i] = data[i * 4 + 3]!
    if (values[i]! < 128) clear++
  }
  if (clear > 0) return { ...soften({ width, height, values }), method: 'alpha' }

  const border: number[] = []
  for (let x = 0; x < width; x++) border.push(x, (height - 1) * width + x)
  for (let y = 0; y < height; y++) border.push(y * width, y * width + width - 1)
  const [r, g, b] = [0, 1, 2].map((channel) => median(border.map((i) => data[i * 4 + channel]!)))
  for (let i = 0; i < count; i++) {
    const d = Math.hypot(data[i * 4]! - r!, data[i * 4 + 1]! - g!, data[i * 4 + 2]! - b!)
    values[i] = Math.min(255, Math.round((d / SOLID_COLOR_DISTANCE) * 255))
  }
  return { ...soften({ width, height, values }), method: 'edge' }
}

// Storage --------------------------------------------------------------------

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function toBase64(bytes: readonly number[]): string {
  const out: string[] = []
  for (let i = 0; i < bytes.length; i += 3) {
    const left = bytes.length - i
    const word = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out.push(BASE64[word >> 18]!, BASE64[(word >> 12) & 63]!)
    if (left > 1) out.push(BASE64[(word >> 6) & 63]!)
    if (left > 2) out.push(BASE64[word & 63]!)
  }
  return out.join('')
}

function fromBase64(text: string): number[] {
  const out: number[] = []
  let word = 0
  let bits = 0
  for (const letter of text) {
    const value = BASE64.indexOf(letter)
    if (value < 0) throw new RasterError('The saved image data is damaged.')
    word = ((word << 6) | value) & 0xffff
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((word >> bits) & 255)
    }
  }
  return out
}

/**
 * Packs coverage into text for a project file: 16 levels, as runs. Each run is a
 * byte with the level in the high half and its length less one in the low half.
 * A low half of 15 means the rest of the length follows, seven bits at a time.
 */
export function encodeCoverage({ values }: Coverage): string {
  const bytes: number[] = []
  for (let i = 0; i < values.length; ) {
    const level = Math.round(values[i]! / 17)
    let end = i + 1
    while (end < values.length && Math.round(values[end]! / 17) === level) end++
    let rest = end - i - 1
    bytes.push((level << 4) | Math.min(rest, 15))
    if (rest >= 15) {
      rest -= 15
      while (rest > 127) {
        bytes.push((rest & 127) | 128)
        rest >>= 7
      }
      bytes.push(rest)
    }
    i = end
  }
  return toBase64(bytes)
}

export function decodeCoverage(text: string, width: number, height: number): Coverage {
  const damaged = () => new RasterError('The saved image data is damaged.')
  const bytes = fromBase64(text)
  const values = new Uint8Array(width * height)
  let at = 0
  for (let i = 0; i < bytes.length; i++) {
    const level = bytes[i]! >> 4
    let run = bytes[i]! & 15
    if (run === 15) {
      let shift = 0
      let more = true
      while (more) {
        const next = bytes[++i]
        if (next === undefined || shift > 21) throw damaged()
        run += (next & 127) << shift
        shift += 7
        more = next > 127
      }
    }
    run++
    if (at + run > values.length) throw damaged()
    values.fill(level * 17, at, at + run)
    at += run
  }
  if (at !== values.length) throw damaged()
  return { width, height, values }
}

// Tracing --------------------------------------------------------------------

/**
 * Closed loops along the line where coverage crosses `threshold` (0 to 1), in
 * pixels, with pixel centres at half positions. The subject is always on the same
 * side, so outer edges have positive area and holes negative.
 */
export function traceCoverage(coverage: Coverage, threshold: number): Point[][] {
  const { width, height, values } = coverage
  const level = Math.min(254.5, Math.max(0.5, threshold * 255))
  // Outside the image counts as empty, so shapes that touch its edge still close.
  const value = (x: number, y: number) =>
    x < 0 || y < 0 || x >= width || y >= height ? 0 : values[y * width + x]!
  const columns = width + 2

  /** Crossing points, keyed by the grid edge they lie on. */
  const points = new Map<number, Point>()
  const next = new Map<number, number>()
  const cross = (x: number, y: number, vertical: boolean): number => {
    const key = ((y + 1) * columns + (x + 1)) * 2 + (vertical ? 1 : 0)
    if (!points.has(key)) {
      const a = value(x, y)
      const b = vertical ? value(x, y + 1) : value(x + 1, y)
      const t = (level - a) / (b - a)
      points.set(key, { x: x + 0.5 + (vertical ? 0 : t), y: y + 0.5 + (vertical ? t : 0) })
    }
    return key
  }

  for (let y = -1; y < height; y++) {
    for (let x = -1; x < width; x++) {
      const a = value(x, y)
      const b = value(x + 1, y)
      const c = value(x + 1, y + 1)
      const d = value(x, y + 1)
      const shape =
        (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0)
      if (shape === 0 || shape === 15) continue
      const top = () => cross(x, y, false)
      const right = () => cross(x + 1, y, true)
      const bottom = () => cross(x, y + 1, false)
      const left = () => cross(x, y, true)
      // Cases below keep the subject on the left. Linking backwards puts it on the
      // right, which makes outer edges positive when y points down.
      const link = (from: number, to: number) => next.set(to, from)
      switch (shape) {
        case 1: link(left(), top()); break
        case 2: link(top(), right()); break
        case 3: link(left(), right()); break
        case 4: link(right(), bottom()); break
        case 6: link(top(), bottom()); break
        case 7: link(left(), bottom()); break
        case 8: link(bottom(), left()); break
        case 9: link(bottom(), top()); break
        case 11: link(bottom(), right()); break
        case 12: link(right(), left()); break
        case 13: link(right(), top()); break
        case 14: link(top(), left()); break
        default: {
          // Opposite corners: the middle decides whether they join.
          const joined = (a + b + c + d) / 4 > level
          if (shape === 5) {
            link(left(), joined ? bottom() : top())
            link(right(), joined ? top() : bottom())
          } else {
            link(top(), joined ? left() : right())
            link(bottom(), joined ? right() : left())
          }
        }
      }
    }
  }

  const loops: Point[][] = []
  // One iterator for all loops. Starting over for each would take quadratic time.
  for (const start of next.keys()) {
    const loop: Point[] = []
    let key: number | undefined = start
    while (key !== undefined && next.has(key)) {
      loop.push(points.get(key)!)
      const following: number = next.get(key)!
      next.delete(key)
      key = following
    }
    loops.push(loop)
  }
  return loops
}

/** Drops points that lie within `tolerance` of the line through the ones kept. */
export function simplifyLoop(loop: readonly Point[], tolerance: number): Point[] {
  if (loop.length < 4) return [...loop]
  // Split at the point furthest from the first, so both halves have fixed ends.
  let far = 0
  loop.forEach((p, i) => {
    if (distance(loop[0]!, p) > distance(loop[0]!, loop[far]!)) far = i
  })
  const points = [...loop, loop[0]!]
  const keep = new Uint8Array(points.length)
  keep[0] = keep[far] = 1
  const spans: [number, number][] = [[0, far], [far, points.length - 1]]
  while (spans.length > 0) {
    const [from, to] = spans.pop()!
    const a = points[from]!
    const b = points[to]!
    const length = distance(a, b)
    let worst = tolerance
    let at = -1
    for (let i = from + 1; i < to; i++) {
      const p = points[i]!
      const off =
        length === 0
          ? distance(a, p)
          : Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / length
      if (off > worst) {
        worst = off
        at = i
      }
    }
    if (at < 0) continue
    keep[at] = 1
    spans.push([from, at], [at, to])
  }
  return loop.filter((_, i) => keep[i] === 1)
}

export interface SilhouetteOptions {
  /** Width of the whole image on the material. */
  readonly widthMm: number
  /** Coverage that counts as part of the subject, from 0 to 1. */
  readonly threshold: number
  /** Also cut around holes inside the subject. */
  readonly holes: boolean
  /** Ignores specks and pinholes smaller than this. */
  readonly minAreaMm2: number
}

/** How far a traced edge may be moved to save points, in pixels. */
const SIMPLIFY_PX = 0.3

/** The subject's edges as closed millimetre paths, y down as in the image. */
export function traceSilhouette(coverage: Coverage, options: SilhouetteOptions): Polyline[] {
  const mmPerPx = options.widthMm / coverage.width
  const shapes = traceCoverage(coverage, options.threshold).flatMap((loop) => {
    const area = areaD(loop) * mmPerPx * mmPerPx
    if (Math.abs(area) < options.minAreaMm2 || (area < 0 && !options.holes)) return []
    const points = simplifyLoop(loop, SIMPLIFY_PX).map((p) => ({ x: p.x * mmPerPx, y: p.y * mmPerPx }))
    return points.length < 3 ? [] : [{ points, closed: true, role: 'artwork' as const }]
  })
  if (shapes.length > MAX_TRACED_SHAPES) {
    throw new RasterError('The image breaks up into too many small shapes to cut.')
  }
  return shapes
}
