import { beforeEach, describe, expect, it } from 'vitest'
import { fileStem } from '../app/files'
import { sampleCommand } from '../app/sample'
import {
  dispatch,
  editRecipe,
  importSvgText,
  loadSettings,
  openProjectText,
  redoEdit,
  saveSettings,
  selectJob,
  studio,
  undoEdit,
} from '../app/store'
import { createHistory } from '../core/commands'
import { computeBounds } from '../core/geometry'
import { layoutJob } from '../core/layout'
import { serializeProject } from '../core/project'
import { parseRecipe } from '../core/recipe'
import { defaultProfile } from '../drivers/profiles'
import { CORNERS, cornerPoint, moveBy, rotateBy, scaleFromCorner } from '../ui/transformMath'
import { fitMat, rulerStep, ticks, toMat, toScreen, zoomAt } from '../ui/viewMath'
import { closed } from './helpers'

const present = () => studio.get().history.present
const SQUARE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="10mm" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'

describe('studio store', () => {
  beforeEach(() => {
    dispatch(sampleCommand)
    studio.set({ history: createHistory(present()), notices: [] })
  })

  it('opens with artwork on the mat', () => {
    expect(selectJob(present()).output!.pathCount).toBeGreaterThan(10)
  })

  it('merges quick edits to one field, but not different fields', () => {
    editRecipe('move', { placement: { xMm: 2 } }, 'x')
    editRecipe('move', { placement: { xMm: 25 } }, 'x')
    editRecipe('move', { placement: { yMm: 5 } }, 'y')
    expect(studio.get().history.past).toHaveLength(2)
    undoEdit()
    expect(present().recipe.placement).toEqual({ xMm: 25, yMm: 60 })
    redoEdit()
    expect(present().recipe.placement.yMm).toBe(5)
  })

  it('refuses a grid that would be too large, with an explanation', () => {
    const before = studio.get().history
    expect(editRecipe('copies', { grid: { rows: 100, columns: 100 } })).toBe(false)
    expect(studio.get().history).toBe(before)
    expect(studio.get().notices[0]!.message).toContain('too much detail')
  })

  it('imports artwork and names the project after it', () => {
    expect(importSvgText('My logo.svg', SQUARE)).toBe(true)
    expect(present().recipe.name).toBe('My logo')
    expect(selectJob(present()).output!.pathCount).toBe(1)
    dispatch({ type: 'rename', name: 'Shop window' })
    importSvgText('other.svg', SQUARE)
    expect(present().recipe.name).toBe('Shop window')
  })

  it.each([
    ['broken.svg', '<svg'],
    ['empty.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>'],
  ])('keeps the current artwork when %s cannot be used', (name, text) => {
    const before = present()
    expect(importSvgText(name, text)).toBe(false)
    expect(present()).toBe(before)
    expect(studio.get().notices[0]!.tone).toBe('error')
  })

  it('opens a saved project as one undoable step', () => {
    const saved = serializeProject(present())
    const before = present()
    importSvgText('a.svg', SQUARE)
    expect(openProjectText('job.webcut.json', saved)).toBe(true)
    expect(present()).toEqual(before)
    undoEdit()
    expect(present().source).toMatchObject({ fileName: 'a.svg' })
  })

  it('refuses a project whose artwork is broken', () => {
    const before = present()
    const text = serializeProject({ ...before, source: { kind: 'svg', fileName: 'x', svg: '<' } })
    expect(openProjectText('bad.webcut.json', text)).toBe(false)
    expect(present()).toBe(before)
  })
})

describe('machine settings', () => {
  const memory = (initial: string | null = null) => {
    let value = initial
    return { getItem: () => value, setItem: (_: string, next: string) => void (value = next) }
  }

  it('starts from the machine profile', () => {
    expect(loadSettings(defaultProfile, memory())).toEqual({
      baudRate: 9600,
      flowControl: 'none',
      chunkSizeBytes: 64,
      interChunkDelayMs: 35,
    })
  })

  it('remembers changes', () => {
    const storage = memory()
    const changed = { ...loadSettings(defaultProfile, storage), baudRate: 19200, chunkSizeBytes: 32 }
    saveSettings(defaultProfile, changed, storage)
    expect(loadSettings(defaultProfile, storage)).toEqual(changed)
  })

  it.each([
    'not json',
    'null',
    JSON.stringify({ [defaultProfile.id]: { baudRate: 1, chunkSizeBytes: 0, interChunkDelayMs: 'x' } }),
  ])('ignores bad saved data: %.12s', (text) => {
    expect(loadSettings(defaultProfile, memory(text))).toEqual(loadSettings(defaultProfile, null))
  })
})

describe('fileStem', () => {
  it.each([
    ['Badge 3×2', 'Badge 3×2'],
    ['a/b:c*?', 'a-b-c'],
    ['../..', 'job'],
  ])('%s', (name, stem) => expect(fileStem(name)).toBe(stem))
})

describe('mat view', () => {
  const view = fitMat({ width: 1000, height: 700 }, 800, null)

  it('puts the origin at the bottom right', () => {
    const origin = toScreen(view, { x: 0, y: 0 })
    const far = toScreen(view, { x: 800, y: 100 })
    expect(far.x).toBeLessThan(origin.x)
    expect(far.y).toBeLessThan(origin.y)
    expect(far.x).toBeGreaterThan(0)
  })

  it('zooms around the pointer', () => {
    const at = { x: 300, y: 200 }
    const before = toMat(view, at)
    const after = toMat(zoomAt(view, at, 3), at)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('picks round ruler steps', () => {
    expect(rulerStep(1)).toEqual({ major: 100, minor: 20 })
    expect(rulerStep(4)).toEqual({ major: 20, minor: 5 })
    expect(ticks(-1, 0.5, 0.5)).toEqual([-1, -0.5, 0, 0.5])
  })
})

describe('direct manipulation', () => {
  const artwork = [closed([0, 0], [40, 0], [40, 20], [0, 20])]
  const recipe = parseRecipe({ placement: { xMm: 100, yMm: 100 } })
  const boxOf = (r: typeof recipe) => computeBounds(layoutJob(artwork, r).polylines)!
  const box = boxOf(recipe)

  it('never places artwork behind the origin', () => {
    expect(moveBy(recipe, -500, 5).placement).toEqual({ xMm: 0, yMm: 105 })
  })

  it.each(CORNERS)('scales from corner $x $y with the opposite one fixed', (corner) => {
    const opposite = {
      x: corner.x === 'min' ? 'max' : 'min',
      y: corner.y === 'min' ? 'max' : 'min',
    } as const
    const anchor = cornerPoint(box, opposite)
    const from = cornerPoint(box, corner)
    const pointer = { x: anchor.x + (from.x - anchor.x) * 1.5, y: anchor.y + (from.y - anchor.y) * 1.5 }
    const next = scaleFromCorner(recipe, box, corner, pointer)
    expect(next.transform.scaleX).toBeCloseTo(1.5)
    const fixed = cornerPoint(boxOf(next), opposite)
    expect(fixed.x).toBeCloseTo(anchor.x, 1)
    expect(fixed.y).toBeCloseTo(anchor.y, 1)
  })

  it('rotates about the centre, in the visible direction when mirrored', () => {
    const turned = rotateBy(recipe, artwork, box, 90)
    const after = boxOf(turned)
    expect(after.width).toBeCloseTo(20)
    expect((after.minX + after.maxX) / 2).toBeCloseTo(120, 1)
    expect((after.minY + after.maxY) / 2).toBeCloseTo(110, 1)
    const mirrored = { ...recipe, transform: { ...recipe.transform, mirrorX: true } }
    expect(rotateBy(mirrored, artwork, box, 30).transform.rotateDeg).toBe(-30)
    expect(rotateBy(recipe, artwork, box, 22, 15).transform.rotateDeg).toBe(15)
  })
})
