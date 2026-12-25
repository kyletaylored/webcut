/** Boolean operations and outward outlines on closed paths. Inputs are never modified. */
import {
  areaD,
  ClipType,
  EndType,
  FillRule,
  booleanOpD,
  inflatePathsD,
  JoinType,
  type PathsD,
} from 'clipper2-ts'
import type { ArtworkEdit } from './recipe'
import { dedupePoints, type Polyline } from './geometry'

export type BooleanOp = Extract<ArtworkEdit, { type: 'boolean' }>['op']

/** Decimal places kept: a tenth of a micrometre. */
const PRECISION = 4
/** Smaller leftovers are rounding noise, not shapes anyone could cut. */
const MIN_AREA_MM2 = 0.001

const CLIP_TYPES: Record<BooleanOp, ClipType> = {
  union: ClipType.Union,
  subtract: ClipType.Difference,
  intersect: ClipType.Intersection,
}

const toPath = (line: Polyline) => line.points.map(({ x, y }) => ({ x, y }))

const run = (type: ClipType, subject: PathsD, clip: PathsD | null, fill: FillRule): PathsD =>
  booleanOpD(type, subject, clip, fill, PRECISION)

function toPolylines(paths: PathsD): Polyline[] {
  return paths.flatMap((path) => {
    if (Math.abs(areaD(path)) < MIN_AREA_MM2) return []
    const points = dedupePoints(path.map(({ x, y }) => ({ x, y })), true)
    return points.length < 3 ? [] : [{ points, closed: true, role: 'artwork' as const }]
  })
}

/** The area an object covers. Paths inside its other paths are holes. */
function region(object: readonly Polyline[]): PathsD {
  const closed = object.filter((line) => line.closed && line.points.length > 2).map(toPath)
  return closed.length === 0 ? [] : run(ClipType.Union, closed, null, FillRule.EvenOdd)
}

/**
 * Combines objects from first to last: the first is the base, and each other one
 * is added to it, cut out of it, or used to trim it. Open paths have no area and
 * are ignored.
 */
export function combinePaths(op: BooleanOp, objects: readonly (readonly Polyline[])[]): Polyline[] {
  const [base, ...others] = objects.map(region)
  if (!base) return []
  return toPolylines(
    others.reduce((result, other) => run(CLIP_TYPES[op], result, other, FillRule.NonZero), base),
  )
}

/**
 * The outer edge around everything given, `offsetMm` further out and with rounded
 * corners. Shapes whose outlines meet share one, and holes are filled in.
 */
export function outlinePaths(
  lines: readonly Polyline[],
  offsetMm: number,
  toleranceMm = 0.025,
): Polyline[] {
  const usable = lines.filter((line) => line.points.length > 1)
  // Each closed path counts as solid, whichever way round it was drawn.
  const solids = usable
    .filter((line) => line.closed)
    .map(toPath)
    .map((path) => (areaD(path) < 0 ? path.toReversed() : path))
  const grow = (paths: PathsD, end: EndType) =>
    offsetMm > 0 && paths.length > 0
      ? inflatePathsD(paths, offsetMm, JoinType.Round, end, 2, PRECISION, toleranceMm)
      : []

  const merged = solids.length > 0 ? run(ClipType.Union, solids, null, FillRule.NonZero) : []
  const areas = [
    ...(offsetMm > 0 ? grow(merged, EndType.Polygon) : merged),
    ...grow(usable.filter((line) => !line.closed).map(toPath), EndType.Round),
  ]
  if (areas.length === 0) return []
  const outer = run(ClipType.Union, areas, null, FillRule.NonZero).filter((path) => areaD(path) > 0)
  // With its holes gone, an outline may now contain others. Merge those into it.
  return toPolylines(run(ClipType.Union, outer, null, FillRule.NonZero))
}
