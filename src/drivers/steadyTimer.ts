/**
 * A sleep that keeps time in background tabs. Browsers slow page timers down to
 * as little as one per minute there, which would starve a cutter mid-job. Timers
 * in a worker are not slowed.
 */
export function createSteadyTimer(): { sleep: (ms: number) => Promise<void>; dispose: () => void } {
  const plain = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
  const waiting = new Map<number, () => void>()
  let worker: Worker
  let url = ''
  let broken = false
  try {
    const source = 'onmessage=(e)=>setTimeout(()=>postMessage(e.data.id),e.data.ms)'
    url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }))
    worker = new Worker(url)
  } catch {
    if (url) URL.revokeObjectURL(url)
    return { sleep: plain, dispose: () => {} }
  }

  const releaseAll = () => {
    for (const release of waiting.values()) release()
    waiting.clear()
  }
  worker.onmessage = (event: MessageEvent<number>) => {
    waiting.get(event.data)?.()
    waiting.delete(event.data)
  }

  let nextId = 0
  const sleep = (ms: number) => {
    if (broken) return plain(ms)
    return new Promise<void>((resolve) => {
      const id = nextId++
      waiting.set(id, resolve)
      worker.postMessage({ id, ms })
    })
  }
  worker.onerror = () => {
    // Fall back to page timers, giving anything already waiting a full pause.
    broken = true
    setTimeout(releaseAll, 1000)
  }
  return {
    sleep,
    dispose: () => {
      worker.terminate()
      URL.revokeObjectURL(url)
      releaseAll()
    },
  }
}
