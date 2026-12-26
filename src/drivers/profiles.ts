/** Built-in machine profiles, and the profile files people make from them. */
import { z } from 'zod'
import hpgl14InLed from '../../profiles/hpgl-14in-led-portable.json'
import hpgl24InDesktop from '../../profiles/hpgl-24in-desktop-roll.json'
import hpgl31InLaserUsb from '../../profiles/hpgl-31in-laser-usb.json'
import hpglFlatbedPen from '../../profiles/hpgl-flatbed-pen.json'
import type { Point } from '../core/geometry'
import {
  machineProfileSchema,
  parseMachineProfile,
  ValidationError,
  type MachineProfile,
} from '../core/recipe'

export const builtInProfiles: readonly MachineProfile[] = [
  hpgl31InLaserUsb,
  hpgl24InDesktop,
  hpgl14InLed,
  hpglFlatbedPen,
].map(parseMachineProfile)

export const defaultProfile: MachineProfile = builtInProfiles[0]!

export const isBuiltIn = (id: string) => builtInProfiles.some((profile) => profile.id === id)

/** Every profile on offer. One of the user's own replaces a built-in with the same id. */
export function listProfiles(own: readonly MachineProfile[] = []): MachineProfile[] {
  const mine = new Map(own.map((profile) => [profile.id, profile]))
  return [
    ...builtInProfiles.map((profile) => mine.get(profile.id) ?? profile),
    ...own.filter((profile) => !isBuiltIn(profile.id)),
  ]
}

export function findProfile(
  id: string,
  own: readonly MachineProfile[] = [],
): MachineProfile | undefined {
  return (
    own.find((profile) => profile.id === id) ?? builtInProfiles.find((profile) => profile.id === id)
  )
}

/** Reads a profile file. Throws ValidationError. */
export function parseProfileText(text: string): MachineProfile {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ValidationError('machine profile', ['it is not valid JSON'])
  }
  return parseMachineProfile(value)
}

export function serializeProfile(profile: MachineProfile): string {
  return `${JSON.stringify(profile, null, 2)}\n`
}

/** Copies a profile under a new name, with an id that is not taken. */
export function copyProfile(
  profile: MachineProfile,
  name: string,
  own: readonly MachineProfile[] = [],
): MachineProfile {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
      .replace(/-+$/, '') || 'profile'
  let id = base
  for (let n = 2; findProfile(id, own); n++) id = `${base}-${n}`
  return { ...profile, id, name }
}

/**
 * Corrects the pointer offset from a measured cut. A shape meant to start
 * `expected` from the pointer mark was found at `measured`, both in layout space.
 */
export function correctPointerOffset(
  profile: MachineProfile,
  expected: { readonly x: number; readonly y: number },
  measured: { readonly x: number; readonly y: number },
): MachineProfile {
  const { offsetMm } = profile.origin
  const correct = (offset: number, want: number, got: number) =>
    Number((offset + want - got).toFixed(3))
  return parseMachineProfile({
    ...profile,
    origin: {
      ...profile.origin,
      offsetMm: {
        x: correct(offsetMm.x, expected.x, measured.x),
        y: correct(offsetMm.y, expected.y, measured.y),
      },
    },
  })
}

/** How a test shape came out, seen from the front of the machine. The mirror comes first. */
export interface SeenShape {
  readonly mirrored: boolean
  /** Clockwise. */
  readonly turnDeg: 0 | 90 | 180 | 270
}

export const SEEN_SHAPES: readonly SeenShape[] = [false, true].flatMap((mirrored) =>
  ([0, 90, 180, 270] as const).map((turnDeg) => ({ mirrored, turnDeg })),
)

/**
 * Works out a machine's real axes from an upright shape cut with `profile`. That
 * gives the direction each machine axis runs in, and so the corner it counts
 * from. The new profile never needs to flip an axis. Corrections measured with
 * the old axes move with their axis or are cleared.
 */
export function correctOrientation(profile: MachineProfile, seen: SeenShape): MachineProfile {
  if (!seen.mirrored && seen.turnDeg === 0) return profile
  const { axes, origin, hpgl } = profile

  // Directions as seen from the front: x runs right and y runs towards the viewer.
  const across: Point = { x: origin.corner.endsWith('right') ? -1 : 1, y: 0 }
  const feed: Point = { x: 0, y: origin.corner.startsWith('front') ? -1 : 1 }
  const asSeen = ({ x, y }: Point): Point => {
    let p = { x: seen.mirrored ? -x : x, y }
    for (let turned = 0; turned < seen.turnDeg; turned += 90) p = { x: -p.y, y: p.x }
    return p
  }
  const direction = (layout: Point, inverted: boolean) => {
    const { x, y } = asSeen(layout)
    return inverted ? { x: -x, y: -y } : { x, y }
  }
  const machineX = direction(axes.swapXY ? feed : across, axes.invertX)
  const machineY = direction(axes.swapXY ? across : feed, axes.invertY)

  const swapXY = machineX.x === 0
  const [sideways, lengthways] = swapXY ? [machineY, machineX] : [machineX, machineY]
  const swapped = swapXY !== axes.swapXY
  return parseMachineProfile({
    ...profile,
    axes: { swapXY, invertX: false, invertY: false },
    origin: {
      ...origin,
      corner: `${lengthways.y < 0 ? 'front' : 'back'}-${sideways.x < 0 ? 'right' : 'left'}`,
      offsetMm: { x: 0, y: 0 },
    },
    hpgl: swapped
      ? { ...hpgl, scaleAcross: hpgl.scaleFeed, scaleFeed: hpgl.scaleAcross }
      : hpgl,
  })
}

/**
 * Corrects the size of cuts from a measured one that was meant to be `expectedMm`
 * both ways. Builds on the correction the measured cut was made with.
 */
export function correctSize(
  profile: MachineProfile,
  expectedMm: number,
  measured: { readonly acrossMm: number; readonly feedMm: number },
): MachineProfile {
  const { hpgl } = profile
  const correct = (scale: number, got: number) => Number(((scale * expectedMm) / got).toFixed(6))
  return parseMachineProfile({
    ...profile,
    hpgl: {
      ...hpgl,
      scaleAcross: correct(hpgl.scaleAcross, measured.acrossMm),
      scaleFeed: correct(hpgl.scaleFeed, measured.feedMm),
    },
  })
}

/** The profile format as JSON Schema, for editors and other tools. */
export function profileJsonSchema(): string {
  const schema = z.toJSONSchema(machineProfileSchema, { io: 'input' })
  return `${JSON.stringify({ title: 'Cutter profile', ...schema }, null, 2)}\n`
}
