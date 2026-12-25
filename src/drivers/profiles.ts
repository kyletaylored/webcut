/** Built-in machine profiles, validated on load. */
import hpgl31InLaserUsb from '../../profiles/hpgl-31in-laser-usb.json'
import { parseMachineProfile, type MachineProfile } from '../core/recipe'

export const builtInProfiles: readonly MachineProfile[] = [parseMachineProfile(hpgl31InLaserUsb)]

export const defaultProfile: MachineProfile = builtInProfiles[0]!

export function findProfile(id: string): MachineProfile | undefined {
  return builtInProfiles.find((profile) => profile.id === id)
}
