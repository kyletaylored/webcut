import { describe, expect, it } from 'vitest'
import type { MachineProfile } from '../core/recipe'
import { axesMirrorOutput, compileHpgl } from '../drivers/hpgl'
import { defaultProfile } from '../drivers/profiles'
import { open, square } from './helpers'

const withAxes = (swapXY: boolean, invertX: boolean, invertY: boolean): MachineProfile => ({
  ...defaultProfile,
  axes: { swapXY, invertX, invertY },
})

/** Pen moves only, without setup and teardown. */
const moves = (hpgl: string) => hpgl.replace(/^IN;PA;SP1;/, '').replace(/PU0,0;SP0;$/, '')

describe('compileHpgl', () => {
  it('writes 40 units per millimetre with the feed on X', () => {
    expect(compileHpgl([open([1, 2], [3, 4])], defaultProfile).hpgl).toBe(
      'IN;PA;SP1;PU80,40;PD160,120;PU0,0;SP0;',
    )
  })

  it('closes closed paths', () => {
    expect(moves(compileHpgl([square(1)], defaultProfile).hpgl)).toBe('PU0,0;PD0,40,40,40,40,0,0,0;')
  })

  it.each([
    [withAxes(false, false, false), 'PU40,80;PD120,160;', true],
    [withAxes(true, false, true), 'PU80,31960;PD160,31880;', true],
    [withAxes(true, true, true), 'PU160,31960;PD80,31880;', false],
    [withAxes(false, false, true), 'PU40,160;PD120,80;', false],
  ])('applies axis rules %#', (profile, expected, mirrored) => {
    expect(moves(compileHpgl([open([1, 2], [3, 4])], profile).hpgl)).toBe(expected)
    expect(axesMirrorOutput(profile.axes, 'front-right')).toBe(mirrored)
    expect(axesMirrorOutput(profile.axes, 'front-left')).toBe(!mirrored)
  })

  it('applies the pointer offset', () => {
    const profile: MachineProfile = {
      ...defaultProfile,
      origin: { ...defaultProfile.origin, offsetMm: { x: 10, y: 1 } },
    }
    expect(moves(compileHpgl([open([0, 0], [1, 0])], profile).hpgl)).toBe('PU40,400;PD40,440;')
  })

  it('splits long paths without losing or repeating points', () => {
    const profile = { ...defaultProfile, hpgl: { ...defaultProfile.hpgl, maxPointsPerCommand: 2 } }
    const line = open([0, 0], [0, 1], [0, 2], [0, 3])
    expect(moves(compileHpgl([line], profile).hpgl)).toBe('PU0,0;PD40,0,80,0;PD120,0;')
  })

  it('drops moves smaller than one unit and counts lost paths', () => {
    const output = compileHpgl(
      [open([0, 0], [0.001, 0], [0, 1]), open([5, 5], [5.001, 5])],
      defaultProfile,
    )
    expect(moves(output.hpgl)).toBe('PU0,0;PD40,0;')
    expect(output).toMatchObject({ pathCount: 1, droppedPaths: 1 })
  })

  it('emits plain ASCII with no exponents or negative zero', () => {
    const { hpgl, byteLength } = compileHpgl([open([-0.001, 1e-9], [1, 1])], defaultProfile)
    expect(hpgl).toMatch(/^[A-Z0-9,;-]+$/)
    expect(hpgl).not.toContain('-0')
    expect(byteLength).toBe(hpgl.length)
  })

  it('refuses invalid coordinates', () => {
    expect(() => compileHpgl([open([0, 0], [Infinity, 1])], defaultProfile)).toThrow(RangeError)
  })
})
