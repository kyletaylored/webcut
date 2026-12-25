/**
 * Packs copies of artwork onto a roll or sheet. Pieces are placed largest first,
 * each as close to the front edge as it fits, so the same input always gives the
 * same layout.
 */
import { outlinePaths } from './booleanOps'
import {
  computeBounds,
  multiply,
  rotation,
  transformPolylines,
  type Bounds,
  type Matrix,
  type Point,
  type Polyline,
} from './geometry'

export type Piece = readonly Polyline[]
export type QuarterTurn = 0 | 90 | 180 | 270

export interface NestOptions {
  /** Room across the roll. */
  readonly widthMm: number
  /** Room along the feed. Null means no limit. */
  readonly lengthMm: number | null
  readonly spacingMm: number
  readonly rotate: boolean
  readonly method: 'contour' | 'box'
}

export interface NestPlacement {
  /** Index into the pieces given. */
  readonly piece: number
  readonly rotateDeg: QuarterTurn
  /** Nearest corner to the origin of the turned piece's bounding box. */
  readonly x: number
  readonly y: number
}

export interface NestResult {
  readonly placements: readonly NestPlacement[]
  /** Pieces that did not fit, by index, once for each copy left out. */
  readonly unplaced: readonly number[]
}

/** Allows for rounding when a piece is exactly as wide as the roll. */
const EPSILON_MM = 1e-6

function turnMatrix(piece: Piece, rotateDeg: QuarterTurn): { matrix: Matrix; bounds: Bounds } {
  // Exact values, so quarter turns do not smear coordinates.
  const turn = rotation(rotateDeg).map(Math.round) as unknown as Matrix
  return { matrix: turn, bounds: computeBounds(transformPolylines(piece, turn))! }
}

export function placePiece(piece: Piece, placement: NestPlacement): Polyline[] {
  const { matrix, bounds } = turnMatrix(piece, placement.rotateDeg)
  const move: Matrix = [1, 0, 0, 1, placement.x - bounds.minX, placement.y - bounds.minY]
  return transformPolylines(piece, multiply(move, matrix))
}

/**
 * Splits artwork into parts that can move on their own. Paths whose bounding boxes
 * touch stay together, so a shape never loses its holes or its overlapping details.
 */
export function splitParts(lines: readonly Polyline[]): Polyline[][] {
  const boxes = lines.map((line) => computeBounds([line]))
  const parent = lines.map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!
    return i
  }
  boxes.forEach((a, i) => {
    for (let k = 0; a && k < i; k++) {
      const b = boxes[k]
      if (b && a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY) {
        parent[root(i)] = root(k)
      }
    }
  })
  const parts = new Map<number, Polyline[]>()
  lines.forEach((line, i) => {
    if (!boxes[i]) return
    const key = root(i)
    const part = parts.get(key)
    if (part) part.push(line)
    else parts.set(key, [line])
  })
  return [...parts.values()]
}

/** Finds the lowest free spot for one turned piece, then claims it. */
interface Packer {
  find(piece: number, turn: QuarterTurn): Point | null
  place(piece: number, turn: QuarterTurn, at: Point): void
}

interface TurnedPiece {
  readonly bounds: Bounds
  readonly lines: readonly Polyline[]
}

type TurnLookup = (piece: number, turn: QuarterTurn) => TurnedPiece

/** Tracks the free edge of a pile of boxes, front to back. */
function boxPacker(turned: TurnLookup, options: NestOptions): Packer {
  const { spacingMm, lengthMm } = options
  // Each box carries its spacing on two sides, so the roll gains one spacing too.
  const width = options.widthMm + spacingMm + EPSILON_MM
  const length = lengthMm === null ? Infinity : lengthMm + spacingMm + EPSILON_MM
  let edge: { x: number; y: number }[] = [{ x: 0, y: 0 }]
  const size = (piece: number, turn: QuarterTurn) => {
    const { bounds } = turned(piece, turn)
    return { w: bounds.width + spacingMm, h: bounds.height + spacingMm }
  }
  return {
    find(piece, turn) {
      const { w, h } = size(piece, turn)
      let best: Point | null = null
      edge.forEach(({ x }, i) => {
        if (x + w > width) return
        let y = 0
        for (let k = i; k < edge.length && edge[k]!.x < x + w - EPSILON_MM; k++) {
          y = Math.max(y, edge[k]!.y)
        }
        if (y + h <= length && (!best || y < best.y)) best = { x, y }
      })
      return best
    },
    place(piece, turn, at) {
      const { w, h } = size(piece, turn)
      const end = at.x + w
      const behind = edge.findLast((step) => step.x <= end + EPSILON_MM)!
      edge = [
        ...edge.filter((step) => step.x < at.x - EPSILON_MM),
        { x: at.x, y: at.y + h },
        { x: end, y: behind.y },
        ...edge.filter((step) => step.x > end + EPSILON_MM),
      ]
    },
  }
}

/** Finest and coarsest grid used to compare outlines. */
const MIN_CELL_MM = 0.5
const MAX_CELL_MM = 4
const GRID_COLUMNS = 320

/** Cells of one grid row covered by a piece, from `from` up to but not including `to`. */
interface Span {
  readonly row: number
  readonly from: number
  readonly to: number
}

/** Tracks which cells of a grid are taken. */
function contourPacker(turned: TurnLookup, options: NestOptions): Packer {
  const { widthMm, lengthMm, spacingMm } = options
  const cell = Math.min(MAX_CELL_MM, Math.max(MIN_CELL_MM, widthMm / GRID_COLUMNS))
  const columns = Math.ceil(widthMm / cell) + 1
  const rows: Uint8Array[] = []
  const spans = new Map<string, Span[]>()

  /**
   * Cells whose centre is within half the spacing of the piece, plus enough to be
   * sure that two pieces with no cell in common really are far enough apart.
   */
  const cover = (piece: number, turn: QuarterTurn): Span[] => {
    const key = `${piece}/${turn}`
    const known = spans.get(key)
    if (known) return known
    const { bounds, lines } = turned(piece, turn)
    const reach = spacingMm / 2 + cell * 0.82
    const outline = outlinePaths(lines, reach, cell * 0.1)
    const out: Span[] = []
    const first = Math.floor(-reach / cell) - 1
    const last = Math.ceil((bounds.height + reach) / cell) + 1
    for (let row = first; row <= last; row++) {
      const y = bounds.minY + (row + 0.5) * cell
      // The outlines are solid and never overlap, so crossings pair up.
      const crossings: number[] = []
      for (const { points } of outline) {
        points.forEach((a, i) => {
          const b = points[(i + 1) % points.length]!
          if (a.y <= y !== b.y <= y) crossings.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y))
        })
      }
      crossings.sort((a, b) => a - b)
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const from = Math.ceil((crossings[i]! - bounds.minX) / cell - 0.5)
        const to = Math.floor((crossings[i + 1]! - bounds.minX) / cell - 0.5) + 1
        if (to > from) out.push({ row, from, to })
      }
    }
    // Check the widest rows first, since they are the likeliest to collide.
    out.sort((a, b) => b.to - b.from - (a.to - a.from))
    spans.set(key, out)
    return out
  }

  const isFree = (covered: readonly Span[], column: number, row: number) => {
    for (const span of covered) {
      // Cells beyond an edge need no check: pieces that clear each other on the
      // roll cannot be too close beyond it.
      const taken = rows[row + span.row]
      if (!taken) continue
      const to = Math.min(columns, column + span.to)
      for (let c = Math.max(0, column + span.from); c < to; c++) if (taken[c]) return false
    }
    return true
  }

  /** Where the last search ended. Cells are never freed, so nothing before it fits. */
  const reached = new Map<string, { column: number; row: number }>()
  return {
    find(piece, turn) {
      const { bounds } = turned(piece, turn)
      const lastColumn = Math.floor((widthMm - bounds.width + EPSILON_MM) / cell)
      const lastRow =
        lengthMm === null
          ? Infinity
          : Math.floor((lengthMm - bounds.height + EPSILON_MM) / cell)
      if (lastColumn < 0) return null
      const covered = cover(piece, turn)
      const key = `${piece}/${turn}`
      let { column, row } = reached.get(key) ?? { column: 0, row: 0 }
      for (; row <= lastRow; row++, column = 0) {
        for (; column <= lastColumn; column++) {
          if (isFree(covered, column, row)) {
            reached.set(key, { column, row })
            return { x: column * cell, y: row * cell }
          }
        }
      }
      reached.set(key, { column: 0, row })
      return null
    },
    place(piece, turn, at) {
      const column = Math.round(at.x / cell)
      const row = Math.round(at.y / cell)
      for (const span of cover(piece, turn)) {
        const r = row + span.row
        if (r < 0) continue
        while (rows.length <= r) rows.push(new Uint8Array(columns))
        const to = Math.min(columns, column + span.to)
        if (to > 0) rows[r]!.fill(1, Math.max(0, column + span.from), to)
      }
    },
  }
}

/** Places `copies` of every piece. Pieces without any points are ignored. */
export function nestPieces(
  pieces: readonly Piece[],
  copies: number,
  options: NestOptions,
): NestResult {
  const cache = new Map<string, TurnedPiece>()
  const turned: TurnLookup = (piece, turn) => {
    const key = `${piece}/${turn}`
    let entry = cache.get(key)
    if (!entry) {
      const { matrix, bounds } = turnMatrix(pieces[piece]!, turn)
      entry = { bounds, lines: transformPolylines(pieces[piece]!, matrix) }
      cache.set(key, entry)
    }
    return entry
  }

  const order = pieces
    .flatMap((piece, index) => {
      const bounds = computeBounds(piece)
      return bounds ? [{ index, bounds }] : []
    })
    .sort(
      (a, b) =>
        b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height ||
        Math.max(b.bounds.width, b.bounds.height) - Math.max(a.bounds.width, a.bounds.height) ||
        a.index - b.index,
    )
  const pack = options.method === 'box' ? boxPacker : contourPacker
  const packer = pack(turned, options)
  const halfTurns: QuarterTurn[] = options.method === 'box' ? [0, 90] : [0, 90, 180, 270]
  const turns: QuarterTurn[] = options.rotate ? halfTurns : [0]

  const placements: NestPlacement[] = []
  const unplaced: number[] = []
  for (const { index } of order) {
    for (let copy = 0; copy < copies; copy++) {
      let best: (NestPlacement & { readonly back: number }) | null = null
      if (options.widthMm > 0) {
        for (const rotateDeg of turns) {
          const at = packer.find(index, rotateDeg)
          if (!at) continue
          const back = at.y + turned(index, rotateDeg).bounds.height
          const gain = best ? best.back - back : Infinity
          if (gain > EPSILON_MM || (best && gain > -EPSILON_MM && at.x < best.x - EPSILON_MM)) {
            best = { piece: index, rotateDeg, ...at, back }
          }
        }
      }
      if (!best) {
        // The other copies are the same size, so they will not fit either.
        for (; copy < copies; copy++) unplaced.push(index)
        break
      }
      packer.place(index, best.rotateDeg, best)
      const { piece, rotateDeg, x, y } = best
      placements.push({ piece, rotateDeg, x, y })
    }
  }
  return { placements, unplaced }
}
