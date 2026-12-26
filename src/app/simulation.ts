/** Playback position. Kept apart from the studio state because it changes every frame. */
import { createStore, useStore } from './createStore'
import { studio } from './store'

export const SPEEDS = [1, 5, 20] as const

export interface Playback {
  readonly seconds: number
  readonly playing: boolean
  readonly speed: (typeof SPEEDS)[number]
}

export const playback = createStore<Playback>({ seconds: 0, playing: false, speed: 5 })

export function usePlayback<S>(select: (state: Playback) => S): S {
  return useStore(playback, select)
}

export function toggleSimulation(): void {
  const simulating = !studio.get().simulating
  playback.set({ seconds: 0, playing: simulating })
  // The simulator plays the whole job, so show all of it.
  studio.set({ simulating, ...(simulating ? { isolated: false } : {}) })
}

/** Mat position under the pointer, for the status bar. */
export const cursor = createStore<{ at: { x: number; y: number } | null }>({ at: null })
