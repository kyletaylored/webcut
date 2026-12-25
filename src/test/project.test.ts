import { describe, expect, it } from 'vitest'
import { sampleCommand, sampleSource, testCutCommand } from '../app/sample'
import {
  applyCommand,
  createHistory,
  MAX_HISTORY,
  redo,
  runCommand,
  undo,
  type Command,
} from '../core/commands'
import { computeBounds } from '../core/geometry'
import {
  buildProjectJob,
  createProject,
  loadArtwork,
  parseProject,
  serializeProject,
} from '../core/project'
import { ValidationError } from '../core/recipe'
import { defaultProfile } from '../drivers/profiles'

const project = createProject(sampleSource)
const move = (xMm: number): Command => ({
  type: 'edit-recipe',
  label: 'move',
  patch: { placement: { xMm } },
})
const build = (p: typeof project) => buildProjectJob(loadArtwork(p.source, 0.025), p, defaultProfile)

describe('project files', () => {
  it('survives a round trip', () => {
    const edited = applyCommand(project, sampleCommand)
    expect(parseProject(serializeProject(edited))).toEqual(edited)
  })

  it.each([
    ['not json', /not valid JSON/],
    ['{}', /format/],
    [JSON.stringify({ ...project, surprise: 1 }), /surprise/],
    [JSON.stringify({ ...project, schemaVersion: 2 }), /schemaVersion/],
  ])('rejects %.20s', (text, message) => {
    expect(() => parseProject(text)).toThrow(ValidationError)
    expect(() => parseProject(text)).toThrow(message)
  })
})

describe('built-in artwork', () => {
  it('starts with a sample that is ready to cut', () => {
    const { report, output } = build(applyCommand(project, sampleCommand))
    expect(report.diagnostics).toEqual([])
    // Eight shapes in each of six copies, plus the weeding box.
    expect(output!.pathCount).toBe(8 * 6 + 1)
  })

  it('makes a test cut of nested shapes', () => {
    const { report, output } = build(applyCommand(project, testCutCommand))
    expect(report.diagnostics).toEqual([])
    expect(output!.pathCount).toBe(3)
  })

  it('turns artwork to read upright from the front of the machine', () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="10mm" height="20mm" viewBox="0 0 10 20">' +
      '<path d="M0 0H10L0 20Z"/></svg>'
    const { polylines } = loadArtwork({ kind: 'svg', fileName: 'a.svg', svg }, 0.025)
    const box = computeBounds(polylines)!
    // The SVG's top left corner is furthest from the origin on both axes.
    expect(polylines[0]!.points[0]!.x).toBeCloseTo(box.maxX)
    expect(polylines[0]!.points[0]!.y).toBeCloseTo(box.maxY)
  })
})

describe('roll width', () => {
  it('limits the job without moving it', () => {
    const wide = applyCommand(project, sampleCommand)
    const narrow = applyCommand(wide, { type: 'set-roll-width', rollWidthMm: 400 })
    expect(build(wide).report.hasErrors).toBe(false)
    expect(build(narrow).report.hasErrors).toBe(true)
    expect(build(narrow).output!.hpgl).toBe(build(wide).output!.hpgl)
  })
})

describe('commands', () => {
  it('keeps untouched recipe sections identical', () => {
    const next = applyCommand(project, move(50))
    expect(next.recipe.placement).toEqual({ xMm: 50, yMm: 1 })
    expect(next.recipe.grid).toBe(project.recipe.grid)
    expect(project.recipe.placement.xMm).toBe(1)
  })

  it('rejects values the recipe schema does not allow', () => {
    expect(() => applyCommand(project, move(-1))).toThrow(ValidationError)
  })

  it('resets the layout but not the blade for new artwork', () => {
    const edited = applyCommand(applyCommand(project, sampleCommand), {
      type: 'edit-recipe',
      label: 'blade',
      patch: { blade: { offsetMm: 0.4 }, transform: { rotateDeg: 30 } },
    })
    const { recipe } = applyCommand(edited, testCutCommand)
    expect(recipe.blade.offsetMm).toBe(0.4)
    expect(recipe.transform.rotateDeg).toBe(0)
    expect(recipe.grid.columns).toBe(1)
    expect(recipe.weeding.box.enabled).toBe(false)
  })
})

describe('history', () => {
  it('undoes and redoes', () => {
    const start = createHistory(project)
    const two = runCommand(runCommand(start, move(10)), move(20))
    const back = undo(undo(two))
    expect(back.present).toBe(project)
    expect(undo(back)).toBe(back)
    expect(redo(redo(back)).present).toBe(two.present)
    expect(redo(two)).toBe(two)
  })

  it('drops the redo steps after a new edit', () => {
    const branched = runCommand(undo(runCommand(createHistory(project), move(10))), move(30))
    expect(branched.future).toEqual([])
    expect(branched.present.recipe.placement.xMm).toBe(30)
  })

  it('merges repeated edits into one step', () => {
    const typed = runCommand(runCommand(createHistory(project), move(1.5)), move(15), true)
    expect(typed.past).toHaveLength(1)
    expect(undo(typed).present).toBe(project)
  })

  it('has a limit', () => {
    let history = createHistory(project)
    for (let i = 0; i < MAX_HISTORY + 5; i++) history = runCommand(history, move(i))
    expect(history.past).toHaveLength(MAX_HISTORY)
  })
})
