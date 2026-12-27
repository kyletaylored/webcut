/** The new user tour: its steps, and whether this browser has been offered it. */
import { createStore, useStore } from './createStore'
import { browserStorage, inspectorCoversMat, requestFit, studio, type StudioState, type TextStorage } from './store'

export interface TourStep {
  /** The `data-tour` name of the part of the studio this step is about. */
  readonly target: string
  readonly title: string
  readonly text: string
  /** Inspector tab this step is about. The others show the Job tab, or close an inspector that covers the mat. */
  readonly tab?: StudioState['inspectorTab']
}

export const TOUR_STEPS: readonly TourStep[] = [
  {
    target: 'mat',
    title: 'This is your roll of vinyl',
    text: 'You see it from the front of the cutter. Drag the artwork to move it, use its corners to scale it, and scroll to zoom.',
  },
  {
    target: 'import',
    title: 'Bring in your artwork',
    text: 'Import an SVG, or an image to trace its outline. You can also drop a file on the mat.',
  },
  {
    target: 'tools',
    title: 'Repeat, mirror and weed',
    text: 'Make copies, mirror the job for heat-transfer vinyl, and add a weeding box so that the waste peels away easily. Point at a tool to see its name.',
  },
  {
    target: 'inspector',
    title: 'Add to your artwork',
    text: 'Shapes and outlines you add are listed here, newest on top, with their settings folded inside. Drag a shape on the mat to move or resize it, or right-click the mat for more. Show one copy hides the rest while you work.',
    tab: 'edit',
  },
  {
    target: 'inspector',
    title: 'Tell webcut about your cutter',
    text: 'Pick the closest profile and set the roll width. Before your first real cut, open Manage and calibrate and run its tests on scrap material.',
    tab: 'job',
  },
  {
    target: 'inspector',
    title: 'Check for problems',
    text: 'Diagnostics lists anything out of bounds, unclosed or too small to cut. Errors must be fixed before you can send the job.',
    tab: 'diagnostics',
  },
  {
    target: 'simulate',
    title: 'Watch it before you cut it',
    text: 'Simulate plays the job in the exact order the cutter will run it. Nothing is sent.',
  },
  {
    target: 'send',
    title: 'Send it to the cutter',
    text: 'Connect the cutter, then choose Send Cut and start with a dry run, which keeps the blade up. No cutter connected? Export an .hpgl file instead.',
  },
]

const TOUR_KEY = 'webcut.tour.v1'

export function wasOffered(storage: TextStorage | null = browserStorage()): boolean {
  try {
    return (storage?.getItem(TOUR_KEY) ?? null) !== null
  } catch {
    return false
  }
}

function rememberOffer(storage: TextStorage | null = browserStorage()): void {
  try {
    storage?.setItem(TOUR_KEY, 'offered')
  } catch {
    // Storage can be full or blocked. The offer then returns on the next visit.
  }
}

export interface TourState {
  readonly offering: boolean
  /** Index in TOUR_STEPS, or null when the tour is closed. */
  readonly step: number | null
}

export const tour = createStore<TourState>({ offering: !wasOffered(), step: null })

export function useTour<S>(select: (state: TourState) => S): S {
  return useStore(tour, select)
}

/** The inspector as it was before the tour, to put back afterwards. */
let before: Pick<StudioState, 'inspectorOpen' | 'inspectorTab'> | null = null

/** Goes to a step, or ends the tour when there is no such step. */
export function showTourStep(index: number): void {
  const step = TOUR_STEPS[index]
  if (!step) {
    endTour()
    return
  }
  if (!before) {
    const { inspectorOpen, inspectorTab } = studio.get()
    before = { inspectorOpen, inspectorTab }
  }
  if (step.tab) studio.set({ inspectorOpen: true, inspectorTab: step.tab })
  else studio.set({ inspectorTab: 'job', ...(inspectorCoversMat() ? { inspectorOpen: false } : {}) })
  tour.set({ step: index })
}

/** Whether the studio still shows what a step describes. People can click around during the tour. */
export function showsTourStep(index: number, state: StudioState = studio.get()): boolean {
  const tab = TOUR_STEPS[index]?.tab
  if (tab) return state.inspectorOpen && state.inspectorTab === tab
  return !(state.inspectorOpen && inspectorCoversMat())
}

/** Starts from the same view wherever it is chosen, because the first steps describe the whole roll. */
export function startTour(): void {
  declineTour()
  studio.set({ dialog: null, simulating: false, isolated: false, logOpen: false })
  requestFit('mat')
  showTourStep(0)
}

export function declineTour(): void {
  rememberOffer()
  tour.set({ offering: false })
}

export function endTour(): void {
  const { step } = tour.get()
  // Someone who has gone elsewhere wants to stay there.
  if (before && step !== null && showsTourStep(step)) studio.set(before)
  before = null
  tour.set({ step: null })
}
