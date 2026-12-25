import { describe, expect, it } from 'vitest'
import { computeBounds } from '../core/geometry'
import { checkProfiles, checkProgram } from '../core/batchCheck'
import { generateOffsetSweep, sweepOffsets } from '../core/bladeOffset'
import { buildCutJob } from '../core/pipeline'
import { createProject, loadProjectArtwork, parseProject } from '../core/project'
import { CORNERS, parseMachineProfile, parseRecipe, ValidationError } from '../core/recipe'
import { axesMirrorOutput } from '../drivers/hpgl'
import {
  builtInProfiles,
  copyProfile,
  correctPointerOffset,
  defaultProfile,
  findProfile,
  isBuiltIn,
  listProfiles,
  parseProfileText,
  profileJsonSchema,
  serializeProfile,
} from '../drivers/profiles'
import savedSchema from '../../profiles/schema/cutter-profile.schema.json?raw'
import shapes from './fixtures/shapes.svg?raw'
import twoPass from './fixtures/two-pass.webcut.json?raw'
import { square } from './helpers'

const files = import.meta.glob<unknown>('../../profiles/*.json', { eager: true, import: 'default' })
const samples = {
  shapes: createProject({ kind: 'svg', fileName: 'shapes.svg', svg: shapes }),
  'two-pass': parseProject(twoPass),
}

describe('profiles folder', () => {
  const results = checkProfiles(
    Object.entries(files).map(([path, value]) => ({ fileName: path.split('/').at(-1)!, value })),
    samples,
  )

  it.each(results)('$fileName cuts $sample', ({ problems, pathCount }) => {
    expect(problems).toEqual([])
    expect(pathCount).toBeGreaterThan(0)
  })

  it('offers every file in the studio, named after its id', () => {
    const names = Object.keys(files).map((path) => path.split('/').at(-1))
    expect(names.toSorted()).toEqual(builtInProfiles.map(({ id }) => `${id}.json`).toSorted())
  })

  it('has an up-to-date JSON Schema (npm run check:profiles -- --write-schema)', () => {
    expect(savedSchema.replaceAll('\r\n', '\n')).toBe(profileJsonSchema())
    expect(savedSchema).toContain('"additionalProperties": false')
  })
})

describe('checkProfiles', () => {
  const check = (value: unknown) => checkProfiles([{ fileName: 'x.json', value }], samples)

  it('reports a profile that breaks the format, without compiling it', () => {
    const [result, ...rest] = check({ ...defaultProfile, colour: 'red' })
    expect(rest).toEqual([])
    expect(result!.problems[0]).toContain('colour')
  })

  it('reports a machine that is too small or cuts a mirror image', () => {
    const small = { ...defaultProfile, media: { cuttingWidthMm: 30, maxFeedMm: null } }
    expect(check(small)[0]!.problems.join()).toContain('passes the left edge')
    const mirrored = { ...defaultProfile, axes: { swapXY: false, invertX: false, invertY: false } }
    expect(check(mirrored)[0]!.problems.join()).toContain('mirror image')
  })

  it('reports two files with one id', () => {
    const file = { fileName: 'a.json', value: defaultProfile }
    expect(checkProfiles([file, { ...file, fileName: 'b.json' }], samples).at(-1)!.problems).toEqual([
      'uses the same id as a.json',
    ])
  })

  it.each([
    ['PU1,1;PD2,2;PU0,0;SP0;', 'does not start'],
    ['IN;PA;SP1;PU1,1;PD2,2;', 'does not end'],
    ['IN;PA;SP1;VS10;PU0,0;SP0;', 'unexpected command: VS10'],
    ['IN;PA;SP1;PU1,1;PD2,99999;PU0,0;SP0;', 'outside'],
  ])('spots a bad program: %s', (hpgl, problem) => {
    expect(checkProgram(hpgl, defaultProfile).join()).toContain(problem)
  })
})

describe('profile library', () => {
  const mine = { ...defaultProfile, name: 'Shop cutter', blade: { offsetMm: 0.32 } }

  it('lets an own profile replace a built-in one', () => {
    expect(findProfile(mine.id, [mine])).toBe(mine)
    const all = listProfiles([mine, { ...mine, id: 'other' }])
    expect(all).toHaveLength(builtInProfiles.length + 1)
    expect(all[0]).toBe(mine)
  })

  it('copies under a free id', () => {
    const first = copyProfile(mine, 'My Cutter (wide)!')
    expect(first).toMatchObject({ id: 'my-cutter-wide', name: 'My Cutter (wide)!' })
    expect(copyProfile(mine, 'My Cutter (wide)!', [first]).id).toBe('my-cutter-wide-2')
    expect(copyProfile(mine, '★').id).toBe('profile')
    expect(isBuiltIn(first.id)).toBe(false)
    expect(() => parseMachineProfile(copyProfile(mine, 'x'.repeat(200)))).not.toThrow()
  })

  it('survives export and import, and refuses anything else', () => {
    expect(parseProfileText(serializeProfile(mine))).toEqual(mine)
    expect(() => parseProfileText('{')).toThrow('not valid JSON')
    expect(() => parseProfileText('{}')).toThrow(ValidationError)
  })
})

describe('origin corners', () => {
  it.each(CORNERS)('has an axis setup that reads correctly from %s', (corner) => {
    const setups = [false, true].map((swapXY) => ({ swapXY, invertX: false, invertY: false }))
    expect(setups.filter((axes) => !axesMirrorOutput(axes, corner))).toHaveLength(1)
  })

  it('names the sides as seen from the front', () => {
    const flatbed = findProfile('hpgl-flatbed-pen')!
    const { report } = buildCutJob([square(500)], parseRecipe(), flatbed)
    expect(report.diagnostics[0]!.message).toMatch(/passes the right edge by .* and the back edge by/)
  })
})

describe('correctPointerOffset', () => {
  it('makes the next cut land where it was meant to', () => {
    const start = { ...defaultProfile, origin: { ...defaultProfile.origin, offsetMm: { x: 1, y: 0 } } }
    // The cut landed 2 mm too far across and 0.5 mm short along the feed.
    const fixed = correctPointerOffset(start, { x: 10, y: 10 }, { x: 12, y: 9.5 })
    expect(fixed.origin.offsetMm).toEqual({ x: -1, y: 0.5 })
    const move = (profile: typeof start) =>
      buildCutJob([square(20)], parseRecipe({ blade: { compensate: false }, placement: { xMm: 10, yMm: 10 } }), profile)
        .output!.hpgl.match(/PU(\d+),(\d+)/)!.slice(1).map((n) => Number(n) / 40)
    const [feedBefore, acrossBefore] = move(start)
    const [feedAfter, acrossAfter] = move(fixed)
    expect(acrossAfter! - acrossBefore!).toBeCloseTo(-2)
    expect(feedAfter! - feedBefore!).toBeCloseTo(0.5)
  })

  it.each([1.5, -1.5])('works along an inverted feed, and stays on the machine: %s', (shortBy) => {
    const flipped = { ...defaultProfile, axes: { swapXY: true, invertX: true, invertY: true } }
    const recipe = parseRecipe({ blade: { compensate: false }, placement: { xMm: 10, yMm: 10 } })
    const nearest = (profile: typeof flipped) => {
      const { output, report } = buildCutJob([square(20)], recipe, profile)
      expect(report.hasErrors).toBe(false)
      const pairs = output!.hpgl.match(/-?\d+,-?\d+/g)!.filter((pair) => pair !== '0,0')
      return Math.min(...pairs.map((pair) => Number(pair.split(',')[0]) / 40))
    }
    expect(nearest(flipped)).toBeCloseTo(10)
    const fixed = correctPointerOffset(flipped, { x: 10, y: 10 }, { x: 10, y: 10 - shortBy })
    expect(nearest(fixed)).toBeCloseTo(10 + shortBy)
  })
})

describe('blade-offset sweep', () => {
  const sweep = { fromMm: 0.15, toMm: 0.35, steps: 5, sizeMm: 15 }

  it('spreads offsets evenly and exactly', () => {
    expect(sweepOffsets(sweep)).toEqual([0.15, 0.2, 0.25, 0.3, 0.35])
  })

  it('marks each tile with its number and keeps tiles apart', () => {
    const tiles = generateOffsetSweep({ ...sweep, steps: 12 })
    expect(tiles.map((tile) => tile.marks)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    tiles.forEach((tile, i) => {
      expect(tile.polylines).toHaveLength(3 + i + 1)
      const a = computeBounds(tile.polylines)!
      for (const other of tiles.slice(0, i)) {
        const b = computeBounds(other.polylines)!
        const apart = a.minX - b.maxX > 1 || b.minX - a.maxX > 1 || a.minY - b.maxY > 1 || b.minY - a.maxY > 1
        expect(apart).toBe(true)
      }
    })
  })

  it('cuts each tile with its own offset, whatever the recipe says', () => {
    const project = createProject({ kind: 'offset-sweep', ...sweep })
    const hpgl = (input: object) =>
      buildCutJob(loadProjectArtwork(project).polylines, parseRecipe(input), defaultProfile).output!.hpgl
    expect(hpgl({ blade: { offsetMm: 0.5 } })).toBe(hpgl({}))
    expect(hpgl({ blade: { compensate: false } })).toBe(hpgl({}))
    const wider = createProject({ kind: 'offset-sweep', ...sweep, toMm: 0.45 })
    expect(buildCutJob(loadProjectArtwork(wider).polylines, parseRecipe(), defaultProfile).output!.hpgl).not.toBe(hpgl({}))
  })

  it('needs a range', () => {
    const source = { kind: 'offset-sweep', ...sweep, toMm: 0.1 }
    expect(() => parseProject(JSON.stringify({ ...createProject(source as never) }))).toThrow('larger')
  })
})
