/**
 * Whole projects as links. The data sits after the # of the address, which
 * browsers never send to a server.
 */
import type { Project } from '../core/project'

const PREFIX = '#project=1.'

/** Longer links get cut off by some chat and mail programs. */
export const MAX_SHARE_URL_LENGTH = 8000
/** Stops a small, hostile link from unpacking into something enormous. */
export const MAX_UNPACKED_BYTES = 4 * 1024 * 1024

export type ShareResult =
  | { readonly ok: true; readonly url: string }
  /** The link would be too long. Save a project file instead. */
  | { readonly ok: false; readonly length: number }

export class ShareLinkError extends Error {
  override readonly name = 'ShareLinkError'
}

async function readAll(stream: ReadableStream<Uint8Array>, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > limit) {
      void reader.cancel().catch(() => {})
      throw new ShareLinkError('The link holds too much data.')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}

const streamOf = (bytes: Uint8Array) => new Blob([bytes as Uint8Array<ArrayBuffer>]).stream()

/** `pageUrl` is the address of the studio. Anything after its # is replaced. */
export async function createShareUrl(project: Project, pageUrl: string): Promise<ShareResult> {
  const text = new TextEncoder().encode(JSON.stringify(project))
  const packed = await readAll(
    streamOf(text).pipeThrough(new CompressionStream('deflate-raw')),
    Infinity,
  )
  const url = `${pageUrl.split('#')[0]}${PREFIX}${toBase64Url(packed)}`
  return url.length <= MAX_SHARE_URL_LENGTH && text.length <= MAX_UNPACKED_BYTES
    ? { ok: true, url }
    : { ok: false, length: url.length }
}

export const isShareHash = (hash: string) => hash.startsWith('#project=')

/**
 * Unpacks the project file text in a link. The text comes from whoever made the
 * link, so parse it like any other file. Throws ShareLinkError.
 */
export async function readShareHash(hash: string): Promise<string> {
  if (!hash.startsWith(PREFIX)) {
    throw new ShareLinkError('It was made by a different version of webcut.')
  }
  try {
    const data = hash.slice(PREFIX.length).replaceAll('-', '+').replaceAll('_', '/')
    const bytes = Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0))
    const text = await readAll(
      streamOf(bytes).pipeThrough(new DecompressionStream('deflate-raw')),
      MAX_UNPACKED_BYTES,
    )
    return new TextDecoder('utf-8', { fatal: true }).decode(text)
  } catch (error) {
    if (error instanceof ShareLinkError) throw error
    throw new ShareLinkError('The link is incomplete or damaged.')
  }
}
