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
import type { ArtworkTransform, CutRecipe, GridSettings, WeedingSettings } from './recipe'

export interface Layout {
  /** Artwork first, then weeding cuts. */
  readonly polylines: readonly Polyline[]
  readonly bounds: Bounds | null
  readonly copies: number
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
  recipe: Pick<CutRecipe, 'transform' | 'grid' | 'weeding' | 'placement'>,
): Layout {
  const { grid, weeding, placement } = recipe
  const transformed = transformArtwork(artwork, recipe.transform)
  const artBounds = computeBounds(transformed)
  if (!artBounds) return { polylines: [], bounds: null, copies: 0 }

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
  return { polylines, bounds: computeBounds(polylines), copies: grid.columns * grid.rows }
}
