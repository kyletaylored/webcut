/** Applies the recipe's edits and layers to source artwork, which stays as imported. */
import { combinePaths, outlinePaths } from './booleanOps'
import { flattenEllipse } from './flatten'
import { applyMatrix, computeBounds, IDENTITY, rotation, type Point, type Polyline } from './geometry'
import type { ArtworkEdit, CutRecipe } from './recipe'

export interface PreparedArtwork {
  /** Every path has an id and a layer. */
  readonly polylines: readonly Polyline[]
  readonly warnings: readonly string[]
}

export type ShapeEdit = Extract<ArtworkEdit, { type: 'shape' }>

/** The point that added shapes are measured from. */
export function artworkMiddle(source: readonly Polyline[]): Point {
  const box = computeBounds(source)
  return box ? { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 } : { x: 0, y: 0 }
}

/**
 * Artwork x runs left and y runs up when it reads upright. Sizes are for the
 * finished cut, so `scale` is what the artwork will be scaled by afterwards.
 */
export function drawShape(
  edit: ShapeEdit,
  middle: Point,
  scale: { readonly scaleX: number; readonly scaleY: number },
  toleranceMm: number,
): Polyline {
  const { scaleX, scaleY } = scale
  const center = { x: middle.x - edit.rightMm / scaleX, y: middle.y + edit.upMm / scaleY }
  const w = edit.widthMm / 2 / scaleX
  const h = edit.heightMm / 2 / scaleY
  const points: Point[] = []
  if (edit.shape === 'ellipse') {
    flattenEllipse(points, center, w, h, 0, 0, 2 * Math.PI, IDENTITY, toleranceMm)
  } else {
    const r = Math.min(edit.cornerMm, edit.widthMm / 2, edit.heightMm / 2)
    const rx = r / scaleX
    const ry = r / scaleY
    const corners = [[1, 1], [-1, 1], [-1, -1], [1, -1]] as const
    corners.forEach(([sx, sy], i) => {
      const at = { x: center.x + sx * (w - rx), y: center.y + sy * (h - ry) }
      const start = (i * Math.PI) / 2
      if (r > 0) {
        points.push({ x: at.x + rx * Math.cos(start), y: at.y + ry * Math.sin(start) })
        flattenEllipse(points, at, rx, ry, 0, start, Math.PI / 2, IDENTITY, toleranceMm)
      } else points.push(at)
    })
  }
  if (edit.rotateDeg === 0) return { points, closed: true, role: 'artwork' }
  // Turn it at its finished size, or uneven scaling would skew it.
  const turn = rotation(edit.rotateDeg)
  const turned = points.map((p) => {
    const q = applyMatrix(turn, { x: (p.x - center.x) * scaleX, y: (p.y - center.y) * scaleY })
    return { x: center.x + q.x / scaleX, y: center.y + q.y / scaleY }
  })
  return { points: turned, closed: true, role: 'artwork' }
}

const EDIT_NAMES = { boolean: 'Combine', outline: 'Outline', shape: 'Shape' } as const

export function prepareArtwork(
  source: readonly Polyline[],
  recipe: Pick<CutRecipe, 'edits' | 'layers' | 'import' | 'transform'>,
): PreparedArtwork {
  const warnings: string[] = []
  const middle = artworkMiddle(source)
  // Edits run before scaling, so undo the scale for sizes meant for the finished cut.
  const scale = Math.sqrt(recipe.transform.scaleX * recipe.transform.scaleY)
  const tolerance = recipe.import.chordToleranceMm / scale

  let lines: Polyline[] = source.map((line, i) => ({ ...line, id: `p${i}` }))
  for (const edit of recipe.edits) {
    const name = `${EDIT_NAMES[edit.type]} ${edit.id}`
    const add = (made: readonly Polyline[]) => {
      if (made.length === 0) warnings.push(`${name} leaves nothing to cut.`)
      lines.push(...made.map((line) => ({ ...line, id: edit.id })))
    }
    if (edit.type === 'shape') {
      add([drawShape(edit, middle, recipe.transform, tolerance)])
      continue
    }
    const known = new Set(lines.map((line) => line.id))
    const missing = edit.paths.filter((id) => !known.has(id)).length
    if (missing > 0) {
      warnings.push(`${name} refers to ${missing} missing path${missing === 1 ? '' : 's'}.`)
    }
    const objects = edit.paths
      .filter((id) => known.has(id))
      .map((id) => lines.filter((line) => line.id === id))
    if (edit.type === 'boolean') {
      // Without its base, a subtraction would keep the wrong shape.
      if (objects.length < 2 || !known.has(edit.paths[0])) {
        warnings.push(`${name} was skipped because it needs at least two paths.`)
        continue
      }
      const used = new Set<string | undefined>(edit.paths)
      const made = combinePaths(edit.op, objects)
      lines = lines.filter((line) => !used.has(line.id))
      add(made)
    } else {
      const inner = edit.paths.length === 0 ? lines : objects.flat()
      const made = outlinePaths(inner, edit.offsetMm / scale, tolerance)
      if (!edit.keep) {
        const used = new Set(inner)
        lines = lines.filter((line) => !used.has(line))
      }
      add(made)
    }
  }

  const layerOf = new Map(recipe.layers.flatMap(({ id, paths }) => paths.map((path) => [path, id] as const)))
  const rest = recipe.layers[0]!.id
  return {
    polylines: lines.map((line) => ({ ...line, layer: layerOf.get(line.id!) ?? rest })),
    warnings,
  }
}
