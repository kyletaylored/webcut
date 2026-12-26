/** Keyboard shortcuts that work anywhere in the studio. */
import { isTyping } from '../ui/typing'
import { serial } from './serial'
import { toggleSimulation } from './simulation'
import { redoEdit, requestFit, setIsolated, studio, undoEdit } from './store'
import { endTour, tour } from './tour'

export type Shortcut = 'undo' | 'redo' | 'fit-job' | 'fit-mat' | 'simulate' | 'isolate' | 'escape'

type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>

export function shortcutFor(press: KeyPress): Shortcut | null {
  const key = press.key.toLowerCase()
  if (press.altKey) return null
  if (press.ctrlKey || press.metaKey) {
    if (key === 'z') return press.shiftKey ? 'redo' : 'undo'
    return key === 'y' && !press.shiftKey ? 'redo' : null
  }
  if (key === 'escape') return 'escape'
  if (key === 'f') return press.shiftKey ? 'fit-mat' : 'fit-job'
  if (press.shiftKey) return null
  return key === 's' ? 'simulate' : key === 'i' ? 'isolate' : null
}

/** Dialogs, menus and drags have their own use for Escape. */
function somethingOpen(): boolean {
  const open = document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"], [data-gesture]')
  return [...open].some((element) => element.getClientRects().length > 0)
}

function onKeyDown(event: KeyboardEvent): void {
  const shortcut = shortcutFor(event)
  if (!shortcut) return
  if (shortcut === 'escape') {
    if (somethingOpen()) return
    const phase = serial.store.get().transmission?.phase
    if (phase === 'sending' || phase === 'paused') {
      event.preventDefault()
      // Stopping twice forces the port shut with the blade down. Only the button does that.
      serial.stop()
    } else if (tour.get().step !== null) endTour()
    else if (studio.get().selection.length > 0) studio.set({ selection: [] })
    else setIsolated(false)
    return
  }
  if (isTyping(event.target)) return
  if (shortcut === 'undo' || shortcut === 'redo') {
    event.preventDefault()
    // The send dialog describes the job as it is now.
    if (studio.get().dialog === 'send') return
    if (shortcut === 'undo') undoEdit()
    else redoEdit()
    return
  }
  if (event.repeat || somethingOpen()) return
  event.preventDefault()
  if (shortcut === 'simulate') toggleSimulation()
  else if (shortcut === 'isolate') setIsolated(!studio.get().isolated)
  else requestFit(shortcut === 'fit-job' ? 'job' : 'mat')
}

/**
 * Call once, before the interface loads. Listening first means a dialog that
 * closes on Escape is still open when this checks for one.
 */
export function installShortcuts(): void {
  window.addEventListener('keydown', onKeyDown, { capture: true })
}
