/** The studio's editing actions, shortcuts and machine profiles. */
import { beforeEach, describe, expect, it } from 'vitest'
import { alignmentCommand, sweepCommand } from '../app/sample'
import { shortcutFor } from '../app/shortcuts'
import {
  addShape,
  changeEdit,
  chooseProfile,
  combineSelection,
  dispatch,
  editImage,
  importSvgText,
  loadProfiles,
  openProjectText,
  outlineSelection,
  pickPath,
  redoEdit,
  removeEdit,
  removeProfile,
  saveProfile,
  selectArtwork,
  selectJob,
  selectProfile,
  selectSelection,
  storeProfiles,
  studio,
  toggleNest,
  undoEdit,
} from '../app/store'
import { addLayer } from '../core/authoring'
import { createHistory } from '../core/commands'
import { computeBounds } from '../core/geometry'
import { layoutJob } from '../core/layout'
import { serializeProject } from '../core/project'
import { encodeCoverage } from '../core/rasterContour'
import { CORNERS as ORIGIN_CORNERS } from '../core/recipe'
import { builtInProfiles, copyProfile, defaultProfile } from '../drivers/profiles'
import { pathAt } from '../ui/hitTest'
import { fitJob, fitMat, toMat, toScreen } from '../ui/viewMath'
import { open, square } from './helpers'

const present = () => studio.get().history.present
const selection = () => selectSelection(studio.get())
const bounds = () => computeBounds(selectArtwork(present()).polylines)!
const TWO_SQUARES =
  '<svg xmlns="http://www.w3.org/2000/svg" width="30mm" height="20mm" viewBox="0 0 30 20"><rect width="20" height="20"/><rect x="10" width="20" height="20"/></svg>'

beforeEach(() => {
  studio.set({ profiles: [], selection: [], notices: [] })
  dispatch({ type: 'set-profile', profileId: defaultProfile.id })
  importSvgText('two.svg', TWO_SQUARES)
  studio.set({ history: createHistory(present()) })
})

describe('editing artwork', () => {
  it('selects one path, or several with toggle', () => {
    pickPath('p0', false)
    pickPath('p1', true)
    expect(selection()).toEqual(['p0', 'p1'])
    pickPath('p0', true)
    expect(selection()).toEqual(['p1'])
    pickPath(null, false)
    expect(selection()).toEqual([])
  })

  it.each([
    ['union', 30],
    ['subtract', 10],
    ['intersect', 10],
  ] as const)('%s is one undoable step that leaves the source alone', (op, width) => {
    const before = present()
    expect(combineSelection(op)).toBe(false)
    studio.set({ selection: ['p0', 'p1'] })
    expect(combineSelection(op)).toBe(true)
    expect(selectArtwork(present()).polylines).toHaveLength(1)
    expect(bounds().width).toBeCloseTo(width, 1)
    expect(present().source).toBe(before.source)
    expect(selection()).toEqual(['e1'])
    undoEdit()
    expect(present()).toBe(before)
    expect(selection()).toEqual([])
    redoEdit()
    expect(bounds().width).toBeCloseTo(width, 1)
  })

  it('outlines everything, then changes and removes the border', () => {
    expect(outlineSelection(2)).toBe(true)
    expect(bounds().width).toBeCloseTo(34, 1)
    const edit = present().recipe.edits[0]!
    if (edit.type !== 'outline') throw new Error('wrong edit')
    changeEdit({ ...edit, offsetMm: 5 }, 'offset')
    expect(bounds().width).toBeCloseTo(40, 1)
    removeEdit(edit.id)
    expect(bounds().width).toBeCloseTo(30, 1)
  })

  it('adds a shape that can cut a hole', () => {
    addShape('ellipse')
    studio.set({ selection: ['p0', ...selection()] })
    expect(combineSelection('subtract')).toBe(true)
    expect(selectJob(present()).report.hasErrors).toBe(false)
  })

  it('keeps added shapes at the size typed when the artwork is scaled', () => {
    dispatch({ type: 'edit-recipe', label: 'scale', patch: { transform: { scaleX: 2, scaleY: 2 } } })
    addShape('rect')
    const edit = present().recipe.edits[0]!
    if (edit.type !== 'shape') throw new Error('wrong edit')
    changeEdit({ ...edit, rightMm: 6, widthMm: 12, cornerMm: 2 }, 'size')
    const { polylines } = layoutJob(selectArtwork(present()).polylines, present().recipe)
    const shape = computeBounds(polylines.filter((line) => line.id === 'e1'))!
    const all = computeBounds(polylines)!
    expect(shape.width).toBeCloseTo(12)
    expect(shape.height).toBeCloseTo(10)
    expect((all.minX + all.maxX) / 2 - (shape.minX + shape.maxX) / 2).toBeCloseTo(6)
  })

  it('warns when tracing an image differently moves what layers refer to', () => {
    // Two squares, one fainter than the other.
    const image = { width: 30, height: 10, values: new Uint8Array(300) }
    for (let y = 2; y < 8; y++) {
      for (let x = 2; x < 8; x++) {
        image.values[y * 30 + x] = 100
        image.values[y * 30 + x + 15] = 255
      }
    }
    dispatch({
      type: 'load-artwork',
      source: {
        kind: 'raster', fileName: 'a.png', widthPx: 30, heightPx: 10, coverage: encodeCoverage(image),
        widthMm: 30, threshold: 0.2, holes: false, minAreaMm2: 1,
      },
    })
    expect(selectArtwork(present()).polylines).toHaveLength(2)
    editImage('edge detection', { threshold: 0.6 })
    expect(studio.get().notices).toEqual([])
    undoEdit()
    dispatch({ type: 'edit-recipe', label: 'layer', patch: addLayer(present().recipe, 'Faint', ['p0']) })
    editImage('image width', { widthMm: 60 })
    expect(studio.get().notices).toEqual([])
    editImage('edge detection', { threshold: 0.6 })
    expect(studio.get().notices[0]!.title).toContain('different shapes')
  })

  it('nests as many copies as the grid had, and back', () => {
    dispatch({ type: 'edit-recipe', label: 'copies', patch: { grid: { rows: 2, columns: 3 } } })
    expect(toggleNest()).toBe(true)
    expect(present().recipe.nest).toMatchObject({ enabled: true, copies: 6 })
    expect(selectJob(present()).output!.pathCount).toBe(12)
    toggleNest()
    expect(present().recipe.nest.enabled).toBe(false)
  })

  it('clears edits when new artwork loads', () => {
    outlineSelection()
    dispatch(sweepCommand({ fromMm: 0.2, toMm: 0.3, steps: 3 }))
    expect(present().recipe.edits).toEqual([])
    expect(selectJob(present()).report.hasErrors).toBe(false)
  })

  it('places the alignment square a set distance from the origin', () => {
    dispatch(alignmentCommand)
    const { polylines } = layoutJob(selectArtwork(present()).polylines, present().recipe)
    expect(computeBounds(polylines)).toMatchObject({ minX: 10, minY: 10, width: 20, height: 20 })
  })
})

describe('machine profiles', () => {
  const memory = (initial: string | null = null) => {
    let value = initial
    return { getItem: () => value, setItem: (_: string, next: string) => void (value = next) }
  }
  const mine = { ...copyProfile(defaultProfile, 'Mine'), blade: { offsetMm: 0.4 } }

  it('are stored, dropping any that are no longer valid', () => {
    const storage = memory()
    expect(storeProfiles([mine], storage)).toBe(true)
    expect(loadProfiles(storage)).toEqual([mine])
    expect(loadProfiles(memory(JSON.stringify([{ id: 'broken' }, mine])))).toEqual([mine])
    expect(loadProfiles(memory('{'))).toEqual([])
    expect(storeProfiles([mine], null)).toBe(false)
  })

  it('override a built-in until removed', () => {
    saveProfile({ ...defaultProfile, blade: { offsetMm: 0.5 } })
    expect(selectProfile(present()).blade.offsetMm).toBe(0.5)
    removeProfile(defaultProfile.id)
    expect(selectProfile(present())).toBe(defaultProfile)
  })

  it('apply new connection settings straight away', () => {
    saveProfile({ ...defaultProfile, streaming: { chunkSizeBytes: 16, interChunkDelayMs: 90 } })
    expect(studio.get().settings).toMatchObject({ chunkSizeBytes: 16, interChunkDelayMs: 90 })
  })

  it('fall back to the default when the one in use is deleted', () => {
    saveProfile(mine)
    chooseProfile(mine.id)
    expect(selectProfile(present())).toBe(mine)
    removeProfile(mine.id)
    expect(present().recipe.profileId).toBe(defaultProfile.id)
  })

  it('are not brought back by undo once deleted', () => {
    saveProfile(mine)
    chooseProfile(mine.id)
    removeProfile(mine.id)
    while (studio.get().history.past.length > 0) {
      undoEdit()
      expect(present().recipe.profileId).toBe(defaultProfile.id)
    }
    while (studio.get().history.future.length > 0) {
      redoEdit()
      expect(present().recipe.profileId).toBe(defaultProfile.id)
    }
  })

  it('resize a full roll to the new machine', () => {
    const small = builtInProfiles.find((p) => p.media.cuttingWidthMm < present().rollWidthMm)!
    chooseProfile(small.id)
    expect(present().rollWidthMm).toBe(small.media.cuttingWidthMm)
    chooseProfile(defaultProfile.id)
    expect(present().rollWidthMm).toBe(defaultProfile.media.cuttingWidthMm)
  })

  it('open a shared project from an unknown machine only when asked to', () => {
    const base = present()
    const text = serializeProject({ ...base, recipe: { ...base.recipe, profileId: 'elsewhere' } })
    expect(openProjectText('a file', text)).toBe(false)
    expect(openProjectText('a link', text, { anyMachine: true })).toBe(true)
    expect(present().recipe.profileId).toBe(defaultProfile.id)
  })
})

describe('shortcutFor', () => {
  const press = (key: string, held: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> = {}) =>
    shortcutFor({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...held })

  it('maps the documented keys', () => {
    expect(press('z', { ctrlKey: true })).toBe('undo')
    expect(press('z', { metaKey: true })).toBe('undo')
    expect(press('Z', { ctrlKey: true, shiftKey: true })).toBe('redo')
    expect(press('y', { ctrlKey: true })).toBe('redo')
    expect(press('f')).toBe('fit-job')
    expect(press('F', { shiftKey: true })).toBe('fit-mat')
    expect(press('s')).toBe('simulate')
    expect(press('Escape')).toBe('escape')
  })

  it('leaves browser shortcuts alone', () => {
    expect(press('f', { ctrlKey: true })).toBeNull()
    expect(press('s', { metaKey: true })).toBeNull()
    expect(press('z')).toBeNull()
    expect(press('z', { ctrlKey: true, altKey: true })).toBeNull()
  })
})

describe('pathAt', () => {
  const outer = { ...square(100), id: 'outer' }
  const inner = { ...square(20, 40, 40), id: 'inner' }
  const line = { ...open([0, 150], [100, 150]), id: 'line' }
  const lines = [outer, inner, line]
  const at = (x: number, y: number) => pathAt(lines, { x, y }, 2)?.id

  it('prefers a line in reach, then the smallest shape around the point', () => {
    expect(at(99, 50)).toBe('outer')
    expect(at(101, 50)).toBe('outer')
    expect(at(50, 50)).toBe('inner')
    expect(at(20, 20)).toBe('outer')
    expect(at(50, 151)).toBe('line')
    expect(at(50, 130)).toBeUndefined()
  })
})

describe('mat view for each origin corner', () => {
  const size = { width: 1000, height: 700 }
  const job = { minX: 100, minY: 50, maxX: 300, maxY: 150, width: 200, height: 100 }

  it.each(ORIGIN_CORNERS)('%s puts the origin on its own side of the screen', (corner) => {
    const view = fitMat(size, 600, null, corner)
    const origin = toScreen(view, { x: 0, y: 0 })
    const far = toScreen(view, { x: 600, y: 100 })
    expect(origin.x > far.x).toBe(corner.endsWith('right'))
    expect(origin.y > far.y).toBe(corner.startsWith('front'))
    const back = toMat(view, far)
    expect(back.x).toBeCloseTo(600)
    expect(back.y).toBeCloseTo(100)
    const middle = toScreen(fitJob(size, job, corner), { x: 200, y: 100 })
    expect(middle.x).toBeCloseTo((size.width - 24) / 2)
  })
})
