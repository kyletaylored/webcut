import { Button } from '@mantine/core'
import { IconAlertTriangle } from '@tabler/icons-react'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'
import { cursor, usePlayback } from '../app/simulation'
import {
  editRecipe,
  pickPath,
  selectRollWidth,
  studio,
  useArtwork,
  useJob,
  useProfile,
  useProject,
  useSelection,
  useStudio,
  type StudioJob,
} from '../app/store'
import {
  computeBounds,
  distance,
  translatePolylines,
  type Bounds,
  type Point,
  type Polyline,
} from '../core/geometry'
import { layoutJob } from '../core/layout'
import type { CutRecipe, OriginCorner } from '../core/recipe'
import { bladeAt, type Timeline } from '../core/simulate'
import { formatSize, plural } from './format'
import { pathAt } from './hitTest'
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

const GESTURE_LABEL = { move: 'move', scale: 'scale', rotate: 'rotate' } as const

/** Pointer travel below this is a click, not a drag. */
const CLICK_PX = 4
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
  const [draft, setDraft] = useState<CutRecipe | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const hovering = useRef(false)

  const { recipe } = project
  const nested = recipe.nest.enabled

  useLayoutEffect(() => {
    const element = frame.current!
    const measure = () => setSize({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const handledFit = useRef(-1)
  useLayoutEffect(() => {
    if (size.width === 0 || size.height === 0) return
    const requested = handledFit.current !== fitRequest.id
    if (!requested && !autoFit.current) return
    handledFit.current = fitRequest.id
    const bounds = selectBounds(job)
    if (fitRequest.target === 'job' && bounds) setView(fitJob(size, bounds, corner))
    else setView(fitMat(size, rollWidthMm, bounds, corner))
    autoFit.current = true
    // Editing the job must not move the view, so `job` is left out on purpose.
  }, [size, fitRequest, rollWidthMm, corner])

  // Another origin corner turns the mat around, even after the user moved the view.
  const shownCorner = useRef(corner)
  useLayoutEffect(() => {
    if (shownCorner.current === corner || size.width === 0) return
    shownCorner.current = corner
    setView(fitMat(size, rollWidthMm, selectBounds(job), corner))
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

  /** Bounds of the first copy, which carries the transform handles. */
  const activeRecipe = draft ?? recipe
  const layout = useMemo(() => {
    if (!draft) return job.layout
    if (!draft.nest.enabled) return layoutJob(artwork.polylines, draft, { corner })
    // Nesting again on every move would be slow, so slide the packed job instead.
    const dx = draft.placement.xMm - recipe.placement.xMm
    const dy = draft.placement.yMm - recipe.placement.yMm
    const polylines = translatePolylines(job.layout.polylines, dx, dy)
    return { ...job.layout, polylines, bounds: computeBounds(polylines) }
  }, [artwork, draft, job, corner, recipe])
  // A nested job moves as one, and its copies have no common corner to scale from.
  const activeBox = nested ? layout.bounds : layout.firstCopy
  const draftPath = useMemo(() => (draft ? drawOutlines(layout.polylines) : ''), [draft, layout])
  const selectedPath = useMemo(() => {
    const chosen = new Set(selection)
    return drawOutlines(layout.polylines.filter((line) => line.id && chosen.has(line.id)))
  }, [layout, selection])
  const draftFits = !layout.bounds || layout.bounds.maxX <= rollWidthMm

  const editable = transformTool && !simulating

  const startGesture = (event: PointerEvent<SVGSVGElement>) => {
    if (!view || gesture.current || event.button > 1) return
    const at = localPoint(event)
    const mat = toMat(view, at)
    const handle = (event.target as Element).closest('[data-handle]')?.getAttribute('data-handle')
    let next: Gesture = { kind: 'pan', from: at }
    press.current = event.button === 0 && !spaceHeld && editable && !handle ? at : null
    if (event.button === 0 && !spaceHeld && editable && activeBox) {
      if (handle === 'rotate') {
        const center = toScreen(view, {
          x: (activeBox.minX + activeBox.maxX) / 2,
          y: (activeBox.minY + activeBox.maxY) / 2,
        })
        const startAngle = Math.atan2(at.y - center.y, at.x - center.x)
        next = { kind: 'rotate', center, startAngle, box: activeBox, recipe }
      } else if (handle) {
        next = { kind: 'scale', corner: CORNERS[Number(handle)]!, box: activeBox, recipe }
      } else if (layout.bounds && inside(layout.bounds, mat, 6 / view.scale)) {
        next = { kind: 'move', from: mat, recipe }
      }
    }
    // Stops the browser's middle-click scrolling.
    if (event.button === 1) event.preventDefault()
    gesture.current = next
    setActiveGesture(next.kind)
    svg.current!.setPointerCapture(event.pointerId)
  }

  const continueGesture = (event: PointerEvent<SVGSVGElement>) => {
    if (!view) return
    const at = localPoint(event)
    const mat = toMat(view, at)
    cursor.set({ at: mat })
    const g = gesture.current
    if (!g) return
    if (press.current) {
      if (distance(press.current, at) < CLICK_PX) return
      press.current = null
    }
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
        setDraft(moveBy(g.recipe, mat.x - g.from.x, mat.y - g.from.y))
        break
      case 'scale':
        setDraft(scaleFromCorner(g.recipe, g.box, g.corner, mat))
        break
      case 'rotate': {
        const angle = Math.atan2(at.y - g.center.y, at.x - g.center.x)
        const degrees = ((angle - g.startAngle) * 180) / Math.PI
        setDraft(rotateBy(g.recipe, artwork.polylines, g.box, degrees, event.shiftKey ? 15 : 0))
      }
    }
  }

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const clicked = press.current
    press.current = null
    endGesture(true)
    if (!clicked || !view) return
    const hit = pathAt(layout.polylines, toMat(view, clicked), PICK_PX / view.scale)
    pickPath(hit?.id ?? null, event.shiftKey || event.ctrlKey || event.metaKey)
  }

  const endGesture = (commit: boolean) => {
    const g = gesture.current
    gesture.current = null
    setActiveGesture(null)
    setDraft(null)
    if (!commit || !draft || !g || g.kind === 'pan') return
    const { transform, placement } = draft
    const unchanged =
      JSON.stringify([transform, placement]) ===
      JSON.stringify([g.recipe.transform, g.recipe.placement])
    if (!unchanged) editRecipe(GESTURE_LABEL[g.kind], { transform, placement })
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && gesture.current) {
      endGesture(false)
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
    if (!move || !editable || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    const { recipe: current } = studio.get().history.present
    const { placement } = moveBy(current, move[0]!, move[1]!)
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

  const grabbing = activeGesture === 'pan' || activeGesture === 'move'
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
        aria-label="Cutting mat. Arrow keys move the artwork by 1 mm, or 10 mm with Shift. Click a path to select it."
        onPointerDown={startGesture}
        onPointerMove={continueGesture}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null
          endGesture(false)
        }}
        onKeyDown={onKeyDown}
      >
        {view && (
          <>
            <Sheet view={view} size={size} rollWidthMm={rollWidthMm} feedMm={sheetLength(recipe, maxFeedMm)} />
            <g transform={matTransform(view)} className={simulating ? 'job simulating' : 'job'}>
              {draft ? (
                <path className={draftFits ? 'cut' : 'oob'} d={draftPath} />
              ) : (
                <>
                  {showTravel && !simulating && <path className="travel" d={drawing.travel} />}
                  <path className="weed" d={drawing.weed} />
                  <path className="cut" d={drawing.cut} />
                  <path className="oob" d={drawing.outOfBounds} />
                </>
              )}
              {!simulating && <path className="picked" d={selectedPath} />}
            </g>
            {simulating && <Progress view={view} timeline={job.timeline} showTravel={showTravel} />}
            {showOrder && !draft && <OrderBadges view={view} size={size} starts={drawing.starts} />}
            {editable && activeBox && layout.bounds && (
              <Selection
                view={view}
                job={layout.bounds}
                box={activeBox}
                handles={!nested}
                label={
                  draft &&
                  describeDraft(activeGesture, activeRecipe, activeBox)
                }
              />
            )}
            <Origin view={view} corner={corner} />
            <Rulers view={view} size={size} />
          </>
        )}
      </svg>
      {outOfBounds.size > 0 && !draft && (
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

  const { major, minor } = rulerStep(view.scale)
  const lines = (step: number) => {
    const across = ticks(Math.max(0, range.minX), Math.min(rollWidthMm, range.maxX), step)
    const feed = ticks(Math.max(0, range.minY), Math.min(feedMm ?? Infinity, range.maxY), step)
    return [
      ...across.map((x) => `M${toScreen(view, { x, y: 0 }).x} ${top}V${bottom}`),
      ...feed.map((y) => `M${left} ${toScreen(view, { x: 0, y }).y}H${right}`),
    ].join('')
  }
  return (
    <g>
      <rect className="mat-sheet" x={left} y={top} width={right - left} height={bottom - top} />
      <path className="grid-minor" d={lines(minor)} />
      <path className="grid-major" d={lines(major)} />
      <path className="mat-edge" fill="none" d={`M${left} ${top}V${bottom}H${right}V${top}Z`} />
    </g>
  )
}

function Rulers({ view, size }: { view: View; size: Size }) {
  const right = size.width - RULER_PX
  const bottom = size.height - RULER_PX
  if (right <= 0 || bottom <= 0) return null
  const range = visibleRange(view, size)
  const { major, minor } = rulerStep(view.scale)
  const label = (value: number) => String(Number(value.toFixed(3)))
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
          {label(x)}
        </text>
      ))}
      {ticks(range.minY, range.maxY, major).map((y) => (
        <text
          key={y}
          transform={`translate(${size.width - 5} ${screenY(y)}) rotate(-90)`}
          textAnchor="middle"
        >
          {label(y)}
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
