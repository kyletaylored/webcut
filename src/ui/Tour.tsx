import { Anchor, Button, CloseButton, Group, Paper, Portal, Text } from '@mantine/core'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { faqUrl, guideUrl } from '../app/about'
import { isBusy, useSerial } from '../app/serial'
import { useStudio } from '../app/store'
import { declineTour, endTour, showsTourStep, showTourStep, startTour, TOUR_STEPS, useTour } from '../app/tour'
import { placeCard, type Box } from './tourPlacement'

/** Offers the tour once, without covering anything. */
export function TourOffer() {
  const offering = useTour((s) => s.offering)
  const busy = useSerial(isBusy)
  const simulating = useStudio((s) => s.simulating)
  if (!offering || busy || simulating) return null
  return (
    <div className="dock-bar tour-offer" role="group" aria-label="Tour offer">
      <Text size="sm" flex={1}>
        New to webcut? See how it works in about a minute.
      </Text>
      <Button size="xs" variant="subtle" color="gray" onClick={declineTour}>
        No thanks
      </Button>
      <Button size="xs" onClick={startTour}>
        Take the tour
      </Button>
    </div>
  )
}

export function Tour() {
  const step = useTour((s) => s.step)
  const busy = useSerial(isBusy)
  const dialogOpen = useStudio((s) => s.dialog !== null)
  // Nothing should cover the controls, or take over Escape, while a job is being sent.
  useEffect(() => {
    if (busy && step !== null) endTour()
  }, [busy, step])
  if (step === null || busy || dialogOpen) return null
  return (
    <Portal>
      <TourCard index={step} />
    </Portal>
  )
}

interface Layout {
  readonly ring: Box | null
  readonly left: number
  readonly top: number
}

function measure(target: string, card: HTMLElement): Layout {
  const rect = document.querySelector(`[data-tour="${target}"]`)?.getBoundingClientRect()
  const ring = rect && rect.width > 0 ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null
  const size = { width: card.offsetWidth, height: card.offsetHeight }
  return { ring, ...placeCard(ring, size, { width: window.innerWidth, height: window.innerHeight }) }
}

function TourCard({ index }: { index: number }) {
  const step = TOUR_STEPS[index]!
  // Pointing at a page that is no longer open would only confuse.
  const away = useStudio((s) => !showsTourStep(index, s))
  const target = away ? 'mat' : step.target
  const title = away ? 'The tour is waiting' : step.title
  const text = away ? 'You opened something else. Look around, then pick up where you left off.' : step.text
  const last = index === TOUR_STEPS.length - 1
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const [layout, setLayout] = useState<Layout | null>(null)

  // The studio moves as the window, inspector and buttons change size, so keep measuring.
  useLayoutEffect(() => {
    let frame = 0
    const follow = () => {
      const now = measure(target, card.current!)
      setLayout((old) => (JSON.stringify(old) === JSON.stringify(now) ? old : now))
      frame = requestAnimationFrame(follow)
    }
    follow()
    return () => cancelAnimationFrame(frame)
  }, [target])

  // A layout effect, because its cleanup runs while the card still has the focus.
  useLayoutEffect(() => {
    const element = card.current!
    next.current?.focus({ preventScroll: true })
    return () => {
      // Leave keyboard users at the menu that starts the tour again.
      if (element.contains(document.activeElement)) {
        document.querySelector<HTMLElement>('[data-tour="menu"]')?.focus({ preventScroll: true })
      }
    }
  }, [])

  return (
    <>
      {!away && layout?.ring && <div className="tour-ring" style={layout.ring} />}
      <Paper
        ref={card}
        className="tour-card"
        withBorder
        shadow="md"
        p="md"
        role="group"
        aria-label="Tour of the studio"
        style={{ left: layout?.left ?? 0, top: layout?.top ?? 0 }}
      >
        <div aria-live="polite">
          <Text size="xs" c="dimmed" mb={4}>
            Step {index + 1} of {TOUR_STEPS.length}
          </Text>
          <Text fw={600} mb={4} pr="lg">
            {title}
          </Text>
          <Text size="sm">{text}</Text>
        </div>
        {last && !away && (
          <Text size="sm" mt="xs">
            More help: <Anchor inherit href={guideUrl} target="_blank">Guide</Anchor> and{' '}
            <Anchor inherit href={faqUrl} target="_blank">FAQ</Anchor>. This tour stays in the menu
            beside the project name.
          </Text>
        )}
        <Group justify="flex-end" gap="xs" mt="md">
          {index > 0 && !away && (
            <Button size="xs" variant="default" onClick={() => showTourStep(index - 1)}>
              Back
            </Button>
          )}
          <Button ref={next} size="xs" onClick={() => showTourStep(away ? index : index + 1)}>
            {away ? 'Back to the tour' : last ? 'Done' : 'Next'}
          </Button>
        </Group>
        <CloseButton className="tour-close" size="sm" aria-label="End the tour" onClick={endTour} />
      </Paper>
    </>
  )
}
