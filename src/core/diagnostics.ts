/** Pre-flight checks. Errors should block cutting; warnings should not. */
import { axesMirrorOutput, compileHpgl } from '../drivers/hpgl'
import { computeBounds, distance, tracePoints, type Bounds, type Polyline } from './geometry'
import type { MachineProfile } from './recipe'

export type DiagnosticCode =
  | 'empty-job'
  | 'non-finite'
  | 'out-of-bounds'
  | 'open-path'
  | 'micro-segment'
  | 'mirrored-axes'
  | 'nest-overflow'
  | 'uncut-layer'
  | 'empty-pass'
  | 'mixed-mirror'
  | 'no-blade-alignment'

export interface Diagnostic {
  readonly code: DiagnosticCode
  readonly severity: 'error' | 'warning'
  readonly message: string
  /** Index into `design`, or into `toolpath` for out-of-bounds and non-finite. */
  readonly pathIndex?: number
}

export interface DiagnosticsInput {
  /** Laid-out paths before blade compensation, used for shape checks. */
  readonly design: readonly Polyline[]
  /** Paths as the machine will move, used for bounds and size. */
  readonly toolpath: readonly Polyline[]
  readonly profile: MachineProfile
  /** Width of the loaded roll, when it is narrower than the machine can cut. */
  readonly rollWidthMm?: number
  readonly microSegmentMm?: number
  /** Findings from earlier steps, listed first. */
  readonly notes?: readonly Diagnostic[]
}

export interface DiagnosticsReport {
  readonly diagnostics: readonly Diagnostic[]
  readonly hasErrors: boolean
  /** Leaves out blade alignment cuts. */
  readonly toolpathBounds: Bounds | null
  /** Null when the job has coordinates that cannot be compiled. */
  readonly estimatedBytes: number | null
  /** Lower bound: transmission and pacing only, not cutting speed. */
  readonly estimatedStreamSeconds: number | null
}

/** Allows for floating-point noise when a path lies exactly on a limit. */
const BOUNDS_EPSILON_MM = 1e-6

function isFinitePath(line: Polyline): boolean {
  return line.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))
}

/** Size of the compiled job, measured by compiling it. */
export function estimateHpglBytes(toolpath: readonly Polyline[], profile: MachineProfile): number {
  return compileHpgl(toolpath, profile).byteLength
}

/** Bits on the wire for each byte: start, data, parity and stop. */
export function bitsPerByte(
  serial: Pick<MachineProfile['serial'], 'dataBits' | 'parity' | 'stopBits'>,
): number {
  return 1 + serial.dataBits + (serial.parity === 'none' ? 0 : 1) + serial.stopBits
}

export function estimateStreamSeconds(
  bytes: number,
  profile: Pick<MachineProfile, 'serial' | 'streaming'>,
): number {
  const { serial, streaming } = profile
  const chunks = Math.ceil(bytes / streaming.chunkSizeBytes)
  const pauses = Math.max(0, chunks - 1)
  return (bytes * bitsPerByte(serial)) / serial.baudRate + (pauses * streaming.interChunkDelayMs) / 1000
}

/** Sides are named as seen from the front of the machine. */
function overshoot(line: Polyline, profile: MachineProfile, rollWidthMm: number): string[] {
  const b = computeBounds([line])
  if (!b) return []
  const { corner } = profile.origin
  const { x, y } = profile.origin.offsetMm
  const [near, far] = corner.endsWith('right') ? ['right', 'left'] : ['left', 'right']
  const [start, end] = corner.startsWith('front') ? ['front', 'back'] : ['back', 'front']
  const { cuttingWidthMm, maxFeedMm } = profile.media
  const width = Math.min(cuttingWidthMm, rollWidthMm)
  const sides: [string, number][] = [
    [near!, -(b.minX + x)],
    [far!, b.maxX + x - width],
    [start!, -(b.minY + y)],
  ]
  if (maxFeedMm !== null) sides.push([end!, b.maxY + y - maxFeedMm])
  return sides
    .filter(([, by]) => by > BOUNDS_EPSILON_MM)
    .map(([side, by]) => `${side} edge by ${by.toFixed(2)} mm`)
}

export function runDiagnostics(input: DiagnosticsInput): DiagnosticsReport {
  const { design, toolpath, profile, rollWidthMm = Infinity, microSegmentMm = 0.05 } = input
  const diagnostics: Diagnostic[] = [...(input.notes ?? [])]

  if (!toolpath.some((line) => line.points.length > 1)) {
    diagnostics.push({ code: 'empty-job', severity: 'error', message: 'There is nothing to cut.' })
  }
  if (axesMirrorOutput(profile.axes, profile.origin.corner)) {
    diagnostics.push({
      code: 'mirrored-axes',
      severity: 'warning',
      message: 'This machine profile\'s axis settings cut a mirror image of the layout.',
    })
  }

  toolpath.forEach((line, pathIndex) => {
    if (!isFinitePath(line)) {
      diagnostics.push({
        code: 'non-finite',
        severity: 'error',
        message: `Path ${pathIndex + 1} has invalid coordinates.`,
        pathIndex,
      })
      return
    }
    const sides = overshoot(line, profile, rollWidthMm)
    if (sides.length > 0) {
      diagnostics.push({
        code: 'out-of-bounds',
        severity: 'error',
        message: `Path ${pathIndex + 1} passes the ${sides.join(' and the ')}.`,
        pathIndex,
      })
    }
  })

  design.forEach((line, pathIndex) => {
    // Weeding lines are open on purpose.
    if (!line.closed && line.role === 'artwork') {
      diagnostics.push({
        code: 'open-path',
        severity: 'warning',
        message: `Path ${pathIndex + 1} is not closed, so its shape will not lift out cleanly.`,
        pathIndex,
      })
    }
    const points = tracePoints(line)
    let count = 0
    for (let i = 1; i < points.length; i++) {
      if (distance(points[i - 1]!, points[i]!) < microSegmentMm) count++
    }
    if (count > 0) {
      diagnostics.push({
        code: 'micro-segment',
        severity: 'warning',
        message: `Path ${pathIndex + 1} has ${count} segment${count === 1 ? '' : 's'} shorter than ${microSegmentMm} mm.`,
        pathIndex,
      })
    }
  })

  const estimatedBytes = toolpath.every(isFinitePath) ? estimateHpglBytes(toolpath, profile) : null
  return {
    diagnostics,
    hasErrors: diagnostics.some((d) => d.severity === 'error'),
    toolpathBounds: computeBounds(toolpath.filter((line) => line.role !== 'align')),
    estimatedBytes,
    estimatedStreamSeconds:
      estimatedBytes === null ? null : estimateStreamSeconds(estimatedBytes, profile),
  }
}
