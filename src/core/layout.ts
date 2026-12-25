/** Artwork transforms, step-and-repeat grids, weeding cuts and placement. */
import {
  computeBounds,
  makeBounds,
  multiply,
  rotation,
  transformPolylines,
  translatePolylines,
  type Bounds,
  type Matrix,
  type Polyline,
} from './geometry'
import { nestPieces, placePiece, splitParts } from './nesting'
import {
  copyCount,
  type ArtworkTransform,
  type CutRecipe,
  type GridSettings,
  type OriginCorner,
  type WeedingSettings,
} from './recipe'

export interface Layout {
  /** Artwork first, then weeding cuts. */
  readonly polylines: readonly Polyline[]
  readonly bounds: Bounds | null
  readonly copies: number
  /** The copy nearest the origin. Null for nested jobs, whose copies are turned. */
  readonly firstCopy: Bounds | null
  /** Nested pieces left out because they did not fit. */
  readonly unplaced: number
}

/** Room for the job, measured from its placement. */
export interface LayoutArea {
  readonly widthMm: number
  readonly lengthMm: number | null
}

export interface LayoutOptions {
  readonly corner?: OriginCorner
  /** Room for nesting. Defaults to an 800 mm roll. */
  readonly area?: LayoutArea
}

/**
 * Artwork is loaded to read upright from a front right origin. Seen from other
 * corners the axes run the other way, so flip them to keep it upright.
 */
export function orientToCorner(polylines: readonly Polyline[], corner: OriginCorner): Polyline[] {
  const x = corner.endsWith('left') ? -1 : 1
  const y = corner.startsWith('back') ? -1 : 1
  return transformPolylines(polylines, [x, 0, 0, y, 0, 0])
}

/** Applies scale, then rotation, then the horizontal mirror. */
export function transformArtwork(
  polylines: readonly Polyline[],
  transform: ArtworkTransform,
): Polyline[] {
  const scale: Matrix = [transform.scaleX, 0, 0, transform.scaleY, 0, 0]
  const turned = multiply(rotation(transform.rotateDeg), scale)
  return transformPolylines(
    polylines,
    transform.mirrorX ? multiply([-1, 0, 0, 1, 0, 0], turned) : turned,
  )
}

export function expandBounds(bounds: Bounds, margin: number): Bounds {
  return makeBounds(
    bounds.minX - margin,
    bounds.minY - margin,
    bounds.maxX + margin,
    bounds.maxY + margin,
  )
}

function weedBox(b: Bounds): Polyline {
  return {
    role: 'weed',
    closed: true,
    points: [
      { x: b.minX, y: b.minY },
      { x: b.maxX, y: b.minY },
      { x: b.maxX, y: b.maxY },
      { x: b.minX, y: b.maxY },
    ],
  }
}

/** Repeats a cell in row-major order. */
export function stepAndRepeat(
  polylines: readonly Polyline[],
  cell: Bounds,
  grid: GridSettings,
): Polyline[] {
  const out: Polyline[] = []
  for (let row = 0; row < grid.rows; row++) {
    for (let column = 0; column < grid.columns; column++) {
      const dx = column * (cell.width + grid.gapXMm)
      const dy = row * (cell.height + grid.gapYMm)
      for (const line of translatePolylines(polylines, dx, dy)) out.push(line)
    }
  }
  return out
}

function weedLines(
  cell: Bounds,
  outer: Bounds,
  grid: GridSettings,
  lines: WeedingSettings['lines'],
): Polyline[] {
  const out: Polyline[] = []
  if (lines.betweenRows) {
    for (let row = 1; row < grid.rows; row++) {
      const y = cell.minY + row * (cell.height + grid.gapYMm) - grid.gapYMm / 2
      out.push({
        role: 'weed',
        closed: false,
        points: [
          { x: outer.minX, y },
          { x: outer.maxX, y },
        ],
      })
    }
  }
  if (lines.betweenColumns) {
    for (let column = 1; column < grid.columns; column++) {
      const x = cell.minX + column * (cell.width + grid.gapXMm) - grid.gapXMm / 2
      out.push({
        role: 'weed',
        closed: false,
        points: [
          { x, y: outer.minY },
          { x, y: outer.maxY },
        ],
      })
    }
  }
  return out
}

/**
 * One box per copy. Boxes that touch become one larger box with dividing lines,
 * so no shared edge is cut twice.
 */
function copyBoxes(cell: Bounds, grid: GridSettings): Polyline[] {
  const joinX = grid.gapXMm === 0
  const joinY = grid.gapYMm === 0
  const block = makeBounds(
    cell.minX,
    cell.minY,
    cell.minX + cell.width * (joinX ? grid.columns : 1),
    cell.minY + cell.height * (joinY ? grid.rows : 1),
  )
  const dividers = weedLines(cell, block, grid, { betweenRows: joinY, betweenColumns: joinX })
  return stepAndRepeat([weedBox(block), ...dividers], block, {
    ...grid,
    columns: joinX ? 1 : grid.columns,
    rows: joinY ? 1 : grid.rows,
  })
}

/**
 * Lays out artwork for cutting. The input is never modified, so any setting can
 * change later without importing the source again.
 *
 * With per-copy weeding boxes the grid gap separates the boxes, not the artwork,
 * so neighbouring boxes never overlap. With no gap they share a single cut.
 */
export function layoutJob(
  artwork: readonly Polyline[],
  recipe: Pick<CutRecipe, 'transform' | 'grid' | 'weeding' | 'placement' | 'nest'>,
  options: LayoutOptions = {},
): Layout {
  const { grid, weeding, placement } = recipe
  const upright = transformArtwork(artwork, recipe.transform)
  const transformed = options.corner ? orientToCorner(upright, options.corner) : upright
  const artBounds = computeBounds(transformed)
  if (!artBounds) {
    return { polylines: [], bounds: null, copies: 0, firstCopy: null, unplaced: 0 }
  }
  if (recipe.nest.enabled) return nestJob(transformed, recipe, options.area)

  const boxEachCopy = weeding.box.enabled && weeding.box.scope === 'copy'
  const cell = boxEachCopy ? expandBounds(artBounds, weeding.box.marginMm) : artBounds
  const gridBounds = makeBounds(
    cell.minX,
    cell.minY,
    cell.maxX + (grid.columns - 1) * (cell.width + grid.gapXMm),
    cell.maxY + (grid.rows - 1) * (cell.height + grid.gapYMm),
  )
  const outer =
    weeding.box.enabled && !boxEachCopy
      ? expandBounds(gridBounds, weeding.box.marginMm)
      : gridBounds

  // Touching boxes already have a cut where the weeding line would go.
  const weed = weedLines(cell, outer, grid, {
    betweenRows: weeding.lines.betweenRows && !(boxEachCopy && grid.gapYMm === 0),
    betweenColumns: weeding.lines.betweenColumns && !(boxEachCopy && grid.gapXMm === 0),
  })
  if (boxEachCopy) weed.push(...copyBoxes(cell, grid))
  else if (weeding.box.enabled) weed.push(weedBox(outer))

  const polylines = translatePolylines(
    [...stepAndRepeat(transformed, cell, grid), ...weed],
    placement.xMm - outer.minX,
    placement.yMm - outer.minY,
  )
  return {
    polylines,
    bounds: computeBounds(polylines),
    copies: copyCount(recipe),
    firstCopy: computeBounds(polylines.slice(0, transformed.length)),
    unplaced: 0,
  }
}

/** Beyond this many pieces, copies are kept whole so that packing stays quick. */
export const MAX_NESTED_PIECES = 1500

function nestJob(
  artwork: readonly Polyline[],
  recipe: Pick<CutRecipe, 'weeding' | 'placement' | 'nest'>,
  area: LayoutArea = { widthMm: 800, lengthMm: null },
): Layout {
  const { nest, weeding, placement } = recipe
  const { box } = weeding
  const boxEachPiece = box.enabled && box.scope === 'copy'
  const jobMargin = box.enabled && !boxEachPiece ? box.marginMm : 0

  const parts = nest.separateParts ? splitParts(artwork) : [artwork]
  const drawn = parts.length * nest.copies <= MAX_NESTED_PIECES ? parts : [artwork]
  const pieces = boxEachPiece
    ? drawn.map((lines) => [...lines, weedBox(expandBounds(computeBounds(lines)!, box.marginMm))])
    : drawn
  const { placements, unplaced } = nestPieces(pieces, nest.copies, {
    widthMm: area.widthMm - 2 * jobMargin,
    lengthMm: area.lengthMm === null ? null : area.lengthMm - 2 * jobMargin,
    spacingMm: nest.spacingMm,
    rotate: nest.rotate,
    method: nest.method,
  })

  const placed = placements.flatMap((at) => placePiece(pieces[at.piece]!, at))
  const inner = computeBounds(placed)
  if (!inner) {
    return { polylines: [], bounds: null, copies: 0, firstCopy: null, unplaced: unplaced.length }
  }
  const outer = expandBounds(inner, jobMargin)
  const lines = [
    ...placed.filter((line) => line.role === 'artwork'),
    ...placed.filter((line) => line.role === 'weed'),
    ...(box.enabled && !boxEachPiece ? [weedBox(outer)] : []),
  ]
  const polylines = translatePolylines(lines, placement.xMm - outer.minX, placement.yMm - outer.minY)
  return {
    polylines,
    bounds: computeBounds(polylines),
    copies: nest.copies,
    firstCopy: null,
    unplaced: unplaced.length,
  }
}
