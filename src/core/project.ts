/** The project document: a recipe plus the artwork it applies to. */
import { z } from 'zod'
import { generateOffsetSweep, generateTestCut } from './bladeOffset'
import { prepareArtwork } from './edits'
import { transformPolylines, type Matrix, type Polyline } from './geometry'
import { buildCutJob, type CutJob } from './pipeline'
import { decodeCoverage, traceSilhouette } from './rasterContour'
import {
  copyCount,
  parseRecipe,
  recipeSchema,
  ValidationError,
  type CutRecipe,
  type MachineProfile,
} from './recipe'
import { importSvg } from './svgImport'

export const PROJECT_EXTENSION = '.webcut.json'
export const DEFAULT_ROLL_WIDTH_MM = 800

export const sourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('svg'), fileName: z.string().max(500), svg: z.string() }),
  z.strictObject({
    kind: z.literal('test-cut'),
    sizeMm: z.number().positive().max(200),
    insetMm: z.number().min(0).max(100),
    levels: z.int().min(1).max(20),
  }),
  /** Test shapes repeated over a range of blade offsets. */
  z
    .strictObject({
      kind: z.literal('offset-sweep'),
      fromMm: z.number().min(0).max(5),
      toMm: z.number().min(0).max(5),
      steps: z.int().min(2).max(15),
      sizeMm: z.number().min(5).max(100),
    })
    .refine((sweep) => sweep.fromMm < sweep.toMm, {
      path: ['toMm'],
      message: 'The last offset must be larger than the first',
    }),
  /** A bitmap reduced to how much of each pixel belongs to the subject. */
  z.strictObject({
    kind: z.literal('raster'),
    fileName: z.string().max(500),
    widthPx: z.int().min(1).max(2000),
    heightPx: z.int().min(1).max(2000),
    /** See `encodeCoverage`. */
    coverage: z.string().max(6_000_000),
    /** Width of the whole image on the material. */
    widthMm: z.number().positive().max(10_000),
    threshold: z.number().min(0.02).max(0.98).default(0.5),
    holes: z.boolean().default(false),
    minAreaMm2: z.number().min(0).max(10_000).default(1),
  }),
])

export const projectSchema = z.strictObject({
  format: z.literal('webcut-project'),
  schemaVersion: z.literal(1),
  recipe: recipeSchema,
  rollWidthMm: z.number().min(10).max(10_000).default(DEFAULT_ROLL_WIDTH_MM),
  source: sourceSchema,
})

export type RasterSource = Extract<ArtworkSource, { kind: 'raster' }>
export type ArtworkSource = z.output<typeof sourceSchema>
export type Project = z.output<typeof projectSchema>

export function createProject(source: ArtworkSource, recipe: unknown = {}): Project {
  return {
    format: 'webcut-project',
    schemaVersion: 1,
    recipe: parseRecipe(recipe),
    rollWidthMm: DEFAULT_ROLL_WIDTH_MM,
    source,
  }
}

/** Reads a project file. Throws ValidationError. */
export function parseProject(text: string): Project {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ValidationError('project file', ['it is not valid JSON'])
  }
  const result = projectSchema.safeParse(value)
  if (result.success) return result.data
  throw new ValidationError(
    'project file',
    result.error.issues.map((issue) => `${issue.path.map(String).join('.') || 'file'}: ${issue.message}`),
  )
}

export function serializeProject(project: Project): string {
  return `${JSON.stringify(project, null, 2)}\n`
}

export interface Artwork {
  readonly polylines: readonly Polyline[]
  readonly warnings: readonly string[]
}

const HALF_TURN: Matrix = [-1, 0, 0, -1, 0, 0]

/**
 * Loads source artwork the right way up for someone standing at the front of a
 * machine with its origin at front right. There x runs left and y runs back, so
 * layout space is the front view turned by half a turn. Layout allows for other
 * origins.
 */
export function loadArtwork(source: ArtworkSource, chordToleranceMm: number): Artwork {
  if (source.kind === 'test-cut') {
    const { sizeMm, insetMm, levels } = source
    return { polylines: generateTestCut({ sizeMm, insetMm, levels }), warnings: [] }
  }
  if (source.kind === 'offset-sweep') {
    return { polylines: generateOffsetSweep(source).flatMap((tile) => tile.polylines), warnings: [] }
  }
  if (source.kind === 'raster') {
    const coverage = decodeCoverage(source.coverage, source.widthPx, source.heightPx)
    return { polylines: transformPolylines(traceSilhouette(coverage, source), HALF_TURN), warnings: [] }
  }
  const { polylines, warnings } = importSvg(source.svg, { chordToleranceMm })
  return { polylines: transformPolylines(polylines, HALF_TURN), warnings }
}

/** Adds the recipe's edits and layers to loaded artwork. */
export function editArtwork(
  source: Artwork,
  recipe: Pick<CutRecipe, 'edits' | 'layers' | 'import' | 'transform'>,
): Artwork {
  const { polylines, warnings } = prepareArtwork(source.polylines, recipe)
  return { polylines, warnings: [...source.warnings, ...warnings] }
}

/** The artwork a project cuts: its source with every edit applied. */
export function loadProjectArtwork({ source, recipe }: Project): Artwork {
  return editArtwork(loadArtwork(source, recipe.import.chordToleranceMm), recipe)
}

/** Nearest-neighbour ordering slows down with the square of the path count. */
export const MAX_REORDERED_PATHS = 4000
/** Keeps a large grid of detailed artwork from exhausting memory. */
export const MAX_JOB_POINTS = 400_000

/** Points in the finished layout, before blade compensation. */
export function countJobPoints(artwork: Artwork, project: Project): number {
  const perCopy = artwork.polylines.reduce((sum, line) => sum + line.points.length, 0)
  return perCopy * copyCount(project.recipe)
}

export function canReorder(artwork: Artwork, project: Project): boolean {
  return artwork.polylines.length * copyCount(project.recipe) <= MAX_REORDERED_PATHS
}

/** Expects artwork from `loadProjectArtwork` or `editArtwork`. */
export function buildProjectJob(
  artwork: Artwork,
  project: Project,
  profile: MachineProfile,
): CutJob {
  const { recipe, rollWidthMm } = project
  const runnable = canReorder(artwork, project)
    ? recipe
    : { ...recipe, optimize: { ...recipe.optimize, reorder: false } }
  return buildCutJob(artwork.polylines, runnable, profile, { rollWidthMm })
}
