import { afterEach, describe, expect, it } from 'vitest'
import { studio } from '../app/store'
import { declineTour, endTour, showsTourStep, showTourStep, startTour, tour, TOUR_STEPS, wasOffered } from '../app/tour'
import { placeCard } from '../ui/tourPlacement'

const sources = import.meta.glob<string>(['/src/app/App.tsx', '/src/ui/TopBar.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

describe('tour', () => {
  afterEach(endTour)

  it('only points at parts of the studio that exist', () => {
    const markup = Object.values(sources).join('\n')
    for (const { target } of TOUR_STEPS) expect(markup).toContain(`data-tour="${target}"`)
  })

  it('goes through every step, then closes', () => {
    startTour()
    expect(tour.get()).toEqual({ offering: false, step: 0 })
    for (let i = 1; i < TOUR_STEPS.length; i++) showTourStep(i)
    expect(tour.get().step).toBe(TOUR_STEPS.length - 1)
    showTourStep(TOUR_STEPS.length)
    expect(tour.get().step).toBeNull()
  })

  it('opens the inspector tab it talks about, then puts the inspector back', () => {
    studio.set({ inspectorOpen: false, inspectorTab: 'passes' })
    startTour()
    showTourStep(TOUR_STEPS.findIndex((step) => step.tab === 'diagnostics'))
    expect(studio.get()).toMatchObject({ inspectorOpen: true, inspectorTab: 'diagnostics' })
    endTour()
    expect(studio.get()).toMatchObject({ inspectorOpen: false, inspectorTab: 'passes' })
  })

  it('starts from the same view, wherever it is chosen', () => {
    studio.set({ inspectorOpen: true, inspectorTab: 'recipe', simulating: true, logOpen: true, isolated: true })
    startTour()
    expect(studio.get()).toMatchObject({
      inspectorTab: 'job',
      simulating: false,
      logOpen: false,
      isolated: false,
    })
  })

  it('notices when someone opens something else, and leaves them there at the end', () => {
    studio.set({ inspectorOpen: true, inspectorTab: 'job' })
    startTour()
    const edit = TOUR_STEPS.findIndex((step) => step.tab === 'edit')
    showTourStep(edit)
    expect(showsTourStep(edit)).toBe(true)
    studio.set({ inspectorTab: 'recipe' })
    expect(showsTourStep(edit)).toBe(false)
    endTour()
    expect(studio.get().inspectorTab).toBe('recipe')
  })

  it('can be declined without starting', () => {
    declineTour()
    expect(tour.get()).toEqual({ offering: false, step: null })
  })

  it('is offered until the browser remembers that it was', () => {
    const storage = (value: string | null) => ({ getItem: () => value, setItem: () => {} })
    expect(wasOffered(storage(null))).toBe(false)
    expect(wasOffered(storage('offered'))).toBe(true)
    expect(wasOffered(null)).toBe(false)
  })
})

describe('tour card placement', () => {
  const view = { width: 1000, height: 700 }
  const card = { width: 300, height: 200 }

  it('goes beside its target without covering it', () => {
    expect(placeCard({ left: 400, top: 10, width: 80, height: 30 }, card, view).top).toBe(54)
    expect(placeCard({ left: 0, top: 50, width: 52, height: 620 }, card, view).left).toBe(66)
    expect(placeCard({ left: 660, top: 50, width: 340, height: 620 }, card, view).left).toBe(346)
  })

  it('stays inside the window', () => {
    for (const target of [
      null,
      { left: 0, top: 0, width: 1000, height: 700 },
      { left: 970, top: 5, width: 25, height: 25 },
      { left: 0, top: 660, width: 40, height: 40 },
    ]) {
      const { left, top } = placeCard(target, card, view)
      expect(left).toBeGreaterThanOrEqual(0)
      expect(top).toBeGreaterThanOrEqual(0)
      expect(left + card.width).toBeLessThanOrEqual(view.width)
      expect(top + card.height).toBeLessThanOrEqual(view.height)
    }
  })
})
