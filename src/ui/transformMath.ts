/** Recipe changes for dragging, scaling and rotating the artwork on the mat. */
import { computeBounds, type Bounds, type Point, type Polyline } from '../core/geometry'
import { transformArtwork } from '../core/layout'
import { patchRecipe } from '../core/commands'
import type { CutRecipe } from '../core/recipe'

const round = (value: number, places: number) => {
  const factor = 10 ** places
  return Math.round(value * factor) / factor
}

/** The machine cannot reach past its origin, so placement stops at zero. */
export function place(recipe: CutRecipe, dx: number, dy: number): CutRecipe {
  return patchRecipe(recipe, {
    placement: {
      xMm: Math.max(0, round(recipe.placement.xMm + dx, 2)),
      yMm: Math.max(0, round(recipe.placement.yMm + dy, 2)),
    },
  })
}

export function moveBy(recipe: CutRecipe, dx: number, dy: number): CutRecipe {
  return place(recipe, dx, dy)
}

/** A corner of the first copy, by which side of each axis it is on. */
export interface Corner {
  readonly x: 'min' | 'max'
  readonly y: 'min' | 'max'
}

export const CORNERS: readonly Corner[] = [
  { x: 'min', y: 'min' },
  { x: 'max', y: 'min' },
  { x: 'max', y: 'max' },
  { x: 'min', y: 'max' },
]

export function cornerPoint(box: Bounds, corner: Corner): Point {
  return {
    x: corner.x === 'min' ? box.minX : box.maxX,
    y: corner.y === 'min' ? box.minY : box.maxY,
  }
}

const MIN_SCALE = 0.001
const MAX_SCALE = 1000

/** Scales evenly so `corner` follows `pointer` while the opposite corner stays put. */
export function scaleFromCorner(
  recipe: CutRecipe,
  box: Bounds,
  corner: Corner,
  pointer: Point,
): CutRecipe {
  const from = cornerPoint(box, corner)
  const anchor = cornerPoint(box, {
    x: corner.x === 'min' ? 'max' : 'min',
    y: corner.y === 'min' ? 'max' : 'min',
  })
  const dx = from.x - anchor.x
  const dy = from.y - anchor.y
  const lengthSquared = dx * dx + dy * dy
  if (lengthSquared === 0) return recipe
  const along = ((pointer.x - anchor.x) * dx + (pointer.y - anchor.y) * dy) / lengthSquared
  const { scaleX, scaleY } = recipe.transform
  const factor = Math.min(
    MAX_SCALE / Math.max(scaleX, scaleY),
    Math.max(0.02, MIN_SCALE / Math.min(scaleX, scaleY), along),
  )
  const scaled = patchRecipe(recipe, {
    transform: { scaleX: round(scaleX * factor, 5), scaleY: round(scaleY * factor, 5) },
  })
  // Placement fixes the corner nearest the origin, so make up for the others.
  return place(
    scaled,
    corner.x === 'min' ? box.width * (1 - factor) : 0,
    corner.y === 'min' ? box.height * (1 - factor) : 0,
  )
}

/** Wraps an angle to (-180, 180]. */
export function wrapDegrees(degrees: number): number {
  const wrapped = ((degrees % 360) + 360) % 360
  return wrapped > 180 ? wrapped - 360 : wrapped
}

/** Turns the artwork about the middle of the first copy, clockwise on screen. */
export function rotateBy(
  recipe: CutRecipe,
  artwork: readonly Polyline[],
  box: Bounds,
  degrees: number,
  snapDegrees = 0,
): CutRecipe {
  // The mirror applies after the rotation, so it reverses the visible direction.
  const direction = recipe.transform.mirrorX ? -1 : 1
  let angle = recipe.transform.rotateDeg + direction * degrees
  if (snapDegrees > 0) angle = Math.round(angle / snapDegrees) * snapDegrees
  const turned = patchRecipe(recipe, { transform: { rotateDeg: round(wrapDegrees(angle), 1) } })
  const after = computeBounds(transformArtwork(artwork, turned.transform))
  if (!after) return turned
  return place(turned, (box.width - after.width) / 2, (box.height - after.height) / 2)
}
