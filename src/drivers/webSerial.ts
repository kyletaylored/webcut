/** Streams jobs to a cutter through the browser's Web Serial API. */
import { bitsPerByte } from '../core/diagnostics'
import type { MachineProfile } from '../core/recipe'

export type SerialSettings = Pick<
  MachineProfile['serial'],
  'baudRate' | 'dataBits' | 'stopBits' | 'parity' | 'flowControl'
>

/** The parts of a serial port this driver uses, so tests can stand in for one. */
export interface SerialPortLike {
  readonly writable: WritableStream<Uint8Array> | null
  open(options: SerialOptions): Promise<void>
  close(): Promise<void>
  addEventListener(type: 'disconnect', listener: () => void): void
  removeEventListener(type: 'disconnect', listener: () => void): void
}

export interface SerialLike {
  requestPort(): Promise<SerialPortLike>
}

export type SerialSupport = 'supported' | 'insecure' | 'unsupported'

export function detectSerial(): { support: SerialSupport; serial: SerialLike | null } {
  if (typeof navigator !== 'undefined' && 'serial' in navigator && navigator.serial) {
    return { support: 'supported', serial: navigator.serial as unknown as SerialLike }
  }
  // Browsers hide the API on plain HTTP, which needs a different fix.
  const insecure = typeof isSecureContext !== 'undefined' && !isSecureContext
  return { support: insecure ? 'insecure' : 'unsupported', serial: null }
}

export async function openPort(port: SerialPortLike, settings: SerialSettings): Promise<void> {
  const { baudRate, dataBits, stopBits, parity, flowControl } = settings
  await port.open({ baudRate, dataBits, stopBits, parity, flowControl })
}

/** Time one byte spends on the wire. */
export function millisecondsPerByte(settings: SerialSettings): number {
  return (1000 * bitsPerByte(settings)) / settings.baudRate
}

/** Holds a job between chunks. */
export class PauseGate {
  #waiting: (() => void)[] = []
  #paused = false

  get paused(): boolean {
    return this.#paused
  }

  pause(): void {
    this.#paused = true
  }

  resume(): void {
    this.#paused = false
    for (const release of this.#waiting.splice(0)) release()
  }

  whenOpen(): Promise<void> {
    return this.#paused ? new Promise((resolve) => this.#waiting.push(resolve)) : Promise.resolve()
  }
}

export interface StreamOptions {
  readonly chunkSizeBytes: number
  readonly interChunkDelayMs: number
  /** Wire time per byte, so chunks never pile up in the computer's own buffer. */
  readonly msPerByte: number
  readonly signal: AbortSignal
  /** Gives up on a stop that is still waiting for the cutter. */
  readonly force?: AbortSignal
  readonly gate?: PauseGate
  readonly onProgress?: (sentBytes: number, totalBytes: number) => void
  readonly sleep?: (ms: number) => Promise<void>
  readonly now?: () => number
}

export interface StreamResult {
  readonly status: 'complete' | 'stopped'
  readonly sentBytes: number
  /** False when a forced stop left the blade lift unsent. */
  readonly bladeLifted: boolean
}

/** How long to wait for a blocked port to drop its queue. */
const DROP_TIMEOUT_MS = 500

/** Never settles without a signal. */
function whenAborted(signal: AbortSignal | undefined): Promise<'aborted'> {
  return new Promise((resolve) => {
    if (signal?.aborted) resolve('aborted')
    signal?.addEventListener('abort', () => resolve('aborted'), { once: true })
  })
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * What to send to finish the coordinate pair that was cut off at `sentBytes`.
 * A chunk can end in the middle of a number. Lifting straight away would leave a
 * shortened coordinate, which the machine would cut to before it lifts.
 */
export function finishPair(hpgl: string, sentBytes: number): string {
  if (sentBytes <= 0 || sentBytes >= hpgl.length || hpgl[sentBytes - 1] === ';') return ''
  const start = hpgl.lastIndexOf(';', sentBytes - 1) + 1
  let end = hpgl.indexOf(';', sentBytes)
  if (end === -1) end = hpgl.length
  let commas = 0
  for (let i = start; i < end; i++) {
    if (hpgl[i] !== ',') continue
    commas++
    // The second comma, the fourth and so on follow a complete pair.
    if (i >= sentBytes && commas % 2 === 0) {
      end = i
      break
    }
  }
  return `${hpgl.slice(sentBytes, end)};`
}

/**
 * Sends a job in paced chunks and waits for the port to pass everything on.
 *
 * Aborting `signal` stops after the current chunk, completes the coordinate it
 * ended in and lifts the blade. When flow control is holding data back, that
 * waits until the cutter accepts it. Dropping a half-sent coordinate instead
 * could make the machine cut to the wrong place. Aborting `force` gives up on
 * waiting, and the port should then be closed. Moves the cutter has already
 * buffered cannot be recalled. Rejects if the port fails.
 */
export async function streamHpgl(
  port: Pick<SerialPortLike, 'writable'>,
  hpgl: string,
  options: StreamOptions,
): Promise<StreamResult> {
  const { chunkSizeBytes, interChunkDelayMs, msPerByte, signal, force, gate, onProgress } = options
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? (() => performance.now())
  if (!port.writable) throw new Error('The port is not open.')
  if (!(chunkSizeBytes >= 1)) throw new RangeError('chunkSizeBytes must be at least 1')

  // Compiled HPGL is ASCII, so string positions and byte positions match.
  const encoder = new TextEncoder()
  const bytes = encoder.encode(hpgl)
  const writer = port.writable.getWriter()
  // The stream also reports failures here. The writes below already carry them.
  writer.closed.catch(() => {})
  const stopped = whenAborted(signal)
  const forced = whenAborted(force)
  let sent = 0

  try {
    while (sent < bytes.length && !signal.aborted) {
      if (gate?.paused) {
        await Promise.race([gate.whenOpen(), stopped])
        continue
      }
      const chunk = bytes.subarray(sent, sent + chunkSizeBytes)
      const startedAt = now()
      const write = writer.write(chunk)
      write.catch(() => {})
      // After a stop, this chunk is still queued and the lift goes behind it.
      await Promise.race([write, stopped])
      sent += chunk.length
      onProgress?.(sent, bytes.length)
      if (sent < bytes.length) {
        const onWire = chunk.length * msPerByte - (now() - startedAt)
        await Promise.race([sleep(Math.max(0, onWire) + interChunkDelayMs), stopped])
      }
    }

    const finish = async () => {
      // A job sent in full already ends with the blade up.
      if (sent < bytes.length) await writer.write(encoder.encode(`${finishPair(hpgl, sent)}PU;`))
      // Closing resolves once the port has passed everything on. Writes resolve
      // earlier. The port provides a fresh stream for the next job.
      await writer.close()
      return 'finished' as const
    }
    const finishing = finish()
    finishing.catch(() => {})
    const outcome = await Promise.race([finishing, forced])
    if (outcome !== 'finished') {
      const dropped = writer.abort().catch(() => {})
      await Promise.race([dropped, sleep(DROP_TIMEOUT_MS)])
      return { status: 'stopped', sentBytes: sent, bladeLifted: false }
    }
    return { status: signal.aborted ? 'stopped' : 'complete', sentBytes: sent, bladeLifted: true }
  } finally {
    writer.releaseLock()
  }
}
