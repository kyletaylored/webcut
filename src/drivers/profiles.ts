/** Built-in machine profiles, and the profile files people make from them. */
import { z } from 'zod'
import hpgl14InLed from '../../profiles/hpgl-14in-led-portable.json'
import hpgl24InDesktop from '../../profiles/hpgl-24in-desktop-roll.json'
import hpgl31InLaserUsb from '../../profiles/hpgl-31in-laser-usb.json'
import hpglFlatbedPen from '../../profiles/hpgl-flatbed-pen.json'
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

/** The profile format as JSON Schema, for editors and other tools. */
export function profileJsonSchema(): string {
  const schema = z.toJSONSchema(machineProfileSchema, { io: 'input' })
  return `${JSON.stringify({ title: 'Cutter profile', ...schema }, null, 2)}\n`
}
