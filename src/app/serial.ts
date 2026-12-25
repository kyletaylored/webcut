/** The cutter connection and the job being sent, as observable state. */
import {
  detectSerial,
  millisecondsPerByte,
  openPort,
  PauseGate,
  streamHpgl,
  type SerialLike,
  type SerialPortLike,
  type SerialSettings,
  type SerialSupport,
} from '../drivers/webSerial'
import { createSteadyTimer } from '../drivers/steadyTimer'
import { createStore, useStore } from './createStore'

export interface LogEntry {
  readonly id: number
  readonly at: Date
  readonly tone: 'info' | 'error'
  readonly text: string
}

export interface Transmission {
  readonly name: string
  readonly sentBytes: number
  readonly totalBytes: number
  readonly phase: 'sending' | 'paused' | 'stopping' | 'complete' | 'stopped' | 'failed'
}

export interface SerialState {
  readonly support: SerialSupport
  readonly status: 'disconnected' | 'connecting' | 'connected'
  /** The latest job, kept after it ends so its byte count stays visible. */
  readonly transmission: Transmission | null
  readonly error: string | null
  readonly log: readonly LogEntry[]
}

export function isBusy(state: SerialState): boolean {
  const phase = state.transmission?.phase
  return phase === 'sending' || phase === 'paused' || phase === 'stopping'
}

export interface Pacing {
  readonly chunkSizeBytes: number
  readonly interChunkDelayMs: number
}

function explain(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'Unknown error'
}

const CLOSE_TIMEOUT_MS = 3000

/** A blocked port can take forever to close. */
function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('it did not respond')), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export function createSerialController(
  { support, serial }: { support: SerialSupport; serial: SerialLike | null },
  createTimer: typeof createSteadyTimer = createSteadyTimer,
) {
  const store = createStore<SerialState>({
    support,
    status: 'disconnected',
    transmission: null,
    error: null,
    log: [],
  })
  let port: SerialPortLike | null = null
  let settings: SerialSettings | null = null
  let active: {
    abort: AbortController
    force: AbortController
    gate: PauseGate
    done: Promise<void>
  } | null = null
  let nextId = 0

  const log = (text: string, tone: LogEntry['tone'] = 'info') => {
    const entry: LogEntry = { id: nextId++, at: new Date(), tone, text }
    store.set({ log: [...store.get().log.slice(-199), entry] })
  }
  const fail = (text: string) => {
    log(text, 'error')
    store.set({ error: text })
  }
  const setPhase = (phase: Transmission['phase']) => {
    const { transmission } = store.get()
    if (transmission) store.set({ transmission: { ...transmission, phase } })
  }

  const onLost = () => {
    const lost = port
    port = null
    lost?.removeEventListener('disconnect', onLost)
    active?.abort.abort()
    active?.force.abort()
    // Lets the same port open again once the cutter is back.
    void lost?.close().catch(() => {})
    store.set({ status: 'disconnected' })
    fail('The cutter was unplugged or switched off.')
  }

  /** Asks the user for a port, so call it directly from a click. */
  async function connect(next: SerialSettings): Promise<boolean> {
    if (!serial || store.get().status !== 'disconnected') return false
    store.set({ status: 'connecting', error: null })
    let chosen: SerialPortLike
    try {
      chosen = await serial.requestPort()
    } catch (error) {
      store.set({ status: 'disconnected' })
      // Closing the browser's port list is not a failure.
      if ((error as { name?: string }).name !== 'NotFoundError') {
        fail(`Could not choose a port: ${explain(error)}`)
      }
      return false
    }
    try {
      await openPort(chosen, next)
    } catch (error) {
      store.set({ status: 'disconnected' })
      fail(`Could not open the port. Another program may be using it. (${explain(error)})`)
      return false
    }
    port = chosen
    settings = next
    chosen.addEventListener('disconnect', onLost)
    store.set({ status: 'connected' })
    log(`Connected at ${next.baudRate} baud, flow control ${next.flowControl}.`)
    return true
  }

  async function disconnect(): Promise<void> {
    if (active) {
      stop()
      await active.done
    }
    const closing = port
    if (!closing) return
    port = null
    closing.removeEventListener('disconnect', onLost)
    try {
      await withTimeout(closing.close(), CLOSE_TIMEOUT_MS)
      log('Disconnected.')
    } catch (error) {
      fail(`The port did not close cleanly: ${explain(error)}`)
    }
    store.set({ status: 'disconnected' })
  }

  /** Never rejects: the outcome is in `transmission`, `error` and the log. */
  function send(name: string, hpgl: string, pacing: Pacing): Promise<void> {
    if (!port || !settings || active) return Promise.resolve()
    const target = port
    const msPerByte = millisecondsPerByte(settings)
    const abort = new AbortController()
    const force = new AbortController()
    const gate = new PauseGate()
    const timer = createTimer()

    const run = async () => {
      try {
        const result = await streamHpgl(target, hpgl, {
          ...pacing,
          msPerByte,
          signal: abort.signal,
          force: force.signal,
          gate,
          sleep: timer.sleep,
          onProgress: (sentBytes) => {
            const { transmission } = store.get()
            if (transmission) store.set({ transmission: { ...transmission, sentBytes } })
          },
        })
        if (port !== target) {
          // The port was lost, and onLost has already said why.
          setPhase('failed')
        } else if (result.status === 'complete') {
          setPhase('complete')
          log(`Sent all ${result.sentBytes} bytes. The cutter may still be finishing.`)
        } else {
          setPhase('stopped')
          log(`Stopped after ${result.sentBytes} of ${hpgl.length} bytes.`)
          if (result.bladeLifted) log('The blade is lifted once the cutter reaches the end of what it received.')
          else {
            // The cutter may hold half a command, which the next job would complete.
            fail(
              'The blade lift was not sent. Raise the blade, then switch the cutter off and on before reconnecting.',
            )
            active = null
            await disconnect()
          }
        }
      } catch (error) {
        setPhase('failed')
        if (port === target) {
          fail(`Sending failed: ${explain(error)}. Check the blade before reconnecting.`)
          active = null
          await disconnect()
        }
      } finally {
        active = null
        timer.dispose()
      }
    }

    store.set({
      error: null,
      transmission: { name, sentBytes: 0, totalBytes: hpgl.length, phase: 'sending' },
    })
    log(
      `Sending "${name}": ${hpgl.length} bytes, ${pacing.chunkSizeBytes} B every ${pacing.interChunkDelayMs} ms.`,
    )
    const job = { abort, force, gate, done: Promise.resolve() }
    active = job
    job.done = run()
    return job.done
  }

  /** A second call gives up on a cutter that is not accepting the blade lift. */
  function stop(): void {
    if (!active) return
    if (active.abort.signal.aborted) {
      active.force.abort()
      return
    }
    setPhase('stopping')
    active.abort.abort()
  }

  function pause(): void {
    if (store.get().transmission?.phase !== 'sending') return
    active?.gate.pause()
    setPhase('paused')
    log('Paused.')
  }

  function resume(): void {
    if (store.get().transmission?.phase !== 'paused') return
    setPhase('sending')
    log('Resumed.')
    active?.gate.resume()
  }

  return { store, connect, disconnect, send, stop, pause, resume }
}

export const serial = createSerialController(detectSerial())

export function useSerial<S>(select: (state: SerialState) => S): S {
  return useStore(serial.store, select)
}
