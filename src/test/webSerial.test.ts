import { describe, expect, it, vi } from 'vitest'
import { createSerialController, isBusy } from '../app/serial'
import {
  finishPair,
  PauseGate,
  streamHpgl,
  type SerialPortLike,
  type SerialSettings,
  type StreamOptions,
} from '../drivers/webSerial'

const settings: SerialSettings = {
  baudRate: 9600,
  dataBits: 8,
  stopBits: 1,
  parity: 'none',
  flowControl: 'none',
}

/** A port that records what it receives. `onWrite` can stall or fail a write. */
class FakePort implements SerialPortLike {
  received: string[] = []
  opened: SerialOptions | null = null
  closed = false
  openError: Error | null = null
  lost: (() => void) | null = null
  #stream: WritableStream<Uint8Array> | null = null

  constructor(readonly onWrite: (index: number) => Promise<void> | void = () => {}) {}

  get text() {
    return this.received.join('')
  }

  get writable(): WritableStream<Uint8Array> | null {
    if (!this.opened || this.closed) return null
    // Like a real port, provide a new stream after the old one ends.
    this.#stream ??= new WritableStream({
      write: async (chunk) => {
        await this.onWrite(this.received.length)
        this.received.push(new TextDecoder().decode(chunk))
      },
      close: () => {
        this.#stream = null
      },
      abort: () => {
        this.#stream = null
      },
    })
    return this.#stream
  }

  async open(options: SerialOptions) {
    if (this.openError) throw this.openError
    this.opened = options
  }

  async close() {
    this.closed = true
  }

  addEventListener(_: 'disconnect', listener: () => void) {
    this.lost = listener
  }

  removeEventListener() {
    this.lost = null
  }
}

const HPGL = 'IN;PA;SP1;PU100,200;PD300,400,500,600;PU0,0;SP0;'
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

async function openFake(onWrite?: FakePort['onWrite']) {
  const port = new FakePort(onWrite)
  await port.open({ baudRate: 9600 })
  return port
}

const options = (extra: Partial<StreamOptions> = {}): StreamOptions => ({
  chunkSizeBytes: 8,
  interChunkDelayMs: 35,
  msPerByte: 1,
  signal: new AbortController().signal,
  sleep: tick,
  ...extra,
})

describe('finishPair', () => {
  it.each([
    ['', ''],
    ['IN;', ''],
    ['PD1', '0,20;'],
    ['PD10', ',20;'],
    ['PD10,2', '0;'],
    ['PD10,20', ';'],
    ['PD10,20,', '30,40;'],
    ['PD10,20,30,40', ';'],
    ['P', 'D10,20;'],
  ])('after "%s"', (sent, tail) => {
    const job = sent === 'IN;' ? 'IN;PD10,20;' : 'PD10,20,30,40;PU0,0;'
    expect(finishPair(job, sent.length)).toBe(tail)
  })

  it('never invents a coordinate, wherever the job is cut off', () => {
    const pairs = (text: string) => text.match(/\d+,\d+/g) ?? []
    for (let sent = 0; sent <= HPGL.length; sent++) {
      const text = HPGL.slice(0, sent) + finishPair(HPGL, sent)
      expect(text === '' || text.endsWith(';')).toBe(true)
      expect(pairs(HPGL)).toEqual(expect.arrayContaining(pairs(text)))
    }
  })
})

describe('streamHpgl', () => {
  it('sends everything in chunks and reports progress', async () => {
    const port = await openFake()
    const onProgress = vi.fn()
    const result = await streamHpgl(port, HPGL, options({ onProgress }))
    expect(result).toEqual({ status: 'complete', sentBytes: HPGL.length, bladeLifted: true })
    expect(port.text).toBe(HPGL)
    expect(port.received.every((chunk) => chunk.length <= 8)).toBe(true)
    expect(onProgress).toHaveBeenLastCalledWith(HPGL.length, HPGL.length)
    expect(port.writable!.locked).toBe(false)
  })

  it('waits for the wire as well as the pacing delay', async () => {
    const port = await openFake()
    const sleep = vi.fn(tick)
    await streamHpgl(port, 'x'.repeat(20), options({ sleep, now: () => 0 }))
    // No pause after the last chunk.
    expect(sleep.mock.calls).toEqual([[43], [43]])
  })

  it('stops between chunks, completes the pair and lifts the blade', async () => {
    const abort = new AbortController()
    const port = await openFake()
    const result = await streamHpgl(
      port,
      HPGL,
      options({
        signal: abort.signal,
        onProgress: (sent) => {
          if (sent === 24) abort.abort()
        },
      }),
    )
    expect(result).toEqual({ status: 'stopped', sentBytes: 24, bladeLifted: true })
    expect(port.text).toBe('IN;PA;SP1;PU100,200;PD300,400;PU;')
    expect(port.writable!.locked).toBe(false)
  })

  /** Blocks the second write, as flow control does when the cutter is full. */
  async function blockedPort() {
    let release = () => {}
    const port = await openFake((index) =>
      index === 1 ? new Promise<void>((resolve) => (release = resolve)) : undefined,
    )
    return { port, release: () => release() }
  }

  it('waits for a blocked cutter instead of cutting a coordinate short', async () => {
    const { port, release } = await blockedPort()
    const abort = new AbortController()
    const settled = vi.fn()
    // 14 bytes ends the second chunk inside "PU100,200".
    const job = streamHpgl(port, HPGL, options({ chunkSizeBytes: 7, signal: abort.signal }))
    void job.then(settled)
    await tick()
    await tick()
    abort.abort()
    await tick()
    await tick()
    expect(settled).not.toHaveBeenCalled()
    release()
    expect(await job).toEqual({ status: 'stopped', sentBytes: 14, bladeLifted: true })
    expect(port.text).toBe('IN;PA;SP1;PU100,200;PU;')
  })

  it('gives up on a blocked cutter when forced, without claiming a lift', async () => {
    const { port } = await blockedPort()
    const abort = new AbortController()
    const force = new AbortController()
    const job = streamHpgl(port, HPGL, options({ signal: abort.signal, force: force.signal }))
    await tick()
    await tick()
    abort.abort()
    force.abort()
    expect(await job).toMatchObject({ status: 'stopped', bladeLifted: false })
    expect(port.text).toBe(HPGL.slice(0, 8))
  })

  it('holds while paused and can stop from there', async () => {
    const gate = new PauseGate()
    const abort = new AbortController()
    const port = await openFake()
    const onProgress = (sent: number) => {
      if (sent === 8) gate.pause()
      if (sent === 16) {
        gate.pause()
        setTimeout(() => abort.abort(), 0)
      }
    }
    const job = streamHpgl(port, HPGL, options({ gate, signal: abort.signal, onProgress }))
    await tick()
    await tick()
    await tick()
    expect(port.text).toHaveLength(8)
    gate.resume()
    expect(await job).toMatchObject({ status: 'stopped', sentBytes: 16, bladeLifted: true })
    expect(port.text.endsWith('PU;')).toBe(true)
  })

  it('rejects when the port fails', async () => {
    const port = await openFake((index) => {
      if (index === 1) throw new Error('device lost')
    })
    await expect(streamHpgl(port, HPGL, options())).rejects.toThrow('device lost')
  })
})

describe('serial controller', () => {
  const setup = (port: FakePort, requestPort = async () => port as SerialPortLike) =>
    createSerialController({ support: 'supported', serial: { requestPort } }, () => ({
      sleep: tick,
      dispose: () => {},
    }))
  const pacing = { chunkSizeBytes: 8, interChunkDelayMs: 0 }

  it('connects, sends and disconnects', async () => {
    const port = new FakePort()
    const cutter = setup(port)
    expect(await cutter.connect({ ...settings, flowControl: 'hardware' })).toBe(true)
    expect(port.opened).toMatchObject({ baudRate: 9600, flowControl: 'hardware' })
    await cutter.send('badge', HPGL, pacing)
    expect(cutter.store.get().transmission).toMatchObject({ phase: 'complete', sentBytes: 48 })
    await cutter.disconnect()
    expect(port.closed).toBe(true)
    expect(cutter.store.get().status).toBe('disconnected')
    expect(cutter.store.get().error).toBeNull()
  })

  it('treats closing the port list as a change of mind', async () => {
    const cutter = setup(new FakePort(), async () => {
      throw Object.assign(new Error('none'), { name: 'NotFoundError' })
    })
    expect(await cutter.connect(settings)).toBe(false)
    expect(cutter.store.get()).toMatchObject({ status: 'disconnected', error: null })
  })

  it('explains a port that will not open and allows another try', async () => {
    const port = new FakePort()
    port.openError = new Error('busy')
    const cutter = setup(port)
    expect(await cutter.connect(settings)).toBe(false)
    expect(cutter.store.get().error).toContain('busy')
    port.openError = null
    expect(await cutter.connect(settings)).toBe(true)
    expect(cutter.store.get().error).toBeNull()
  })

  it('lifts the blade before disconnecting mid-job', async () => {
    const port = new FakePort()
    const cutter = setup(port)
    await cutter.connect(settings)
    const job = cutter.send('badge', HPGL, pacing)
    await tick()
    expect(isBusy(cutter.store.get())).toBe(true)
    await cutter.disconnect()
    await job
    expect(port.text.endsWith('PU;')).toBe(true)
    expect(cutter.store.get()).toMatchObject({
      status: 'disconnected',
      transmission: { phase: 'stopped' },
    })
  })

  it('closes the port after a forced stop', async () => {
    const port = new FakePort((index) => (index === 1 ? new Promise<void>(() => {}) : undefined))
    const cutter = setup(port)
    await cutter.connect(settings)
    const job = cutter.send('badge', HPGL, pacing)
    await tick()
    await tick()
    cutter.stop()
    await tick()
    expect(cutter.store.get().transmission?.phase).toBe('stopping')
    cutter.stop()
    await job
    expect(port.closed).toBe(true)
    expect(cutter.store.get().error).toContain('blade lift was not sent')
    expect(isBusy(cutter.store.get())).toBe(false)
  })

  it('sends a second job on the same connection', async () => {
    const port = new FakePort()
    const cutter = setup(port)
    await cutter.connect(settings)
    await cutter.send('one', HPGL, pacing)
    await cutter.send('two', HPGL, pacing)
    expect(port.text).toBe(HPGL + HPGL)
  })

  it('recovers when the cutter is unplugged mid-job', async () => {
    const port = new FakePort((index) => {
      if (index < 1) return
      port.lost?.()
      throw new Error('gone')
    })
    const cutter = setup(port)
    await cutter.connect(settings)
    await cutter.send('badge', HPGL, pacing)
    expect(cutter.store.get()).toMatchObject({
      status: 'disconnected',
      transmission: { phase: 'failed' },
    })
    expect(cutter.store.get().error).toContain('unplugged')
    expect(isBusy(cutter.store.get())).toBe(false)
  })

  it('closes the port after a failed write', async () => {
    const port = new FakePort((index) => {
      if (index === 1) throw new Error('framing')
    })
    const cutter = setup(port)
    await cutter.connect(settings)
    await cutter.send('badge', HPGL, pacing)
    expect(port.closed).toBe(true)
    expect(cutter.store.get().error).toContain('framing')
    expect(cutter.store.get().transmission?.phase).toBe('failed')
  })
})
