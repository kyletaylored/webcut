/** Handling shapes on the mat must agree with where the engine draws them. */
import { beforeEach, describe, expect, it } from 'vitest'
import { sampleCommand } from '../app/sample'
import { shortcutFor } from '../app/shortcuts'
import {
  addShape,
  dispatch,
  duplicateShape,
  editRecipe,
  outlineSelection,
  removeSelectedEdits,
  selectArtwork,
  selectJob,
  selectShape,
  setIsolated,
  showEdit,
  studio,
} from '../app/store'
import { patchRecipe } from '../core/commands'
import { artworkMiddle, prepareArtwork, type ShapeEdit } from '../core/edits'
import { computeBounds, type Point, type Polyline } from '../core/geometry'
import { layoutJob } from '../core/layout'
import { CORNERS, parseRecipe, type CutRecipe } from '../core/recipe'
import { editName } from '../ui/editNames'
import {
  copyNear,
  copyOffset,
  gripPoint,
  GRIPS,
  holdStill,
  layoutAlone,
  middleOnMat,
  moveShape,
  resizeShape,
  shapeContains,
  shapePosition,
  shapesWithin,
  turnShape,
} from '../ui/shapeMath'
import { closed } from './helpers'

const SOURCE = [closed([0, 0], [60, 0], [60, 40], [10, 40])]
const middle = artworkMiddle(SOURCE)
const SHAPE: ShapeEdit = {
  type: 'shape', id: 'e1', shape: 'rect', rightMm: 8, upMm: 5, widthMm: 12, heightMm: 6, cornerMm: 0, rotateDeg: 20,
}
const CENTER = { x: 0, y: 0 } as const

const cases = CORNERS.flatMap((corner) =>
  [false, true].flatMap((mirrorX) => [0, 35, -110].map((rotateDeg) => ({ corner, mirrorX, rotateDeg }))),
)

function setUp({ mirrorX, rotateDeg }: { mirrorX: boolean; rotateDeg: number }): CutRecipe {
  return parseRecipe({
    transform: { scaleX: 1.5, scaleY: 0.8, mirrorX, rotateDeg },
    placement: { xMm: 200, yMm: 200 },
    grid: { columns: 3, rows: 2, gapXMm: 4, gapYMm: 7 },
    weeding: { box: { enabled: true, scope: 'copy', marginMm: 2 } },
    edits: [SHAPE],
  })
}

const withShape = (recipe: CutRecipe, edit: ShapeEdit) => patchRecipe(recipe, { edits: [edit] })
const artworkOf = (recipe: CutRecipe) => prepareArtwork(SOURCE, recipe).polylines

/** The corners of the shape in every copy, as the engine lays them out. */
const drawn = (recipe: CutRecipe, corner: (typeof CORNERS)[number]): (readonly Point[])[] =>
  layoutJob(artworkOf(recipe), recipe, { corner })
    .polylines.filter((line) => line.id === 'e1')
    .map((line) => line.points)

const average = (points: readonly Point[]): Point => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
})

function expectNear(a: Point, b: Point) {
  expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(0.02)
}

describe.each(cases)('$corner, mirrored $mirrorX, turned $rotateDeg', ({ corner, ...turn }) => {
  const recipe = setUp(turn)
  const orientation = { transform: recipe.transform, corner }
  const layout = layoutJob(artworkOf(recipe), recipe, { corner })
  const at = middleOnMat(artworkOf(recipe), middle, layout, orientation)!

  it('puts the grips on the corners that are cut, in every copy', () => {
    const copies = drawn(recipe, corner)
    expect(copies).toHaveLength(6)
    copies.forEach((points, i) => {
      const copy = { column: i % 3, row: Math.floor(i / 3) }
      expect(copyNear(recipe, layout.firstCopy!, average(points))).toEqual(copy)
      const offset = copyOffset(recipe, layout.firstCopy!, copy)
      for (const grip of GRIPS.filter(({ x, y }) => x !== 0 && y !== 0)) {
        const p = gripPoint(SHAPE, orientation, { x: at.x + offset.x, y: at.y + offset.y }, grip)
        expect(Math.min(...points.map((q) => Math.hypot(p.x - q.x, p.y - q.y)))).toBeLessThan(0.02)
      }
    })
  })

  it('moves by what the pointer moves', () => {
    const before = average(drawn(recipe, corner)[0]!)
    const moved = withShape(recipe, moveShape(SHAPE, orientation, { x: 3, y: -2 }))
    expectNear(average(drawn(moved, corner)[0]!), { x: before.x + 3, y: before.y - 2 })
  })

  it('resizes with the opposite side fixed', () => {
    for (const grip of GRIPS) {
      const from = gripPoint(SHAPE, orientation, at, grip)
      const center = gripPoint(SHAPE, orientation, at, CENTER)
      const by = { x: (from.x - center.x) * 0.4, y: (from.y - center.y) * 0.4 }
      const next = resizeShape(SHAPE, orientation, grip, by, false)
      expectNear(gripPoint(next, orientation, at, grip), { x: from.x + by.x, y: from.y + by.y })
      const opposite = { x: -grip.x, y: -grip.y } as typeof grip
      expectNear(gripPoint(next, orientation, at, opposite), gripPoint(SHAPE, orientation, at, opposite))
    }
  })

  it('finds the place under the pointer', () => {
    const p = gripPoint(SHAPE, orientation, at, CENTER)
    expect(shapeContains(SHAPE, orientation, at, p)).toBe(true)
    expect(shapeContains(SHAPE, orientation, at, { x: p.x + 9, y: p.y + 9 })).toBe(false)
    expect(shapePosition(p, orientation, at)).toEqual({ rightMm: 8, upMm: 5 })
  })

  it('keeps the grabbed copy still when a shape goes past the artwork', () => {
    const before = artworkOf(recipe)
    for (const [i, copy] of [[0, { column: 0, row: 0 }], [5, { column: 2, row: 1 }]] as const) {
      const far = withShape(recipe, moveShape(SHAPE, orientation, { x: -45, y: 38 }))
      const held = holdStill(far, before, artworkOf(far), corner, copy)
      const source = (r: CutRecipe) =>
        layoutJob(artworkOf(r), r, { corner }).polylines.filter((line) => line.id === 'p0')[i]!.points[0]!
      expectNear(source(held), source(recipe))
    }
  })

  it('shows one copy around the middle of the artwork', () => {
    const alone = layoutAlone(artworkOf(recipe), middle, orientation)
    const shape = alone.polylines.find((line) => line.id === 'e1') as Polyline
    expectNear(average(shape.points), gripPoint(SHAPE, orientation, { x: 0, y: 0 }, CENTER))
    expect(alone.polylines).toHaveLength(2)
  })
})

describe('changing a shape', () => {
  const orientation = { transform: parseRecipe().transform, corner: 'front-right' } as const

  it('keeps proportions, and never turns inside out', () => {
    const grip = GRIPS[0]!
    const bigger = resizeShape({ ...SHAPE, rotateDeg: 0 }, orientation, grip, { x: 12, y: 0 }, true)
    expect([bigger.widthMm, bigger.heightMm]).toEqual([24, 12])
    const tiny = resizeShape({ ...SHAPE, rotateDeg: 0 }, orientation, grip, { x: -50, y: -50 }, false)
    expect([tiny.widthMm, tiny.heightMm]).toEqual([0.1, 0.1])
  })

  it('turns the way the pointer does, in steps with snapping', () => {
    const { transform } = orientation
    expect(turnShape(SHAPE, transform, 30).rotateDeg).toBe(50)
    expect(turnShape(SHAPE, { ...transform, mirrorX: true }, 30).rotateDeg).toBe(-10)
    expect(turnShape(SHAPE, transform, 7, 15).rotateDeg).toBe(30)
  })

  it('opens shapes saved before they could be turned', () => {
    const { rotateDeg: _, ...old } = SHAPE
    expect(parseRecipe({ edits: [old] }).edits[0]).toEqual({ ...SHAPE, rotateDeg: 0 })
  })
})

describe('edits in the studio', () => {
  const present = () => studio.get().history.present
  beforeEach(() => void dispatch(sampleCommand))

  it('selects and unfolds a new edit in the inspector', () => {
    studio.set({ inspectorTab: 'job' })
    addShape('ellipse', { rightMm: 4, upMm: -3 })
    expect(studio.get()).toMatchObject({ selection: ['e1'], openEdits: ['e1'], inspectorTab: 'edit' })
    expect(selectShape(studio.get())).toMatchObject({ rightMm: 4, upMm: -3 })
    outlineSelection()
    expect(studio.get().openEdits).toEqual(['e2'])
  })

  it('numbers edits of the same kind', () => {
    addShape('ellipse')
    duplicateShape(selectShape(studio.get())!)
    addShape('rect')
    const { edits } = present().recipe
    expect(edits.map((edit) => editName(edits, edit))).toEqual(['Circle 1', 'Circle 2', 'Rectangle'])
  })

  it('still reaches a shape that made a cutout', () => {
    addShape('ellipse')
    editRecipe('subtract', {
      edits: [...present().recipe.edits, { type: 'boolean', id: 'e2', op: 'subtract', paths: ['p2', 'e1'] }],
    })
    expect(selectArtwork(present()).polylines.some((line) => line.id === 'e1')).toBe(false)
    expect(shapesWithin(present().recipe.edits, 'e2').map(({ id }) => id)).toEqual(['e1'])
    showEdit('e1')
    expect(selectShape(studio.get())?.id).toBe('e1')
  })

  it('removes the selected edits in one step, and never the import', () => {
    addShape('ellipse')
    addShape('rect')
    const steps = studio.get().history.past.length
    studio.set({ selection: ['p0', 'e1', 'e2'] })
    expect(removeSelectedEdits()).toBe(true)
    expect(present().recipe.edits).toEqual([])
    expect(studio.get().history.past).toHaveLength(steps + 1)
    expect(removeSelectedEdits()).toBe(false)
  })

  it('shows one copy without touching the job, until other artwork is loaded', () => {
    const job = selectJob(present())
    setIsolated(true)
    expect(selectJob(present())).toBe(job)
    expect(computeBounds(job.layout.polylines)).toEqual(job.layout.bounds)
    dispatch(sampleCommand)
    expect(studio.get().isolated).toBe(false)
  })

  it('has a shortcut for showing one copy', () => {
    const press = { key: 'i', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }
    expect(shortcutFor(press)).toBe('isolate')
    expect(shortcutFor({ ...press, shiftKey: true })).toBeNull()
  })
})
