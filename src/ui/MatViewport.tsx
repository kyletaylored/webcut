import { Button } from '@mantine/core'
import { IconAlertTriangle, IconBoxMultiple1 } from '@tabler/icons-react'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { cursor, usePlayback } from '../app/simulation'
import {
  editRecipe,
  pickPath,
  removeSelectedEdits,
  selectRollWidth,
  selectShape,
  setIsolated,
  studio,
  useArtwork,
  useJob,
  useProfile,
  useProject,
  useSelection,
  useSource,
  useStudio,
  type StudioJob,
} from '../app/store'
import { updateEdit } from '../core/authoring'
import { patchRecipe } from '../core/commands'
import { artworkMiddle, drawShape, type ShapeEdit } from '../core/edits'
import {
  computeBounds,
  distance,
  translatePolylines,
  type Bounds,
  type Point,
  type Polyline,
} from '../core/geometry'
import { layoutJob } from '../core/layout'
import { editArtwork } from '../core/project'
import { copyCount, type CutRecipe, type OriginCorner } from '../core/recipe'
import { bladeAt, type Timeline } from '../core/simulate'
import { formatSize, plural } from './format'
import { pathAt } from './hitTest'
import { MatMenu, type MatMenuRequest } from './MatMenu'
import { ShapeHandles } from './ShapeHandles'
import {
  copyNear,
  copyOffset,
  FIRST_COPY,
  GRIPS,
  gripPoint,
  holdStill,
  layoutAlone,
  middleOnMat,
  moveShape,
  orientArtwork,
  orientPoint,
  resizeShape,
  shapeContains,
  shapePosition,
  shapesWithin,
  turnShape,
  type Copy,
  type Grip,
} from './shapeMath'
import { CORNERS, cornerPoint, moveBy, rotateBy, scaleFromCorner, type Corner } from './transformMath'
import { isTyping } from './typing'
import {
  drawJob,
  drawProgress,
  fitJob,
  fitMat,
  RULER_PX,
  rulerStep,
  ticks,
  toMat,
  toScreen,
  zoomAt,
  type View,
} from './viewMath'

interface Size {
  readonly width: number
  readonly height: number
}

type Gesture =
  | { kind: 'pan'; from: Point }
  | { kind: 'move'; from: Point; recipe: CutRecipe }
  | { kind: 'scale'; corner: Corner; box: Bounds; recipe: CutRecipe }
  | { kind: 'rotate'; center: Point; startAngle: number; box: Bounds; recipe: CutRecipe }
  | ({ kind: 'move-shape'; from: Point } & ShapeGesture)
  | ({ kind: 'resize-shape'; from: Point; grip: Grip } & ShapeGesture)
  | ({ kind: 'turn-shape'; center: Point; startAngle: number } & ShapeGesture)

interface ShapeGesture {
  readonly edit: ShapeEdit
  readonly recipe: CutRecipe
  /** The copy the shape was grabbed in, which stays put. */
  readonly copy: Copy
}

const GESTURE_LABEL = {
  move: 'move',
  scale: 'scale',
  rotate: 'rotate',
  'move-shape': 'move shape',
  'resize-shape': 'resize shape',
  'turn-shape': 'rotate shape',
} as const

/** What a gesture would change if it ended now. */
interface Draft {
  readonly recipe: CutRecipe
  readonly artwork: readonly Polyline[]
}

/** Pointer travel below this is a click, not a drag. */
const CLICK_PX = 4
/** Room for the note over a copy shown on its own. */
const BANNER_PX = 44
/** How near a path a click must be to pick it. */
const PICK_PX = 6

const inside = (b: Bounds, p: Point, slack: number) =>
  p.x >= b.minX - slack && p.x <= b.maxX + slack && p.y >= b.minY - slack && p.y <= b.maxY + slack

export function MatViewport() {
  const project = useProject()
  const artwork = useArtwork()
  const job = useJob()
  const { corner } = useProfile().origin
  const { maxFeedMm } = useProfile().media
  const rollWidthMm = useStudio((s) => selectRollWidth(s.history.present))
  const selection = useSelection()
  const source = useSource()
  const shape = useStudio(selectShape)
  const picked = useStudio((s) => s.selection)
  const isolated = useStudio((s) => s.isolated)
  const transformTool = useStudio((s) => s.transformTool)
  const showTravel = useStudio((s) => s.showTravel)
  const showOrder = useStudio((s) => s.showOrder)
  const simulating = useStudio((s) => s.simulating)
  const fitRequest = useStudio((s) => s.fitRequest)

  const frame = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  const [view, setView] = useState<View | null>(null)
  /** Follow window resizing until the user moves the view. */
  const autoFit = useRef(true)

  const gesture = useRef<Gesture | null>(null)
  /** Where the press began, while it could still turn out to be a click. */
  const press = useRef<Point | null>(null)
  const [activeGesture, setActiveGesture] = useState<Gesture['kind'] | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  /** The copy that shows the selected shape's handles. */
  const [activeCopy, setActiveCopy] = useState(FIRST_COPY)
  const [menu, setMenu] = useState<MatMenuRequest | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const hovering = useRef(false)

  const { recipe } = project
  const nested = recipe.nest.enabled
  const middle = useMemo(() => artworkMiddle(source.polylines), [source])

  useLayoutEffect(() => {
    const element = frame.current!
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  /** The view of the whole job, to go back to after editing one copy. */
  const jobView = useRef<{ view: View | null; auto: boolean } | null>(null)
  useLayoutEffect(() => {
    if (size.width === 0 || isolated === (jobView.current !== null)) return
    if (isolated) {
      jobView.current = { view, auto: autoFit.current }
      setView(fitAlone())
      autoFit.current = true
      return
    }
    const before = jobView.current!
    jobView.current = null
    const { dirX, dirY } = fitMat(size, rollWidthMm, null, corner)
    const usable = !before.auto && before.view?.dirX === dirX && before.view.dirY === dirY
    setView(usable ? before.view : fitMat(size, rollWidthMm, selectBounds(job), corner))
    autoFit.current = before.auto
    // Only entering and leaving moves the view, so the rest is left out on purpose.
  }, [isolated, size])

  const fitAlone = () => {
    const { bounds } = layoutAlone(artwork.polylines, middle, { transform: recipe.transform, corner })
    if (!bounds) return null
    const fitted = fitJob({ ...size, height: size.height - BANNER_PX }, bounds, corner)
    return { ...fitted, originY: fitted.originY + BANNER_PX }
  }

  const handledFit = useRef(-1)
  useLayoutEffect(() => {
    if (size.width === 0 || size.height === 0) return
    const requested = handledFit.current !== fitRequest.id
    if (!requested && !autoFit.current) return
    handledFit.current = fitRequest.id
    const bounds = selectBounds(job)
    if (isolated) setView(fitAlone())
    else if (fitRequest.target === 'job' && bounds) setView(fitJob(size, bounds, corner))
    else setView(fitMat(size, rollWidthMm, bounds, corner))
    autoFit.current = true
    // Editing the job must not move the view, so `job` is left out on purpose.
  }, [size, fitRequest, rollWidthMm, corner])

  // Another origin corner turns the mat around, even after the user moved the view.
  const shownCorner = useRef(corner)
  useLayoutEffect(() => {
    if (shownCorner.current === corner || size.width === 0) return
    shownCorner.current = corner
    setView(isolated ? fitAlone() : fitMat(size, rollWidthMm, selectBounds(job), corner))
  }, [corner, size, rollWidthMm, job])

  const localPoint = (event: { clientX: number; clientY: number }): Point => {
    const box = svg.current!.getBoundingClientRect()
    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  // React attaches wheel listeners as passive, which cannot stop the page zooming.
  useEffect(() => {
    const element = svg.current!
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1
      const delta = Math.max(-240, Math.min(240, event.deltaY * unit))
      const box = element.getBoundingClientRect()
      const at = { x: event.clientX - box.left, y: event.clientY - box.top }
      autoFit.current = false
      setView((v) => v && zoomAt(v, at, Math.exp(-delta * (event.ctrlKey ? 0.008 : 0.0018))))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.code !== 'Space') return
      const target = event.target
      const typing =
        isTyping(target) || (target instanceof Element && target.closest('[role="dialog"]'))
      if (event.type === 'keydown' && (!hovering.current || typing)) return
      if (event.type === 'keydown' || spaceHeld) event.preventDefault()
      setSpaceHeld(event.type === 'keydown')
    }
    const release = () => setSpaceHeld(false)
    window.addEventListener('keydown', onKey)
    window.addEventListener('keyup', onKey)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', release)
    }
  }, [spaceHeld])

  const activeRecipe = draft?.recipe ?? recipe
  const shownArtwork = draft?.artwork ?? artwork.polylines
  const layout = useMemo(() => {
    const { transform } = activeRecipe
    if (isolated) return layoutAlone(shownArtwork, middle, { transform, corner })
    if (!draft) return job.layout
    if (!nested) return layoutJob(shownArtwork, activeRecipe, { corner })
    // Nesting again on every move would be slow, so slide the packed job instead.
    const dx = activeRecipe.placement.xMm - recipe.placement.xMm
    const dy = activeRecipe.placement.yMm - recipe.placement.yMm
    const polylines = translatePolylines(job.layout.polylines, dx, dy)
    return { ...job.layout, polylines, bounds: computeBounds(polylines) }
  }, [shownArtwork, activeRecipe, draft, job, corner, recipe, nested, isolated, middle])
  // The first copy carries the transform handles. A nested job moves as one, and its copies have no common corner to scale from.
  const activeBox = nested && !isolated ? layout.bounds : layout.firstCopy
  const outlines = useMemo(
    () => (draft || isolated ? drawOutlines(layout.polylines) : ''),
    [draft, isolated, layout],
  )
  const selectedPath = useMemo(() => {
    const chosen = new Set(selection)
    return drawOutlines(layout.polylines.filter((line) => line.id && chosen.has(line.id)))
  }, [layout, selection])
  const draftFits = isolated || !layout.bounds || layout.bounds.maxX <= rollWidthMm

  const editable = transformTool && !simulating
  const orientation = useMemo(
    () => ({ transform: activeRecipe.transform, corner }),
    [activeRecipe.transform, corner],
  )
  /** The middle of the first copy's artwork, or null when shapes cannot be placed by hand. */
  const firstMiddle = useMemo(
    () => (isolated ? { x: 0, y: 0 } : middleOnMat(shownArtwork, middle, layout, orientation)),
    [isolated, shownArtwork, middle, layout, orientation],
  )
  const middleOf = (copy: Copy): Point | null => {
    if (!firstMiddle || isolated || !layout.firstCopy) return firstMiddle
    const offset = copyOffset(activeRecipe, layout.firstCopy, copy)
    return { x: firstMiddle.x + offset.x, y: firstMiddle.y + offset.y }
  }
  const copyAt = (p: Point): Copy =>
    isolated || nested || !layout.firstCopy ? FIRST_COPY : copyNear(activeRecipe, layout.firstCopy, p)

  /** The selected shape as it is being changed. */
  const shownShape = shape && (activeRecipe.edits.find(({ id }) => id === shape.id) as ShapeEdit)
  const shapeMiddle = shownShape && editable ? middleOf(activeCopy) : null
  /** Shapes that a later edit used up, drawn so that they can still be moved. */
  const ghosts = useMemo(() => {
    if (!firstMiddle || picked.length !== 1) return ''
    const cut = new Set(shownArtwork.map((line) => line.id))
    const used = shapesWithin(activeRecipe.edits, picked[0]!).filter(({ id }) => !cut.has(id))
    const lines = used.map((edit) =>
      drawShape(edit, middle, orientation.transform, 0.02 / orientation.transform.scaleX),
    )
    const at = orientPoint(middle, orientation)
    const offset = isolated || !layout.firstCopy ? { x: 0, y: 0 } : copyOffset(activeRecipe, layout.firstCopy, activeCopy)
    return drawOutlines(
      translatePolylines(
        orientArtwork(lines, orientation),
        firstMiddle.x + offset.x - at.x,
        firstMiddle.y + offset.y - at.y,
      ),
    )
  }, [firstMiddle, picked, shownArtwork, activeRecipe, orientation, middle, isolated, layout, activeCopy])

  /** The shape a press would drag, when it is not on the selected one. */
  const shapeUnder = (p: Point): { edit: ShapeEdit; copy: Copy } | null => {
    if (!firstMiddle || !view) return null
    const hit = pathAt(layout.polylines, p, PICK_PX / view.scale)
    const edit = recipe.edits.find(({ id }) => id === hit?.id)
    return edit?.type === 'shape' ? { edit, copy: copyAt(p) } : null
  }

  const angleFrom = (center: Point, p: Point) => Math.atan2(p.y - center.y, p.x - center.x)

  const startGesture = (event: PointerEvent<SVGSVGElement>) => {
    if (!view || gesture.current || event.button > 1) return
    const at = localPoint(event)
    const mat = toMat(view, at)
    const attribute = (name: string) =>
      (event.target as Element).closest(`[${name}]`)?.getAttribute(name) ?? null
    const handle = attribute('data-handle')
    const grip = attribute('data-grip')
    let next: Gesture = { kind: 'pan', from: at }
    const working = event.button === 0 && !spaceHeld && editable
    press.current = working && !handle && (!grip || grip === 'move') ? at : null
    if (working && grip && shape && shapeMiddle) {
      const grabbed = { edit: shape, recipe, copy: activeCopy }
      if (grip === 'turn') {
        const center = toScreen(view, gripPoint(shape, orientation, shapeMiddle, { x: 0, y: 0 }))
        next = { kind: 'turn-shape', center, startAngle: angleFrom(center, at), ...grabbed }
      } else if (grip === 'move') next = { kind: 'move-shape', from: mat, ...grabbed }
      else next = { kind: 'resize-shape', from: mat, grip: GRIPS[Number(grip)]!, ...grabbed }
    } else if (working && activeBox) {
      const under = handle ? null : shapeUnder(mat)
      if (handle === 'rotate') {
        const center = toScreen(view, {
          x: (activeBox.minX + activeBox.maxX) / 2,
          y: (activeBox.minY + activeBox.maxY) / 2,
        })
        next = { kind: 'rotate', center, startAngle: angleFrom(center, at), box: activeBox, recipe }
      } else if (handle) {
        next = { kind: 'scale', corner: CORNERS[Number(handle)]!, box: activeBox, recipe }
      } else if (under) {
        next = { kind: 'move-shape', from: mat, recipe, ...under }
      } else if (!isolated && layout.bounds && inside(layout.bounds, mat, 6 / view.scale)) {
        next = { kind: 'move', from: mat, recipe }
      }
    }
    // Stops the browser's middle-click scrolling.
    if (event.button === 1) event.preventDefault()
    gesture.current = next
    setActiveGesture(next.kind)
    svg.current!.setPointerCapture(event.pointerId)
  }

  /** The artwork with one shape changed, and the rest of it still in the same place. */
  const draftShape = (from: CutRecipe, edit: ShapeEdit, copy: Copy): Draft => {
    const edited = patchRecipe(from, updateEdit(from, edit))
    const { polylines } = editArtwork(source, edited)
    return {
      artwork: polylines,
      recipe: nested ? edited : holdStill(edited, artwork.polylines, polylines, corner, copy),
    }
  }

  const continueGesture = (event: PointerEvent<SVGSVGElement>) => {
    if (!view) return
    const at = localPoint(event)
    const mat = toMat(view, at)
    // On its own, a copy is measured from its middle, with right and up positive.
    cursor.set({ at: isolated ? { x: mat.x * view.dirX, y: -mat.y * view.dirY } : mat })
    const g = gesture.current
    if (!g) return
    if (press.current) {
      if (distance(press.current, at) < CLICK_PX) return
      press.current = null
      if (g.kind === 'move-shape') {
        setActiveCopy(g.copy)
        if (shape?.id !== g.edit.id) studio.set({ selection: [g.edit.id] })
      }
    }
    const change = (next: CutRecipe) => setDraft({ recipe: next, artwork: artwork.polylines })
    const degreesFrom = (from: { center: Point; startAngle: number }) =>
      ((angleFrom(from.center, at) - from.startAngle) * 180) / Math.PI
    const snap = event.shiftKey ? 15 : 0
    switch (g.kind) {
      case 'pan': {
        autoFit.current = false
        // Step by step, so the wheel can zoom during a pan.
        const dx = at.x - g.from.x
        const dy = at.y - g.from.y
        g.from = at
        setView((v) => v && { ...v, originX: v.originX + dx, originY: v.originY + dy })
        break
      }
      case 'move':
        change(moveBy(g.recipe, mat.x - g.from.x, mat.y - g.from.y))
        break
      case 'scale':
        change(scaleFromCorner(g.recipe, g.box, g.corner, mat))
        break
      case 'rotate':
        change(rotateBy(g.recipe, artwork.polylines, g.box, degreesFrom(g), snap))
        break
      case 'move-shape':
      case 'resize-shape': {
        const by = { x: mat.x - g.from.x, y: mat.y - g.from.y }
        const edit =
          g.kind === 'move-shape'
            ? moveShape(g.edit, orientation, by)
            : resizeShape(g.edit, orientation, g.grip, by, event.shiftKey)
        setDraft(draftShape(g.recipe, edit, g.copy))
        break
      }
      case 'turn-shape':
        setDraft(draftShape(g.recipe, turnShape(g.edit, g.recipe.transform, degreesFrom(g), snap), g.copy))
    }
  }

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const clicked = press.current
    press.current = null
    endGesture(true)
    if (!clicked || !view) return
    const p = toMat(view, clicked)
    const id = pathAt(layout.polylines, p, PICK_PX / view.scale)?.id ?? null
    const toggle = event.shiftKey || event.ctrlKey || event.metaKey
    const copy = copyAt(p)
    const at = middleOf(copy)
    // With a combined path selected, a click reaches the shapes it was made with, which show as ghosts.
    const parts = !toggle && !shape && picked.length === 1 ? shapesWithin(recipe.edits, picked[0]!) : []
    const part = at && parts.find((edit) => shapeContains(edit, orientation, at, p))
    setActiveCopy(copy)
    pickPath(id, toggle)
    if (part) studio.set({ selection: [part.id] })
  }

  const endGesture = (commit: boolean) => {
    const g = gesture.current
    gesture.current = null
    setActiveGesture(null)
    setDraft(null)
    if (!commit || !draft || !g || g.kind === 'pan') return
    const changes = ({ transform, placement, edits }: CutRecipe) => ({ transform, placement, edits })
    const next = changes(draft.recipe)
    if (JSON.stringify(next) !== JSON.stringify(changes(g.recipe))) editRecipe(GESTURE_LABEL[g.kind], next)
  }

  const openMenu = (event: MouseEvent<SVGSVGElement>) => {
    event.preventDefault()
    // A long press or Ctrl-click has already begun a gesture.
    press.current = null
    endGesture(false)
    if (!view) return
    const { pointerType } = event.nativeEvent as globalThis.PointerEvent
    if (pointerType === '') {
      // Opened with the keyboard, so there is no pointer position to use.
      const box = event.currentTarget.getBoundingClientRect()
      setMenu({ x: box.left + box.width / 2, y: box.top + box.height / 3, place: null })
      return
    }
    const p = toMat(view, localPoint(event))
    const copy = copyAt(p)
    if (editable) {
      const own = shape && middleOf(activeCopy)
      const id = pathAt(layout.polylines, p, PICK_PX / view.scale)?.id
      const keep = (own && shapeContains(shape, orientation, own, p)) || (id && picked.includes(id))
      if (!keep) {
        setActiveCopy(copy)
        pickPath(id ?? null, false)
      }
    }
    const at = middleOf(copy)
    setMenu({ x: event.clientX, y: event.clientY, place: at && shapePosition(p, orientation, at) })
  }

  const closeMenu = () => {
    setMenu(null)
    // Keep the arrow and Delete keys working on what was just selected.
    svg.current?.focus({ preventScroll: true })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && gesture.current) {
      endGesture(false)
      return
    }
    if (!editable || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (!gesture.current && removeSelectedEdits()) event.preventDefault()
      return
    }
    const step = event.shiftKey ? 10 : 1
    const across = view ? view.dirX * step : 0
    const feed = view ? view.dirY * step : 0
    const move = {
      ArrowLeft: [-across, 0],
      ArrowRight: [across, 0],
      ArrowUp: [0, -feed],
      ArrowDown: [0, feed],
    }[event.key]
    if (!move) return
    event.preventDefault()
    const by = { x: move[0]!, y: move[1]! }
    if (shape && shapeMiddle) {
      const next = draftShape(recipe, moveShape(shape, orientation, by), activeCopy).recipe
      editRecipe('move shape', { edits: next.edits, placement: next.placement }, `nudge/${shape.id}`)
      return
    }
    if (isolated) return
    const { recipe: current } = studio.get().history.present
    const { placement } = moveBy(current, by.x, by.y)
    const { xMm, yMm } = current.placement
    if (placement.xMm === xMm && placement.yMm === yMm) return
    editRecipe('move', { placement }, 'nudge')
  }

  const outOfBounds = useMemo(
    () =>
      new Set(
        job.report.diagnostics.flatMap((d) =>
          d.code === 'out-of-bounds' && d.pathIndex !== undefined ? [d.pathIndex] : [],
        ),
      ),
    [job],
  )
  const drawing = useMemo(
    () => drawJob(job.timeline, (i) => (job.toolpath[i]?.role ?? 'artwork') !== 'artwork', outOfBounds),
    [job, outOfBounds],
  )

  const grabbing = activeGesture === 'pan' || activeGesture === 'move' || activeGesture === 'move-shape'
  const mouse = grabbing ? 'grabbing' : spaceHeld || !editable ? 'grab' : 'default'

  return (
    <div
      ref={frame}
      style={{ position: 'absolute', inset: 0 }}
      onPointerEnter={() => {
        hovering.current = true
      }}
      onPointerLeave={() => {
        hovering.current = false
        cursor.set({ at: null })
      }}
    >
      <svg
        ref={svg}
        className="mat-svg"
        data-gesture={activeGesture ?? undefined}
        style={{ cursor: mouse }}
        tabIndex={0}
        role="group"
        aria-label={
          isolated
            ? 'One copy of the artwork. Click a path to select it. Arrow keys move the selected shape by 1 mm, or 10 mm with Shift.'
            : 'Cutting mat. Arrow keys move the artwork, or the selected shape, by 1 mm, or 10 mm with Shift. Click a path to select it.'
        }
        onPointerDown={startGesture}
        onPointerMove={continueGesture}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null
          endGesture(false)
        }}
        onKeyDown={onKeyDown}
        onContextMenu={openMenu}
      >
        {view && (
          <>
            {isolated ? (
              <Backdrop view={view} size={size} />
            ) : (
              <Sheet view={view} size={size} rollWidthMm={rollWidthMm} feedMm={sheetLength(recipe, maxFeedMm)} />
            )}
            <g transform={matTransform(view)} className={simulating ? 'job simulating' : 'job'}>
              {draft || isolated ? (
                <path className={draftFits ? 'cut' : 'oob'} d={outlines} />
              ) : (
                <>
                  {showTravel && !simulating && <path className="travel" d={drawing.travel} />}
                  <path className="weed" d={drawing.weed} />
                  <path className="cut" d={drawing.cut} />
                  <path className="oob" d={drawing.outOfBounds} />
                </>
              )}
              {!simulating && <path className="picked" d={selectedPath} />}
              {editable && <path className="ghost" d={ghosts} />}
            </g>
            {simulating && <Progress view={view} timeline={job.timeline} showTravel={showTravel} />}
            {showOrder && !draft && !isolated && <OrderBadges view={view} size={size} starts={drawing.starts} />}
            {editable && !isolated && activeBox && layout.bounds && (
              <Selection
                view={view}
                job={layout.bounds}
                box={activeBox}
                handles={!nested && !shapeMiddle}
                label={
                  draft && !shapeMiddle
                    ? describeDraft(activeGesture, activeRecipe, activeBox)
                    : null
                }
              />
            )}
            {shownShape && shapeMiddle && (
              <ShapeHandles
                view={view}
                edit={shownShape}
                orientation={orientation}
                middle={shapeMiddle}
                gesture={draft ? activeGesture : null}
              />
            )}
            {isolated ? <Middle view={view} /> : <Origin view={view} corner={corner} />}
            <Rulers view={view} size={size} upright={isolated} />
          </>
        )}
      </svg>
      <MatMenu request={menu} onClose={closeMenu} />
      {isolated && (
        <div className="stage-banner calm" role="status">
          <IconBoxMultiple1 size={18} color="var(--cut)" aria-hidden />
          <span>
            {copyCount(recipe) > 1
              ? `Editing one copy. The job still has all ${copyCount(recipe)}.`
              : 'Showing only the artwork.'}
          </span>
          <Button size="compact-xs" onClick={() => setIsolated(false)}>
            Show whole job
          </Button>
        </div>
      )}
      {outOfBounds.size > 0 && !draft && !isolated && (
        <div className="stage-banner" role="status">
          <IconAlertTriangle size={18} color="var(--oob)" aria-hidden />
          <span>
            {plural(outOfBounds.size, 'path runs', 'paths run')} outside the cutting area.
          </span>
          <Button
            size="compact-xs"
            variant="default"
            onClick={() => studio.set({ inspectorOpen: true, inspectorTab: 'diagnostics' })}
          >
            Details
          </Button>
        </div>
      )}
    </div>
  )
}

const selectBounds = (job: StudioJob): Bounds | null => job.report.toolpathBounds

const matTransform = ({ scale, dirX, dirY, originX, originY }: View) =>
  `matrix(${dirX * scale} 0 0 ${dirY * scale} ${originX} ${originY})`

function drawOutlines(lines: readonly Polyline[]): string {
  return lines
    .map((line) => {
      const points = line.points.map((p) => `${p.x.toFixed(3)} ${p.y.toFixed(3)}`)
      return `M${points.join('L')}${line.closed ? 'Z' : ''}`
    })
    .join('')
}

/** How far the material reaches along the feed, or null for a roll. */
function sheetLength({ nest }: CutRecipe, maxFeedMm: number | null): number | null {
  const length = Math.min((nest.enabled && nest.sheetLengthMm) || Infinity, maxFeedMm ?? Infinity)
  return length === Infinity ? null : length
}

function describeDraft(kind: Gesture['kind'] | null, recipe: CutRecipe, box: Bounds): string {
  if (kind === 'rotate') return `${recipe.transform.rotateDeg.toFixed(1)}°`
  if (kind === 'scale') return formatSize(box)
  return `X ${recipe.placement.xMm.toFixed(1)}  Y ${recipe.placement.yMm.toFixed(1)}`
}

function visibleRange(view: View, size: Size) {
  const a = toMat(view, { x: size.width - RULER_PX, y: size.height - RULER_PX })
  const b = toMat(view, { x: 0, y: 0 })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

function Sheet({
  view,
  size,
  rollWidthMm,
  feedMm,
}: {
  view: View
  size: Size
  rollWidthMm: number
  feedMm: number | null
}) {
  const range = visibleRange(view, size)
  // A roll runs on past the edge of the screen.
  const far = toScreen(view, { x: rollWidthMm, y: feedMm ?? range.maxY + 10 / view.scale })
  const left = Math.max(-2, Math.min(far.x, view.originX))
  const right = Math.min(size.width + 2, Math.max(far.x, view.originX))
  const top = Math.max(-2, Math.min(far.y, view.originY))
  const bottom = Math.min(size.height + 2, Math.max(far.y, view.originY))
  if (right <= left || bottom <= top) return null

  const covered = {
    minX: Math.max(0, range.minX),
    minY: Math.max(0, range.minY),
    maxX: Math.min(rollWidthMm, range.maxX),
    maxY: Math.min(feedMm ?? Infinity, range.maxY),
  }
  return (
    <g>
      <rect className="mat-sheet" x={left} y={top} width={right - left} height={bottom - top} />
      <GridLines view={view} range={covered} box={{ left, top, right, bottom }} />
      <path className="mat-edge" fill="none" d={`M${left} ${top}V${bottom}H${right}V${top}Z`} />
    </g>
  )
}

function GridLines({
  view,
  range,
  box: { left, top, right, bottom },
}: {
  view: View
  /** The part of the mat to rule, in millimetres. */
  range: ReturnType<typeof visibleRange>
  /** The same part, in pixels. */
  box: { left: number; top: number; right: number; bottom: number }
}) {
  const { major, minor } = rulerStep(view.scale)
  const lines = (step: number) =>
    [
      ...ticks(range.minX, range.maxX, step).map((x) => `M${toScreen(view, { x, y: 0 }).x} ${top}V${bottom}`),
      ...ticks(range.minY, range.maxY, step).map((y) => `M${left} ${toScreen(view, { x: 0, y }).y}H${right}`),
    ].join('')
  return (
    <>
      <path className="grid-minor" d={lines(minor)} />
      <path className="grid-major" d={lines(major)} />
    </>
  )
}

/** Endless paper behind a copy shown on its own, so that it does not look placed on the roll. */
function Backdrop({ view, size }: { view: View; size: Size }) {
  const box = { left: 0, top: 0, right: size.width, bottom: size.height }
  return (
    <g>
      <rect className="mat-sheet" width={size.width} height={size.height} />
      <GridLines view={view} range={visibleRange(view, size)} box={box} />
    </g>
  )
}

/** Marks the middle of the artwork, which shapes are measured from. */
function Middle({ view: { originX: x, originY: y } }: { view: View }) {
  return <path className="middle" d={`M${x - 7} ${y}H${x + 7}M${x} ${y - 7}V${y + 7}`} pointerEvents="none" />
}

function Rulers({
  view,
  size,
  upright,
}: {
  view: View
  size: Size
  /** Count right and up from zero, instead of along the machine's axes. */
  upright: boolean
}) {
  const right = size.width - RULER_PX
  const bottom = size.height - RULER_PX
  if (right <= 0 || bottom <= 0) return null
  const range = visibleRange(view, size)
  const { major, minor } = rulerStep(view.scale)
  const label = (value: number) => String(Number(value.toFixed(3)))
  const signX = upright ? view.dirX : 1
  const signY = upright ? -view.dirY : 1
  const screenX = (x: number) => toScreen(view, { x, y: 0 }).x
  const screenY = (y: number) => toScreen(view, { x: 0, y }).y
  return (
    <g aria-hidden pointerEvents="none">
      <rect className="ruler" x={0} y={bottom} width={size.width} height={RULER_PX} />
      <rect className="ruler" x={right} y={0} width={RULER_PX} height={size.height} />
      <path className="ruler-line" d={`M0 ${bottom}H${right}V0`} />
      <path
        className="ruler-tick"
        d={[
          ...ticks(range.minX, range.maxX, minor).map((x) => `M${screenX(x)} ${bottom}v4`),
          ...ticks(range.minX, range.maxX, major).map((x) => `M${screenX(x)} ${bottom}v8`),
          ...ticks(range.minY, range.maxY, minor).map((y) => `M${right} ${screenY(y)}h4`),
          ...ticks(range.minY, range.maxY, major).map((y) => `M${right} ${screenY(y)}h8`),
        ].join('')}
      />
      {ticks(range.minX, range.maxX, major).map((x) => (
        <text key={x} x={screenX(x)} y={size.height - 5} textAnchor="middle">
          {label(x * signX)}
        </text>
      ))}
      {ticks(range.minY, range.maxY, major).map((y) => (
        <text
          key={y}
          transform={`translate(${size.width - 5} ${screenY(y)}) rotate(-90)`}
          textAnchor="middle"
        >
          {label(y * signY)}
        </text>
      ))}
      <rect className="ruler" x={right + 1} y={bottom + 1} width={RULER_PX} height={RULER_PX} />
      <text x={right + RULER_PX / 2} y={size.height - 8} textAnchor="middle">
        mm
      </text>
    </g>
  )
}

const CORNER_NAMES: Record<OriginCorner, string> = {
  'front-right': 'Front right',
  'front-left': 'Front left',
  'back-right': 'Back right',
  'back-left': 'Back left',
}

function Origin({ view, corner }: { view: View; corner: OriginCorner }) {
  const { originX: x, originY: y } = view
  return (
    <g pointerEvents="none">
      <circle className="origin" cx={x} cy={y} r={6} />
      <path className="origin" d={`M${x - 14} ${y}H${x + 14}M${x} ${y - 14}V${y + 14}`} />
      <text
        className="origin-label"
        x={x + 12 * view.dirX}
        y={view.dirY < 0 ? y + 28 : y - 18}
        textAnchor={view.dirX < 0 ? 'end' : 'start'}
      >
        {CORNER_NAMES[corner]} (0, 0)
      </text>
    </g>
  )
}

function Selection({
  view,
  job,
  box,
  handles,
  label,
}: {
  view: View
  job: Bounds
  box: Bounds
  /** Show the scale and rotate handles. */
  handles: boolean
  label: string | null
}) {
  const rect = (b: Bounds) => {
    const one = toScreen(view, { x: b.minX, y: b.minY })
    const other = toScreen(view, { x: b.maxX, y: b.maxY })
    return {
      x: Math.min(one.x, other.x),
      y: Math.min(one.y, other.y),
      width: b.width * view.scale,
      height: b.height * view.scale,
    }
  }
  const outline = rect(job)
  const active = rect(box)
  const middle = active.x + active.width / 2
  const knobY = active.y - 24
  return (
    <g>
      <rect className="selection" {...outline} fill="transparent" style={{ cursor: 'move' }} />
      <rect className="selection" {...active} pointerEvents="none" />
      {handles && (
        <path className="selection" d={`M${middle} ${active.y}V${knobY}`} pointerEvents="none" />
      )}
      {handles && <g data-handle="rotate" style={{ cursor: 'grab' }}>
        <title>Rotate. Hold Shift for 15° steps.</title>
        <circle className="handle-target" cx={middle} cy={knobY} r={14} />
        <circle className="handle" cx={middle} cy={knobY} r={5} />
      </g>}
      {handles && CORNERS.map((corner, i) => {
        const at = toScreen(view, cornerPoint(box, corner))
        return (
          <g
            key={i}
            data-handle={i}
            style={{ cursor: (corner.x === corner.y) === (view.dirX === view.dirY) ? 'nwse-resize' : 'nesw-resize' }}
          >
            <rect className="handle-target" x={at.x - 12} y={at.y - 12} width={24} height={24} />
            <rect className="handle" x={at.x - 4.5} y={at.y - 4.5} width={9} height={9} />
          </g>
        )
      })}
      {label && (
        <text className="origin-label" x={middle} y={knobY - 14} textAnchor="middle">
          {label}
        </text>
      )}
    </g>
  )
}

const BADGE_SPACING_PX = 20

/** Numbers each path. Badges that would overlap an earlier one are left out. */
const OrderBadges = memo(function OrderBadges({
  view,
  size,
  starts,
}: {
  view: View
  size: Size
  starts: readonly Point[]
}) {
  const placed = new Map<string, Point>()
  const shown: { order: number; at: Point }[] = []
  starts.forEach((start, i) => {
    const at = toScreen(view, start)
    if (at.x < 0 || at.y < 0 || at.x > size.width || at.y > size.height) return
    const column = Math.floor(at.x / BADGE_SPACING_PX)
    const row = Math.floor(at.y / BADGE_SPACING_PX)
    for (let c = column - 1; c <= column + 1; c++) {
      for (let r = row - 1; r <= row + 1; r++) {
        const other = placed.get(`${c},${r}`)
        if (other && distance(other, at) < BADGE_SPACING_PX) return
      }
    }
    placed.set(`${column},${row}`, at)
    shown.push({ order: i + 1, at })
  })
  return (
    <g pointerEvents="none">
      {shown.map(({ order, at }) => {
        const width = 12 + 5.5 * (String(order).length - 1)
        return (
          <g key={order} className="badge">
            <rect x={at.x - width / 2 - 1} y={at.y - 7} width={width + 2} height={14} rx={7} />
            <text x={at.x} y={at.y + 3.2}>
              {order}
            </text>
          </g>
        )
      })}
    </g>
  )
})

function Progress({
  view,
  timeline,
  showTravel,
}: {
  view: View
  timeline: Timeline
  showTravel: boolean
}) {
  const seconds = usePlayback((p) => p.seconds)
  const drawing = useMemo(() => drawProgress(timeline), [timeline])
  const blade = bladeAt(timeline, seconds)
  const { stop } = blade
  const head = toScreen(view, blade)
  const last = toScreen(view, { x: timeline.x[stop]!, y: timeline.y[stop]! })
  return (
    <g className="sim" pointerEvents="none">
      <g transform={matTransform(view)}>
        {showTravel && (
          <path className="travel" d={drawing.travel.slice(0, drawing.travelEnd[stop])} />
        )}
        <path className="cut" d={drawing.cut.slice(0, drawing.cutEnd[stop])} />
      </g>
      {(blade.cutting || showTravel) && (
        <path
          className={blade.cutting ? 'cut' : 'travel'}
          d={`M${last.x} ${last.y}L${head.x} ${head.y}`}
        />
      )}
      <g className={blade.cutting ? 'blade down' : 'blade'}>
        <circle cx={head.x} cy={head.y} r={5} />
        <path d={`M${head.x - 16} ${head.y}h8M${head.x + 8} ${head.y}h8`} />
        <path d={`M${head.x} ${head.y - 16}v8M${head.x} ${head.y + 8}v8`} />
      </g>
    </g>
  )
}
