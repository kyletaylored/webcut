import { describe, expect, it } from 'vitest'
import {
  estimateHpglBytes,
  estimateStreamSeconds,
  runDiagnostics,
} from '../core/diagnostics'
import type { Polyline } from '../core/geometry'
import type { MachineProfile } from '../core/recipe'
import { compileHpgl } from '../drivers/hpgl'
import { defaultProfile } from '../drivers/profiles'
import { open, square } from './helpers'

const check = (paths: Polyline[], profile: MachineProfile = defaultProfile) =>
  runDiagnostics({ design: paths, toolpath: paths, profile })
const codes = (paths: Polyline[], profile?: MachineProfile) =>
  check(paths, profile).diagnostics.map((d) => d.code)

describe('runDiagnostics', () => {
  it('passes a clean job', () => {
    const report = check([square(10, 1, 1)])
    expect(report.diagnostics).toEqual([])
    expect(report.hasErrors).toBe(false)
  })

  it('reports nothing to cut', () => {
    expect(codes([])).toEqual(['empty-job'])
  })

  it('accepts the exact edge and rejects anything past it', () => {
    expect(codes([square(800)])).toEqual([])
    const report = check([square(800.5)])
    expect(report.hasErrors).toBe(true)
    expect(report.diagnostics[0]).toMatchObject({
      code: 'out-of-bounds',
      message: 'Path 1 passes the left edge by 0.50 mm.',
    })
    expect(codes([square(10, -1, 0)])).toEqual(['out-of-bounds'])
    expect(codes([square(10, 0, -1)])).toEqual(['out-of-bounds'])
  })

  it('applies feed limits and the pointer offset', () => {
    const limited = { ...defaultProfile, media: { cuttingWidthMm: 800, maxFeedMm: 100 } }
    expect(codes([square(10, 0, 95)], limited)).toEqual(['out-of-bounds'])
    const shifted: MachineProfile = {
      ...defaultProfile,
      origin: { corner: 'front-right', alignment: 'laser', offsetMm: { x: -5, y: 0 } },
    }
    expect(codes([square(10, 1, 1)], shifted)).toEqual(['out-of-bounds'])
  })

  it('limits the job to a narrower roll', () => {
    const paths = [square(10, 495, 1)]
    const run = (rollWidthMm: number) =>
      runDiagnostics({ design: paths, toolpath: paths, profile: defaultProfile, rollWidthMm })
    expect(run(500).hasErrors).toBe(true)
    expect(run(600).hasErrors).toBe(false)
    expect(runDiagnostics({ design: paths, toolpath: paths, profile: defaultProfile, rollWidthMm: 5000 }).hasErrors).toBe(false)
  })

  it('flags open artwork but not weeding lines', () => {
    const line = open([1, 1], [9, 1])
    expect(codes([line])).toEqual(['open-path'])
    expect(codes([{ ...line, role: 'weed' }])).toEqual([])
  })

  it('counts micro-segments once per path', () => {
    const report = check([open([1, 1], [1.01, 1], [1.02, 1], [9, 1])])
    expect(report.diagnostics.find((d) => d.code === 'micro-segment')!.message).toContain(
      '2 segments',
    )
  })

  it('survives invalid coordinates', () => {
    const report = check([open([0, 0], [Number.NaN, 1])])
    expect(report.hasErrors).toBe(true)
    expect(report.estimatedBytes).toBeNull()
  })

  it('warns when the axis rules mirror the output', () => {
    const mirrored = { ...defaultProfile, axes: { swapXY: false, invertX: false, invertY: false } }
    expect(codes([square(10, 1, 1)], mirrored)).toEqual(['mirrored-axes'])
  })
})

describe('estimates', () => {
  it('matches the compiled size', () => {
    const paths = [square(10, 1, 1), open([20, 20], [30, 45])]
    expect(estimateHpglBytes(paths, defaultProfile)).toBe(
      compileHpgl(paths, defaultProfile).hpgl.length,
    )
  })

  it('adds transmission time and pauses between chunks', () => {
    // 128 bytes: 1280 bits at 9600 baud, plus one pause.
    expect(estimateStreamSeconds(128, defaultProfile)).toBeCloseTo(1280 / 9600 + 0.035)
  })
})
