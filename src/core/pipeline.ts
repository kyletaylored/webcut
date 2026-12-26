/** Runs a recipe end to end: layout, passes, ordering, blade compensation, HPGL. */
import { compileHpgl, jobFeedLength, type HpglOutput } from '../drivers/hpgl'
import { alignmentCut, compensatePolyline, endHeading } from './bladeOffset'
import { runDiagnostics, type Diagnostic, type DiagnosticsReport } from './diagnostics'
import { transformPolylines, type Bounds, type Polyline } from './geometry'
import { layoutJob, type Layout, type LayoutArea } from './layout'
import { endPoint, mergeCollinear, orderPolylines } from './pathOptimize'
import { WEED_LAYER, type CutRecipe, type MachineProfile, type PassSettings } from './recipe'

/** One trip over the material. The operator can change force or speed between passes. */
export interface CutPass {
  readonly settings: PassSettings
  readonly toolpath: readonly Polyline[]
  /** A complete program for this pass alone. Every pass shares one origin. */
  readonly output: HpglOutput | null
}

export interface CutJob {
  readonly layout: Layout
  /** Enabled passes in cut order. */
  readonly passes: readonly CutPass[]
  /** Paths in cut order, before blade compensation. A pass may begin with an alignment cut. */
  readonly design: readonly Polyline[]
  /** Holder moves in cut order. */
  readonly toolpath: readonly Polyline[]
  readonly report: DiagnosticsReport
  /** Every pass, one after another. Null when coordinates cannot be compiled. */
  readonly output: HpglOutput | null
}

/** The pass a recipe without any gets. */
function singlePass(recipe: CutRecipe): PassSettings {
  return {
    id: 'all',
    name: 'Everything',
    enabled: true,
    layers: [...recipe.layers.map((layer) => layer.id), WEED_LAYER],
    mirror: false,
    bladeOffsetMm: null,
    note: '',
  }
}

/** Paths keep their order. Reflecting about the job's middle keeps them in its bounds. */
function mirrorAbout(lines: readonly Polyline[], bounds: Bounds): Polyline[] {
  return transformPolylines(lines, [-1, 0, 0, 1, bounds.minX + bounds.maxX, 0])
}

function orderPass(lines: readonly Polyline[], { optimize }: CutRecipe): readonly Polyline[] {
  let design = lines
  if (optimize.mergeCollinear) {
    design = design.map((line) => mergeCollinear(line, optimize.mergeToleranceMm))
  }
  if (!optimize.reorder) return design
  // Weeding cuts stay last so the material is held firmly while artwork is cut.
  const art = orderPolylines(design.filter((line) => line.role === 'artwork'))
  const lastCut = art[art.length - 1]
  const weed = orderPolylines(
    design.filter((line) => line.role === 'weed'),
    lastCut ? { start: endPoint(lastCut) } : {},
  )
  return [...art, ...weed]
}

/** The room left for nesting once placement, pointer offset and blade swing are allowed for. */
function nestArea(
  recipe: CutRecipe,
  profile: MachineProfile,
  rollWidthMm: number,
  swingMm: number,
): LayoutArea {
  const { placement, nest } = recipe
  const { offsetMm } = profile.origin
  const { cuttingWidthMm, maxFeedMm } = profile.media
  const length = Math.min(nest.sheetLengthMm ?? Infinity, maxFeedMm ?? Infinity)
  return {
    widthMm: Math.min(cuttingWidthMm, rollWidthMm) - offsetMm.x - placement.xMm - swingMm,
    lengthMm: length === Infinity ? null : length - offsetMm.y - placement.yMm - swingMm,
  }
}

/** Expects artwork from `prepareArtwork` when the recipe has edits or extra layers. */
export function buildCutJob(
  artwork: readonly Polyline[],
  recipe: CutRecipe,
  profile: MachineProfile,
  options: { readonly rollWidthMm?: number } = {},
): CutJob {
  const { blade } = recipe
  const enabled = recipe.passes.filter((pass) => pass.enabled)
  const settings = recipe.passes.length === 0 ? [singlePass(recipe)] : enabled
  const baseOffset = blade.offsetMm ?? profile.blade.offsetMm
  const swing = blade.compensate
    ? Math.max(baseOffset, ...settings.map((pass) => pass.bladeOffsetMm ?? 0))
    : 0

  const layout = layoutJob(artwork, recipe, {
    corner: profile.origin.corner,
    area: nestArea(recipe, profile, options.rollWidthMm ?? Infinity, swing),
  })
  const layerOf = (line: Polyline) =>
    line.role === 'weed' ? WEED_LAYER : (line.layer ?? recipe.layers[0]!.id)

  const notes: Diagnostic[] = []
  if (layout.unplaced > 0) {
    const pieces = layout.unplaced === 1 ? 'piece does' : 'pieces do'
    notes.push({
      code: 'nest-overflow',
      severity: 'error',
      message: `${layout.unplaced} nested ${pieces} not fit. Use fewer copies, less spacing or a larger sheet.`,
    })
  }
  if (recipe.passes.length > 0) {
    const cut = new Set(settings.flatMap((pass) => pass.layers))
    const names = new Map([[WEED_LAYER, 'Weeding'], ...recipe.layers.map((l) => [l.id, l.name] as const)])
    for (const id of new Set(layout.polylines.map(layerOf))) {
      if (cut.has(id)) continue
      notes.push({
        code: 'uncut-layer',
        severity: 'warning',
        message: `Layer "${names.get(id) ?? id}" is not in any pass, so it will not be cut.`,
      })
    }
    if (new Set(settings.map((pass) => pass.mirror)).size > 1) {
      notes.push({
        code: 'mixed-mirror',
        severity: 'warning',
        message: 'Some passes are mirrored and some are not. Send them one at a time and turn the material in between.',
      })
    }
  }

  /** The blade offset of a pass that had no room for its alignment cut. */
  let unaligned = 0
  const steps = settings.map((pass) => {
    const chosen = new Set(pass.layers)
    const lines = layout.polylines.filter((line) => chosen.has(layerOf(line)))
    if (lines.length === 0 && recipe.passes.length > 0) {
      notes.push({
        code: 'empty-pass',
        severity: 'warning',
        message: `Pass "${pass.name}" has nothing to cut.`,
      })
    }
    const placed = pass.mirror && layout.bounds ? mirrorAbout(lines, layout.bounds) : lines
    const ordered = orderPass(placed, recipe)
    const settings = { offsetMm: pass.bladeOffsetMm ?? baseOffset, overcutMm: blade.overcutMm }
    // Calibration tiles always use their own offset, or there would be nothing to compare.
    const offsetOf = (line: Polyline) =>
      line.bladeOffsetMm ?? (blade.compensate ? settings.offsetMm : 0)
    const largest = ordered.reduce((most, line) => Math.max(most, offsetOf(line)), 0)
    const align =
      blade.alignStart && largest > 0 && layout.bounds
        ? alignmentCut(layout.bounds, largest, {
            x: Math.max(0, -profile.origin.offsetMm.x),
            y: Math.max(0, -profile.origin.offsetMm.y),
          })
        : null
    if (blade.alignStart && largest > 0 && !align) unaligned = largest
    let heading = align && endHeading(align)
    const cuts = ordered.map((line) => {
      if (!blade.compensate && line.bladeOffsetMm === undefined) return line
      const cut = compensatePolyline(line, settings, heading)
      if (blade.alignStart) heading = endHeading(cut) ?? heading
      return cut
    })
    return {
      settings: pass,
      design: align ? [align, ...ordered] : ordered,
      toolpath: align ? [align, ...cuts] : cuts,
    }
  })
  if (unaligned > 0) {
    notes.push({
      code: 'no-blade-alignment',
      severity: 'warning',
      message: `There is no room beside the job to point the blade first, so the first corner may not be clean. Move the job at least ${(unaligned + 0.5).toFixed(1)} mm from the origin.`,
    })
  }

  const design = steps.flatMap((step) => step.design)
  const toolpath = steps.flatMap((step) => step.toolpath)
  const report = runDiagnostics({ design, toolpath, profile, notes, ...options })
  const output = report.estimatedBytes === null ? null : compileHpgl(toolpath, profile)
  const feedLengthMm = output ? jobFeedLength(toolpath) : 0
  const passes = steps.map((step): CutPass => ({
    settings: step.settings,
    toolpath: step.toolpath,
    output:
      output === null || steps.length === 1
        ? output
        : compileHpgl(step.toolpath, profile, { feedLengthMm }),
  }))
  return { layout, passes, design, toolpath, report, output }
}
