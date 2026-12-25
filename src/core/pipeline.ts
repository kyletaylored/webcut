/** Runs a recipe end to end: layout, ordering, blade compensation, HPGL. */
import { compileHpgl, type HpglOutput } from '../drivers/hpgl'
import { compensatePolylines } from './bladeOffset'
import { runDiagnostics, type DiagnosticsReport } from './diagnostics'
import type { Polyline } from './geometry'
import { layoutJob, type Layout } from './layout'
import { endPoint, mergeCollinear, orderPolylines } from './pathOptimize'
import type { CutRecipe, MachineProfile } from './recipe'

export interface CutJob {
  readonly layout: Layout
  /** Laid-out paths in cut order, before blade compensation. */
  readonly design: readonly Polyline[]
  /** Holder moves in cut order. */
  readonly toolpath: readonly Polyline[]
  readonly report: DiagnosticsReport
  /** Null when the paths have coordinates that cannot be compiled. */
  readonly output: HpglOutput | null
}

export function buildCutJob(
  artwork: readonly Polyline[],
  recipe: CutRecipe,
  profile: MachineProfile,
  options: { readonly rollWidthMm?: number } = {},
): CutJob {
  const layout = layoutJob(artwork, recipe)
  const { optimize, blade } = recipe

  let design: readonly Polyline[] = layout.polylines
  if (optimize.mergeCollinear) {
    design = design.map((line) => mergeCollinear(line, optimize.mergeToleranceMm))
  }
  if (optimize.reorder) {
    // Weeding cuts stay last so the material is held firmly while artwork is cut.
    const art = orderPolylines(design.filter((line) => line.role === 'artwork'))
    const lastCut = art[art.length - 1]
    const weed = orderPolylines(
      design.filter((line) => line.role === 'weed'),
      lastCut ? { start: endPoint(lastCut) } : {},
    )
    design = [...art, ...weed]
  }

  const toolpath = blade.compensate
    ? compensatePolylines(design, {
        offsetMm: blade.offsetMm ?? profile.blade.offsetMm,
        overcutMm: blade.overcutMm,
      })
    : design

  const report = runDiagnostics({ design, toolpath, profile, ...options })
  const output = report.estimatedBytes === null ? null : compileHpgl(toolpath, profile)
  return { layout, design, toolpath, report, output }
}
