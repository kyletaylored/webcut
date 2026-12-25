import { describe, expect, it } from 'vitest'
import type { Polyline } from '../core/geometry'
import type { MachineProfile } from '../core/recipe'
import { bladeAt, buildTimeline } from '../core/simulate'
import { compileHpgl, createAxisMapper, jobFeedLength } from '../drivers/hpgl'
import { defaultProfile } from '../drivers/profiles'
import { open, square } from './helpers'

/** Every pen position in a compiled job, read back from its text. */
function parseMoves(hpgl: string) {
  return hpgl.split(';').flatMap((command) => {
    const pen = command.slice(0, 2)
    if (pen !== 'PU' && pen !== 'PD') return []
    const v = command.slice(2).split(',').map(Number)
    return Array.from({ length: v.length / 2 }, (_, i) => ({
      x: v[i * 2]!,
      y: v[i * 2 + 1]!,
      cutting: pen === 'PD',
    }))
  })
}

const paths: Polyline[] = [
  square(10, 5, 5),
  // Too small to move the machine, so the compiler drops it.
  open([30, 30], [30.001, 30]),
  open([40, 10], [40.001, 10], [60, 25]),
]

const inverted: MachineProfile = {
  ...defaultProfile,
  axes: { swapXY: true, invertX: true, invertY: true },
  origin: { corner: 'front-right', alignment: 'laser', offsetMm: { x: 3, y: 2 } },
}

describe('buildTimeline', () => {
  it.each([
    ['default', defaultProfile],
    ['inverted and offset', inverted],
  ])('matches the compiled HPGL move for move: %s', (_, profile) => {
    const timeline = buildTimeline(paths, profile)
    const toMachine = createAxisMapper(profile, jobFeedLength(paths))
    const moves = Array.from(timeline.x, (x, i) => ({
      ...toMachine({ x, y: timeline.y[i]! }),
      cutting: timeline.cutting[i] === 1,
    }))
    expect(moves[0]).toEqual({ x: 0, y: 0, cutting: false })
    expect(moves.slice(1)).toEqual(parseMoves(compileHpgl(paths, profile).hpgl))
  })

  it('times cuts and travel at their own speeds', () => {
    const speeds = { cutMmPerSecond: 10, travelMmPerSecond: 100 }
    const timeline = buildTimeline([open([100, 0], [200, 0])], defaultProfile, speeds)
    expect([...timeline.time]).toEqual([0, 1, 11, 13])
    expect(timeline.durationSeconds).toBe(13)
  })

  it('stays at home for an empty job', () => {
    const timeline = buildTimeline([], defaultProfile)
    expect(timeline.durationSeconds).toBe(0)
    expect(bladeAt(timeline, 5)).toMatchObject({ x: 0, y: 0, cutting: false })
  })
})

describe('bladeAt', () => {
  const speeds = { cutMmPerSecond: 10, travelMmPerSecond: 100 }
  const timeline = buildTimeline([open([100, 0], [200, 0])], defaultProfile, speeds)

  it.each([
    [0, { x: 0, cutting: false, stop: 0, path: 0 }],
    [0.5, { x: 50, cutting: false, stop: 0, path: 0 }],
    [1, { x: 100, cutting: true, stop: 1, path: 0 }],
    [6, { x: 150, cutting: true, stop: 1, path: 0 }],
    [12, { x: 100, cutting: false, stop: 2, path: -1 }],
    [99, { x: 0, cutting: false, stop: 3, path: -1 }],
  ])('at %d s', (seconds, expected) => {
    expect(bladeAt(timeline, seconds)).toMatchObject(expected)
  })
})
