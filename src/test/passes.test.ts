import { describe, expect, it } from 'vitest'
import { computeBounds } from '../core/geometry'
import { buildCutJob } from '../core/pipeline'
import { buildProjectJob, loadProjectArtwork, parseProject } from '../core/project'
import { parseRecipe, type CutRecipeInput, type MachineProfile } from '../core/recipe'
import { compileMarkedPasses } from '../drivers/hpgl'
import { defaultProfile } from '../drivers/profiles'
import twoPass from './fixtures/two-pass.webcut.json?raw'
import { closed, square } from './helpers'

const pretty = (hpgl: string) => hpgl.replaceAll(';', ';\n')
const layers = [
  { id: 'artwork', name: 'Decals' },
  { id: 'border', name: 'Border' },
]
const art = [square(10, 5, 5), { ...square(20), layer: 'border' }]
const job = (input: CutRecipeInput, profile: MachineProfile = defaultProfile) =>
  buildCutJob(art, parseRecipe({ layers, ...input }), profile)
const body = (hpgl: string) => hpgl.replace(/^IN;PA;SP1;/, '').replace(/PU0,0;SP0;$/, '')

describe('cut passes', () => {
  const kiss = { id: 'kiss', name: 'Kiss cut', layers: ['artwork'] }
  const die = { id: 'die', name: 'Die cut', layers: ['border'] }

  it('cuts everything in one pass by default', () => {
    const { passes, output } = job({})
    expect(passes).toHaveLength(1)
    expect(passes[0]!.output).toBe(output)
  })

  it('cuts layers in pass order, each as a program of its own', () => {
    const { passes, output } = job({ passes: [kiss, die] })
    expect(passes.map((pass) => pass.output!.pathCount)).toEqual([1, 1])
    for (const pass of passes) expect(pass.output!.hpgl).toMatch(/^IN;PA;SP1;PU.*PU0,0;SP0;$/)
    expect(body(output!.hpgl)).toBe(passes.map((pass) => body(pass.output!.hpgl)).join(''))
  })

  it('lines passes up when the feed axis is inverted', () => {
    const profile = { ...defaultProfile, axes: { swapXY: true, invertX: true, invertY: true } }
    const { passes, output } = job({ passes: [kiss, die] }, profile)
    expect(body(output!.hpgl)).toBe(passes.map((pass) => body(pass.output!.hpgl)).join(''))
  })

  it('skips passes that are off', () => {
    const { passes, report } = job({ passes: [kiss, { ...die, enabled: false }] })
    expect(passes.map((pass) => pass.settings.id)).toEqual(['kiss'])
    expect(report.diagnostics.map((d) => d.code)).toEqual(['uncut-layer'])
    expect(report.diagnostics[0]!.message).toContain('"Border"')
  })

  it('uses the blade offset of the pass', () => {
    const plain = job({ passes: [kiss, die] })
    const deep = job({ passes: [kiss, { ...die, bladeOffsetMm: 0.4 }] })
    expect(deep.passes[0]!.output!.hpgl).toBe(plain.passes[0]!.output!.hpgl)
    expect(deep.passes[1]!.output!.hpgl).not.toBe(plain.passes[1]!.output!.hpgl)
  })

  it('mirrors a pass about the middle of the whole job', () => {
    const wedge = [square(40), { ...closed([2, 2], [12, 2], [2, 12]), layer: 'border' }]
    const recipe = parseRecipe({
      layers,
      blade: { compensate: false },
      passes: [kiss, { ...die, mirror: true }],
    })
    const { passes, report } = buildCutJob(wedge, recipe, defaultProfile)
    // The job spans 1 to 41, so a shape at 3..13 lands at 29..39.
    expect(computeBounds(passes[1]!.toolpath)).toMatchObject({ minX: 29, maxX: 39, minY: 3, maxY: 13 })
    expect(report.diagnostics.map((d) => d.code)).toEqual(['mixed-mirror'])
  })

  it('warns about a pass without paths', () => {
    const { report } = job({ passes: [kiss, die, { id: 'weed', name: 'Weed', layers: ['weeding'] }] })
    expect(report.diagnostics).toMatchObject([{ code: 'empty-pass', severity: 'warning' }])
  })
})

describe('pass markers', () => {
  const groups = [
    { name: 'Kiss; "cut" é', polylines: [square(1)] },
    { name: 'Die cut', polylines: [square(2)] },
  ]

  it('adds a safe comment before each pass and changes nothing else', () => {
    const { hpgl, pathCount } = compileMarkedPasses(groups, defaultProfile)
    expect(hpgl.match(/CO"[^"]*"/g)).toEqual([
      'CO"Pass 1 of 2: Kiss? ?cut? ?"',
      'CO"Pass 2 of 2: Die cut"',
    ])
    expect(pathCount).toBe(2)
    expect(compileMarkedPasses(groups, defaultProfile).hpgl).toBe(hpgl)
  })
})

describe('golden two-pass project', () => {
  const project = parseProject(twoPass)
  const { passes, output, report } = buildProjectJob(loadProjectArtwork(project), project, defaultProfile)

  it('has no errors', () => expect(report.hasErrors).toBe(false))

  it.each([0, 1])('pass %i', async (i) => {
    const { settings, output: pass } = passes[i]!
    await expect(pretty(pass!.hpgl)).toMatchFileSnapshot(`./golden/two-pass-${settings.id}.hpgl`)
  })

  it('never puts notes or comments in what is sent', () => {
    expect(output!.hpgl).toMatch(/^[A-Z0-9,;-]+$/)
  })
})
