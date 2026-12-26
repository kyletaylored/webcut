/** The frame around the selected shape, with grips to resize it and a knob to turn it. */
import type { ShapeEdit } from '../core/edits'
import type { Point } from '../core/geometry'
import { formatSize } from './format'
import { GRIPS, gripPoint, type Grip, type Orientation } from './shapeMath'
import { toScreen, type View } from './viewMath'

const KNOB_PX = 24
/** Grips keep this far from the middle, so that there is room to drag a small shape. */
const MIN_HALF_PX = 17
/** Side grips need this much room between the corner grips. */
const MIN_SIDE_PX = 24
const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const

const mm = (value: number) => Number(value.toFixed(1))

function describe(edit: ShapeEdit, gesture: string): string {
  if (gesture === 'turn-shape') return `${mm(edit.rotateDeg)}°`
  if (gesture === 'resize-shape') return formatSize({ width: edit.widthMm, height: edit.heightMm })
  const across = `${Math.abs(mm(edit.rightMm))} ${edit.rightMm < 0 ? 'left' : 'right'}`
  return `${across}, ${Math.abs(mm(edit.upMm))} ${edit.upMm < 0 ? 'down' : 'up'}`
}

export function ShapeHandles({
  view,
  edit,
  orientation,
  middle,
  gesture,
}: {
  view: View
  edit: ShapeEdit
  orientation: Orientation
  /** Where the middle of the artwork is on the mat. */
  middle: Point
  /** The drag in progress, to show what it changes. */
  gesture: string | null
}) {
  const place = (grip: Grip) => toScreen(view, gripPoint(edit, orientation, middle, grip))
  const center = place({ x: 0, y: 0 })
  /** One axis of the shape on screen: its direction, and how far out the grips are. */
  const axis = (end: Point) => {
    const length = Math.hypot(end.x - center.x, end.y - center.y)
    const reach = Math.max(MIN_HALF_PX, length)
    return { x: (end.x - center.x) / length, y: (end.y - center.y) / length, reach }
  }
  const across = axis(place({ x: 1, y: 0 }))
  const up = axis(place({ x: 0, y: 1 }))
  const at = (grip: Grip, extra = 0): Point => {
    const a = grip.x * across.reach
    const b = grip.y * (up.reach + extra)
    return { x: center.x + a * across.x + b * up.x, y: center.y + a * across.y + b * up.y }
  }
  const top = at({ x: 0, y: 1 })
  const knob = at({ x: 0, y: 1 }, KNOB_PX)
  const corners = GRIPS.filter((grip) => grip.x !== 0 && grip.y !== 0).map((grip) => at(grip))
  const frame = `M${corners.map((p) => `${p.x} ${p.y}`).join('L')}Z`
  const highest = Math.min(knob.y, ...corners.map((p) => p.y))
  const fits = (grip: Grip) =>
    (grip.x !== 0 || across.reach >= MIN_SIDE_PX) && (grip.y !== 0 || up.reach >= MIN_SIDE_PX)
  return (
    <g>
      <path
        className="selection shape"
        d={`${frame}M${top.x} ${top.y}L${knob.x} ${knob.y}`}
        pointerEvents="none"
      />
      {/* Lies over the shape, so that it can be dragged from anywhere inside. */}
      <path data-grip="move" d={frame} fill="transparent" style={{ cursor: 'move' }} />
      <g data-grip="turn" style={{ cursor: 'grab' }}>
        <title>Rotate. Hold Shift for 15° steps.</title>
        <circle className="handle-target" cx={knob.x} cy={knob.y} r={12} />
        <circle className="handle shape" cx={knob.x} cy={knob.y} r={5} />
      </g>
      {GRIPS.map((grip, i) => {
        if (!fits(grip)) return null
        const p = at(grip)
        // Screen y runs down, so 45° points to the bottom right.
        const eighth = Math.round(Math.atan2(p.y - center.y, p.x - center.x) / (Math.PI / 4))
        return (
          <g key={i} data-grip={i} style={{ cursor: CURSORS[((eighth % 4) + 4) % 4] }}>
            <title>Resize. Hold Shift to keep the proportions.</title>
            <rect className="handle-target" x={p.x - 9} y={p.y - 9} width={18} height={18} />
            <rect className="handle shape" x={p.x - 4} y={p.y - 4} width={8} height={8} />
          </g>
        )
      })}
      {gesture && (
        <text className="origin-label" x={center.x} y={highest - 12} textAnchor="middle">
          {describe(edit, gesture)}
        </text>
      )}
    </g>
  )
}
