/** The project document: a recipe plus the artwork it applies to. */
import { z } from 'zod'
import { generateTestCut } from './bladeOffset'
import { transformPolylines, type Matrix, type Polyline } from './geometry'
import { buildCutJob, type CutJob } from './pipeline'
import { parseRecipe, recipeSchema, ValidationError, type MachineProfile } from './recipe'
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
])

export const projectSchema = z.strictObject({
  format: z.literal('webcut-project'),
  schemaVersion: z.literal(1),
  recipe: recipeSchema,
  rollWidthMm: z.number().min(10).max(10_000).default(DEFAULT_ROLL_WIDTH_MM),
  source: sourceSchema,
})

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
 * Loads artwork the right way up for someone standing at the front of the
 * machine. The origin is at front right with x running left and y running back,
 * so layout space is the front view turned by half a turn.
 */
export function loadArtwork(source: ArtworkSource, chordToleranceMm: number): Artwork {
  if (source.kind === 'test-cut') {
    const { sizeMm, insetMm, levels } = source
    return { polylines: generateTestCut({ sizeMm, insetMm, levels }), warnings: [] }
  }
  const { polylines, warnings } = importSvg(source.svg, { chordToleranceMm })
  return { polylines: transformPolylines(polylines, HALF_TURN), warnings }
}

/** Nearest-neighbour ordering slows down with the square of the path count. */
export const MAX_REORDERED_PATHS = 4000
/** Keeps a large grid of detailed artwork from exhausting memory. */
export const MAX_JOB_POINTS = 400_000

/** Points in the finished layout, before blade compensation. */
export function countJobPoints(artwork: Artwork, project: Project): number {
  const { columns, rows } = project.recipe.grid
  const perCopy = artwork.polylines.reduce((sum, line) => sum + line.points.length, 0)
  return perCopy * columns * rows
}

export function canReorder(artwork: Artwork, project: Project): boolean {
  const { columns, rows } = project.recipe.grid
  return artwork.polylines.length * columns * rows <= MAX_REORDERED_PATHS
}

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
