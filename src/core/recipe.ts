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

/** Auto-layout of copies. While it is on, it replaces the grid and weeding lines. */
export const nestSchema = z.strictObject({
  enabled: z.boolean().default(false),
  copies: z.int().min(1).max(500).default(1),
  spacingMm: nonNegativeMm.max(500).default(3),
  /** Pack by true outline, or by bounding box. */
  method: z.enum(['contour', 'box']).default('contour'),
  /** Let pieces turn in steps of 90 degrees. */
  rotate: z.boolean().default(true),
  /** Pack separate shapes one by one instead of keeping each copy together. */
  separateParts: z.boolean().default(false),
  /** Length of a loaded sheet, from the origin. Null means a continuous roll. */
  sheetLengthMm: z.number().positive().max(100_000).nullable().default(null),
})

/** `p3` is the fourth path of the source artwork. `e2` is everything edit e2 made. */
const objectId = z.string().regex(/^[pe]\d{1,6}$/, 'Use a path such as p0 or an edit such as e1')
const editId = z.string().regex(/^e\d{1,6}$/, 'Use an edit name such as e1')
const objectIds = z.array(objectId).max(10_000)

/** One step applied on top of the source artwork, which itself never changes. */
export const editSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('boolean'),
    id: editId,
    op: z.enum(['union', 'subtract', 'intersect']),
    /** The first path is the base. The result replaces all of them. */
    paths: objectIds.min(2),
  }),
  z.strictObject({
    type: z.literal('outline'),
    id: editId,
    /** Empty means everything on the mat at this step. */
    paths: objectIds.default([]),
    /** Distance on the finished cut, whatever the artwork's scale. */
    offsetMm: nonNegativeMm.max(100).default(2),
    /** Keep the outlined paths as cuts of their own. */
    keep: z.boolean().default(true),
  }),
  z.strictObject({
    type: z.literal('shape'),
    id: editId,
    shape: z.enum(['ellipse', 'rect']),
    /** Centre, measured from the middle of the source artwork as it reads upright. */
    rightMm: mm.default(0),
    upMm: mm.default(0),
    widthMm: z.number().positive().max(10_000),
    heightMm: z.number().positive().max(10_000),
    cornerMm: nonNegativeMm.max(5000).default(0),
    /** Turn about its own centre, clockwise as the artwork reads upright. */
    rotateDeg: z.number().min(-360).max(360).default(0),
  }),
])

/** The built-in layer that holds weeding boxes and lines. */
export const WEED_LAYER = 'weeding'

const slug = z.string().max(40).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase words joined by hyphens')

export const layerSchema = z.strictObject({
  id: slug.refine((id) => id !== WEED_LAYER, `"${WEED_LAYER}" is built in`),
  name: z.string().min(1).max(60),
  /** Paths on this layer. The first layer also takes every path not listed anywhere. */
  paths: objectIds.default([]),
})

export const passSchema = z.strictObject({
  id: slug,
  name: z.string().min(1).max(60),
  enabled: z.boolean().default(true),
  /** Layers to cut, by id. */
  layers: z.array(slug).max(20),
  /** Flip this pass about the middle of the job, so it lines up on turned material. */
  mirror: z.boolean().default(false),
  /** Null uses the recipe's blade offset. */
  bladeOffsetMm: z.number().min(0).max(5).nullable().default(null),
  /** Reminder for the operator, such as force and speed. Never sent to the cutter. */
  note: z.string().max(500).default(''),
})

const recipeShape = z.strictObject({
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
  /** Applied in order to the source artwork, before layout. */
  edits: z.array(editSchema).max(200).default([]),
  grid: gridSchema.prefault({}),
  nest: nestSchema.prefault({}),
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
      /** Point the blade with a short cut beside the job, then turn it into every path's start. */
      alignStart: z.boolean().default(true),
    })
    .prefault({}),
  optimize: z
    .strictObject({
      reorder: z.boolean().default(true),
      mergeCollinear: z.boolean().default(true),
      mergeToleranceMm: z.number().min(0).max(1).default(0.005),
    })
    .prefault({}),
  layers: z
    .array(layerSchema)
    .min(1)
    .max(16)
    .default([{ id: 'artwork', name: 'Artwork', paths: [] }]),
  /** Cut in order. Empty means one pass with every layer. */
  passes: z.array(passSchema).max(16).default([]),
})

export const recipeSchema = recipeShape.superRefine((recipe, context) => {
  const unique = (key: 'edits' | 'layers' | 'passes') => {
    const seen = new Set<string>()
    recipe[key].forEach(({ id }, i) => {
      if (seen.has(id)) {
        context.addIssue({ code: 'custom', path: [key, i, 'id'], message: `"${id}" is used twice` })
      }
      seen.add(id)
    })
  }
  unique('edits')
  unique('layers')
  unique('passes')

  const layers = new Set([WEED_LAYER, ...recipe.layers.map((layer) => layer.id)])
  recipe.passes.forEach((pass, i) => {
    pass.layers.forEach((id, k) => {
      if (layers.has(id)) return
      context.addIssue({
        code: 'custom',
        path: ['passes', i, 'layers', k],
        message: `There is no layer "${id}"`,
      })
    })
  })
})

/** Where the machine's zero point is, as seen by someone standing at its front. */
export const CORNERS = ['front-right', 'front-left', 'back-right', 'back-left'] as const
export type OriginCorner = (typeof CORNERS)[number]

const flowControl = z.enum(['none', 'hardware'])

/** Commanded size over measured size. Anything further out is a wrong units setting. */
const sizeCorrection = z.number().min(0.8).max(1.25).default(1)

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
     * How layout space maps to machine axes. Layout x runs across the roll and y
     * along the feed, both away from the origin. swapXY puts the feed on machine X
     * and the carriage on machine Y. Inversions apply after the swap.
     */
    axes: z.strictObject({
      swapXY: z.boolean(),
      invertX: z.boolean(),
      invertY: z.boolean(),
    }),
    origin: z.strictObject({
      corner: z.enum(CORNERS),
      /** What the operator lines up with the start point. */
      alignment: z.enum(['laser', 'led', 'blade']),
      /** Added to every position, to make up for the gap between pointer and blade. */
      offsetMm: z.strictObject({ x: mm, y: mm }),
    }),
    hpgl: z.strictObject({
      unitsPerMm: z.number().positive().max(1000),
      maxPointsPerCommand: z.int().min(1).max(1000),
      /** Multiply distances across the roll and along the feed, to correct a measured cut. */
      scaleAcross: sizeCorrection,
      scaleFeed: sizeCorrection,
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
export type NestSettings = z.output<typeof nestSchema>
export type ArtworkEdit = z.output<typeof editSchema>
export type CutLayer = z.output<typeof layerSchema>
export type PassSettings = z.output<typeof passSchema>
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

/** Copies the recipe asks for, from the grid or from auto-nesting. */
export function copyCount(recipe: Pick<CutRecipe, 'grid' | 'nest'>): number {
  return recipe.nest.enabled ? recipe.nest.copies : recipe.grid.columns * recipe.grid.rows
}

/** Validates a recipe and fills in defaults. Throws ValidationError. */
export function parseRecipe(value: unknown = {}): CutRecipe {
  return parseWith(recipeSchema, 'cut recipe', value)
}

/** Validates a machine profile. Throws ValidationError. */
export function parseMachineProfile(value: unknown): MachineProfile {
  return parseWith(machineProfileSchema, 'machine profile', value)
}
