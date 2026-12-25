/** Schemas for cut recipes and machine profiles. Unknown keys are rejected. */
import { z } from 'zod'

const mm = z.number().min(-100_000).max(100_000)
const nonNegativeMm = mm.min(0)
const scaleFactor = z.number().positive().max(1000)

export const transformSchema = z.strictObject({
  scaleX: scaleFactor.default(1),
  scaleY: scaleFactor.default(1),
  /** Positive angles turn clockwise on screen, as in SVG. */
  rotateDeg: z.number().min(-360).max(360).default(0),
  /** Flip horizontally, for heat-transfer media that is cut from the back. */
  mirrorX: z.boolean().default(false),
})

export const MAX_COPIES = 10_000

export const gridSchema = z
  .strictObject({
    columns: z.int().min(1).max(1000).default(1),
    rows: z.int().min(1).max(1000).default(1),
    /** Clear space between neighbouring cells. */
    gapXMm: nonNegativeMm.default(5),
    gapYMm: nonNegativeMm.default(5),
  })
  .refine((grid) => grid.columns * grid.rows <= MAX_COPIES, {
    message: `Grid may not exceed ${MAX_COPIES} copies`,
  })

export const weedingSchema = z.strictObject({
  box: z
    .strictObject({
      enabled: z.boolean().default(false),
      marginMm: nonNegativeMm.default(3),
      /** One box around everything, or one around each copy. */
      scope: z.enum(['job', 'copy']).default('job'),
    })
    .prefault({}),
  lines: z
    .strictObject({
      betweenRows: z.boolean().default(false),
      betweenColumns: z.boolean().default(false),
    })
    .prefault({}),
})

export const recipeSchema = z.strictObject({
  schemaVersion: z.literal(1).default(1),
  name: z.string().min(1).max(200).default('Untitled job'),
  profileId: z.string().min(1).default('hpgl-31in-laser-usb'),
  import: z
    .strictObject({
      /** Largest allowed gap between a curve and its flattened chords. */
      chordToleranceMm: z.number().min(0.001).max(5).default(0.025),
    })
    .prefault({}),
  transform: transformSchema.prefault({}),
  grid: gridSchema.prefault({}),
  weeding: weedingSchema.prefault({}),
  /**
   * Position of the job's top-left corner from the machine origin. The default
   * leaves room for the blade holder to swing past the artwork edge.
   */
  placement: z
    .strictObject({ xMm: nonNegativeMm.default(1), yMm: nonNegativeMm.default(1) })
    .prefault({}),
  blade: z
    .strictObject({
      compensate: z.boolean().default(true),
      /** Null uses the machine profile's blade offset. */
      offsetMm: z.number().min(0).max(5).nullable().default(null),
      /** Distance to keep cutting past the start of a closed path. */
      overcutMm: z.number().min(0).max(20).default(0.5),
    })
    .prefault({}),
  optimize: z
    .strictObject({
      reorder: z.boolean().default(true),
      mergeCollinear: z.boolean().default(true),
      mergeToleranceMm: z.number().min(0).max(1).default(0.005),
    })
    .prefault({}),
})

const flowControl = z.enum(['none', 'hardware'])

export const machineProfileSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    id: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase words joined by hyphens'),
    name: z.string().min(1).max(200),
    language: z.literal('hpgl'),
    media: z.strictObject({
      cuttingWidthMm: z.number().positive().max(10_000),
      /** Null means the feed length is limited only by the roll. */
      maxFeedMm: z.number().positive().nullable(),
    }),
    /**
     * How layout space maps to machine axes. swapXY puts the feed on machine X
     * and the carriage on machine Y. Inversions apply after the swap.
     */
    axes: z.strictObject({
      swapXY: z.boolean(),
      invertX: z.boolean(),
      invertY: z.boolean(),
    }),
    origin: z.strictObject({
      alignment: z.enum(['laser', 'blade']),
      /** Shift from the alignment pointer to the blade, in layout space. */
      offsetMm: z.strictObject({ x: mm, y: mm }),
    }),
    hpgl: z.strictObject({
      unitsPerMm: z.number().positive().max(1000),
      maxPointsPerCommand: z.int().min(1).max(1000),
    }),
    serial: z.strictObject({
      baudRate: z.int().positive(),
      supportedBaudRates: z.array(z.int().positive()).min(1),
      dataBits: z.union([z.literal(7), z.literal(8)]),
      stopBits: z.union([z.literal(1), z.literal(2)]),
      parity: z.enum(['none', 'even', 'odd']),
      flowControl,
      supportedFlowControls: z.array(flowControl).min(1),
    }),
    streaming: z.strictObject({
      chunkSizeBytes: z.int().min(1).max(65_536),
      interChunkDelayMs: z.number().min(0).max(10_000),
    }),
    blade: z.strictObject({ offsetMm: z.number().min(0).max(5) }),
  })
  .refine((p) => p.serial.supportedBaudRates.includes(p.serial.baudRate), {
    path: ['serial', 'baudRate'],
    message: 'baudRate must be one of supportedBaudRates',
  })
  .refine((p) => p.serial.supportedFlowControls.includes(p.serial.flowControl), {
    path: ['serial', 'flowControl'],
    message: 'flowControl must be one of supportedFlowControls',
  })

export type CutRecipe = z.output<typeof recipeSchema>
export type CutRecipeInput = z.input<typeof recipeSchema>
export type ArtworkTransform = z.output<typeof transformSchema>
export type GridSettings = z.output<typeof gridSchema>
export type WeedingSettings = z.output<typeof weedingSchema>
export type MachineProfile = z.output<typeof machineProfileSchema>

export class ValidationError extends Error {
  override readonly name = 'ValidationError'
  readonly issues: readonly string[]

  constructor(subject: string, issues: readonly string[]) {
    super(`Invalid ${subject}: ${issues.join('; ')}`)
    this.issues = issues
  }
}

function parseWith<S extends z.ZodType>(schema: S, subject: string, value: unknown): z.output<S> {
  const result = schema.safeParse(value)
  if (result.success) return result.data
  throw new ValidationError(
    subject,
    result.error.issues.map((issue) => {
      const path = issue.path.map(String).join('.')
      return path ? `${path}: ${issue.message}` : issue.message
    }),
  )
}

/** Validates a recipe and fills in defaults. Throws ValidationError. */
export function parseRecipe(value: unknown = {}): CutRecipe {
  return parseWith(recipeSchema, 'cut recipe', value)
}

/** Validates a machine profile. Throws ValidationError. */
export function parseMachineProfile(value: unknown): MachineProfile {
  return parseWith(machineProfileSchema, 'machine profile', value)
}
