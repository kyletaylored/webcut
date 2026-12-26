/**
 * Golden HPGL snapshots. A change here means the machine will move differently:
 * check the diff before updating with `npx vitest run -u`.
 */
import { describe, expect, it } from 'vitest'
import { generateOffsetCalibration } from '../core/bladeOffset'
import { buildCutJob } from '../core/pipeline'
import { parseRecipe, type CutRecipeInput } from '../core/recipe'
import { importSvg } from '../core/svgImport'
import { compileHpgl } from '../drivers/hpgl'
import { defaultProfile } from '../drivers/profiles'
import shapes from './fixtures/shapes.svg?raw'
import { square } from './helpers'

/** One command per line, for readable diffs. */
const pretty = (hpgl: string) => hpgl.replaceAll(';', ';\n')

const cases: [string, CutRecipeInput][] = [
  [
    'shapes-plain',
    {
      blade: { compensate: false },
      optimize: { reorder: false, mergeCollinear: false },
    },
  ],
  ['shapes-default', {}],
  [
    'shapes-mirrored-grid-weeded',
    {
      transform: { mirrorX: true },
      grid: { columns: 2, rows: 2 },
      weeding: { box: { enabled: true }, lines: { betweenRows: true, betweenColumns: true } },
    },
  ],
]

describe('golden HPGL', () => {
  it.each(cases)('%s', async (name, input) => {
    const job = buildCutJob(importSvg(shapes).polylines, parseRecipe(input), defaultProfile)
    expect(job.report.hasErrors).toBe(false)
    expect(job.report.estimatedBytes).toBe(job.output!.byteLength)
    await expect(pretty(job.output!.hpgl)).toMatchFileSnapshot(`./golden/${name}.hpgl`)
  })

  it('offset-calibration', async () => {
    const toolpath = generateOffsetCalibration().flatMap((tile) => tile.toolpath)
    await expect(pretty(compileHpgl(toolpath, defaultProfile).hpgl)).toMatchFileSnapshot(
      './golden/offset-calibration.hpgl',
    )
  })
})

describe('buildCutJob', () => {
  it('cuts all artwork before any weeding', () => {
    const recipe = parseRecipe({
      grid: { columns: 3 },
      weeding: { box: { enabled: true, scope: 'copy' } },
    })
    const { design } = buildCutJob([square(10)], recipe, defaultProfile)
    expect(design.map((line) => line.role)).toEqual([
      'align', 'artwork', 'artwork', 'artwork', 'weed', 'weed', 'weed',
    ])
  })

  it('stays in bounds at the default placement but not flush with the origin', () => {
    const job = (input: CutRecipeInput) =>
      buildCutJob([square(10)], parseRecipe(input), defaultProfile).report.hasErrors
    expect(job({})).toBe(false)
    expect(job({ placement: { xMm: 0, yMm: 0 } })).toBe(true)
  })

  it('lets the recipe override the profile blade offset', () => {
    const run = (offsetMm: number | null) =>
      buildCutJob([square(10)], parseRecipe({ blade: { offsetMm } }), defaultProfile).output!.hpgl
    expect(run(null)).toBe(run(0.25))
    expect(run(null)).not.toBe(run(0.4))
  })

  it('reports an empty job instead of failing', () => {
    const { report } = buildCutJob([], parseRecipe(), defaultProfile)
    expect(report.diagnostics.map((d) => d.code)).toEqual(['empty-job'])
  })
})
