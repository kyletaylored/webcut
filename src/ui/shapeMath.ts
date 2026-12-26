/** Moving, resizing and turning added shapes with the pointer. */
import type { ShapeEdit } from '../core/edits'
import {
  applyMatrix,
  computeBounds,
  multiply,
  rotation,
  translatePolylines,
  type Bounds,
  type Matrix,
  type Point,
  type Polyline,
} from '../core/geometry'
import { orientToCorner, transformArtwork, type Layout } from '../core/layout'
import type { ArtworkEdit, ArtworkTransform, CutRecipe, OriginCorner } from '../core/recipe'
import { place, wrapDegrees } from './transformMath'

const round = (value: number, places = 2) => Number(value.toFixed(places)) + 0

/** How the artwork sits on the mat, apart from its scale and position. */
export interface Orientation {
  readonly transform: ArtworkTransform
  readonly corner: OriginCorner
}

export function orientArtwork(
  artwork: readonly Polyline[],
  { transform, corner }: Orientation,
): Polyline[] {
  return orientToCorner(transformArtwork(artwork, transform), corner)
}

/** Turns directions on the finished artwork into directions on the mat, keeping lengths. */
function turnToMat({ transform, corner }: Orientation): Matrix {
  const turned = multiply([transform.mirrorX ? -1 : 1, 0, 0, 1, 0, 0], rotation(transform.rotateDeg))
  const x = corner.endsWith('left') ? -1 : 1
  const y = corner.startsWith('back') ? -1 : 1
  return multiply([x, 0, 0, y, 0, 0], turned)
}

/** The reverse of `turnToMat`, whose matrix only turns and flips. */
function turnFromMat(orientation: Orientation, p: Point): Point {
  const [a, b, c, d] = turnToMat(orientation)
  return { x: a * p.x + b * p.y, y: c * p.x + d * p.y }
}

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y })
const subtract = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y })

/** Where a point of the source artwork lands, before the job is put in its place. */
export function orientPoint(p: Point, orientation: Orientation): Point {
  const { scaleX, scaleY } = orientation.transform
  return applyMatrix(turnToMat(orientation), { x: p.x * scaleX, y: p.y * scaleY })
}

/** One copy with nothing else around it. The middle of the source artwork is at zero. */
export function layoutAlone(
  artwork: readonly Polyline[],
  middle: Point,
  orientation: Orientation,
): Layout {
  const at = orientPoint(middle, orientation)
  const polylines = translatePolylines(orientArtwork(artwork, orientation), -at.x, -at.y)
  const bounds = computeBounds(polylines)
  return { polylines, bounds, copies: 1, firstCopy: bounds, unplaced: 0 }
}

/** Where the middle of the source artwork is in the first copy. Null when copies are turned. */
export function middleOnMat(
  artwork: readonly Polyline[],
  middle: Point,
  { firstCopy }: Layout,
  orientation: Orientation,
): Point | null {
  const box = computeBounds(orientArtwork(artwork, orientation))
  if (!box || !firstCopy) return null
  const shift = { x: firstCopy.minX - box.minX, y: firstCopy.minY - box.minY }
  return add(orientPoint(middle, orientation), shift)
}

// Copies ---------------------------------------------------------------------

/** A copy in the grid, counted from the origin. */
export interface Copy {
  readonly column: number
  readonly row: number
}

export const FIRST_COPY: Copy = { column: 0, row: 0 }

type GridRecipe = Pick<CutRecipe, 'grid' | 'weeding'>

/** How far one copy is from the next. */
function copyPitch({ grid, weeding }: GridRecipe, first: Bounds): Point {
  const margin = weeding.box.enabled && weeding.box.scope === 'copy' ? 2 * weeding.box.marginMm : 0
  return { x: first.width + margin + grid.gapXMm, y: first.height + margin + grid.gapYMm }
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value))

export function copyNear(recipe: GridRecipe, first: Bounds, p: Point): Copy {
  const pitch = copyPitch(recipe, first)
  const index = (offset: number, step: number, count: number) =>
    step > 0 ? clamp(Math.round(offset / step), count - 1) : 0
  return {
    column: index(p.x - (first.minX + first.maxX) / 2, pitch.x, recipe.grid.columns),
    row: index(p.y - (first.minY + first.maxY) / 2, pitch.y, recipe.grid.rows),
  }
}

/** The way from the first copy to another. A copy that is gone counts as the nearest left. */
export function copyOffset(recipe: GridRecipe, first: Bounds, copy: Copy): Point {
  const pitch = copyPitch(recipe, first)
  return {
    x: clamp(copy.column, recipe.grid.columns - 1) * pitch.x,
    y: clamp(copy.row, recipe.grid.rows - 1) * pitch.y,
  }
}

/**
 * Keeps the rest of `copy` still after an edit. The job is placed by its corner,
 * so an edit that reaches past the artwork would otherwise push everything along.
 */
export function holdStill(
  recipe: CutRecipe,
  before: readonly Polyline[],
  after: readonly Polyline[],
  corner: OriginCorner,
  copy: Copy,
): CutRecipe {
  const orientation = { transform: recipe.transform, corner }
  const was = computeBounds(orientArtwork(before, orientation))
  const now = computeBounds(orientArtwork(after, orientation))
  if (!was || !now) return recipe
  const offset = subtract(copyOffset(recipe, now, copy), copyOffset(recipe, was, copy))
  return place(recipe, now.minX - was.minX - offset.x, now.minY - was.minY - offset.y)
}

// Shapes ---------------------------------------------------------------------

/** A side or corner of a shape, along its own axes. Zero is the middle of that axis. */
export interface Grip {
  readonly x: -1 | 0 | 1
  readonly y: -1 | 0 | 1
}

export const GRIPS: readonly Grip[] = [
  { x: 1, y: 1 }, { x: 0, y: 1 }, { x: -1, y: 1 }, { x: -1, y: 0 },
  { x: -1, y: -1 }, { x: 0, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 },
]

const shapeTurn = (edit: ShapeEdit, orientation: Orientation) =>
  multiply(turnToMat(orientation), rotation(edit.rotateDeg))

/** A grip's place on the mat, given where the middle of the artwork is. */
export function gripPoint(edit: ShapeEdit, orientation: Orientation, middle: Point, grip: Grip): Point {
  // Artwork x runs left, so a shape to the right has a negative x.
  const center = applyMatrix(turnToMat(orientation), { x: -edit.rightMm, y: edit.upMm })
  const half = { x: (grip.x * edit.widthMm) / 2, y: (grip.y * edit.heightMm) / 2 }
  return add(middle, add(center, applyMatrix(shapeTurn(edit, orientation), half)))
}

export function shapeContains(edit: ShapeEdit, orientation: Orientation, middle: Point, p: Point): boolean {
  const center = gripPoint(edit, orientation, middle, { x: 0, y: 0 })
  const [a, b, c, d] = shapeTurn(edit, orientation)
  const { x, y } = subtract(p, center)
  const across = (a * x + b * y) / (edit.widthMm / 2)
  const up = (c * x + d * y) / (edit.heightMm / 2)
  return edit.shape === 'ellipse'
    ? across * across + up * up <= 1
    : Math.abs(across) <= 1 && Math.abs(up) <= 1
}

/** The shape's place, as its settings give it, for a point on the mat. */
export function shapePosition(
  p: Point,
  orientation: Orientation,
  middle: Point,
): Pick<ShapeEdit, 'rightMm' | 'upMm'> {
  const { x, y } = turnFromMat(orientation, subtract(p, middle))
  return { rightMm: round(-x), upMm: round(y) }
}

/** Moves a shape by a distance on the mat. */
export function moveShape(edit: ShapeEdit, orientation: Orientation, by: Point): ShapeEdit {
  const { x, y } = turnFromMat(orientation, by)
  return { ...edit, rightMm: round(edit.rightMm - x), upMm: round(edit.upMm + y) }
}

const MIN_SHAPE_MM = 0.1
const MAX_SHAPE_MM = 10_000

/** Pulls a grip by a distance on the mat, while the opposite side stays put. */
export function resizeShape(
  edit: ShapeEdit,
  orientation: Orientation,
  grip: Grip,
  by: Point,
  keepProportions: boolean,
): ShapeEdit {
  const [a, b, c, d] = shapeTurn(edit, orientation)
  const pulled = {
    x: edit.widthMm + grip.x * (a * by.x + b * by.y),
    y: edit.heightMm + grip.y * (c * by.x + d * by.y),
  }
  if (keepProportions) {
    const across = pulled.x / edit.widthMm
    const up = pulled.y / edit.heightMm
    const wanted = grip.x === 0 ? up : grip.y === 0 ? across : Math.max(across, up)
    const least = MIN_SHAPE_MM / Math.min(edit.widthMm, edit.heightMm)
    const most = MAX_SHAPE_MM / Math.max(edit.widthMm, edit.heightMm)
    const factor = Math.min(most, Math.max(least, wanted))
    pulled.x = edit.widthMm * factor
    pulled.y = edit.heightMm * factor
  }
  const size = (value: number) => Math.min(MAX_SHAPE_MM, Math.max(MIN_SHAPE_MM, round(value)))
  const widthMm = size(pulled.x)
  const heightMm = size(pulled.y)
  const shift = applyMatrix(rotation(edit.rotateDeg), {
    x: (grip.x * (widthMm - edit.widthMm)) / 2,
    y: (grip.y * (heightMm - edit.heightMm)) / 2,
  })
  return {
    ...edit,
    widthMm,
    heightMm,
    rightMm: round(edit.rightMm - shift.x),
    upMm: round(edit.upMm + shift.y),
  }
}

/** Turns a shape about its own middle, clockwise on screen. */
export function turnShape(
  edit: ShapeEdit,
  { mirrorX }: ArtworkTransform,
  degrees: number,
  snapDegrees = 0,
): ShapeEdit {
  let angle = edit.rotateDeg + (mirrorX ? -degrees : degrees)
  if (snapDegrees > 0) angle = Math.round(angle / snapDegrees) * snapDegrees
  return { ...edit, rotateDeg: round(wrapDegrees(angle), 1) }
}

/** Shapes that went into an edit, such as the circle that a cutout was made with. */
export function shapesWithin(edits: readonly ArtworkEdit[], id: string): ShapeEdit[] {
  const edit = edits.find((other) => other.id === id)
  if (edit?.type === 'shape') return [edit]
  if (edit?.type !== 'boolean') return []
  // Edits only build on earlier ones, which also keeps this from going in circles.
  const earlier = edits.slice(0, edits.indexOf(edit))
  return edit.paths.flatMap((path) => shapesWithin(earlier, path))
}
