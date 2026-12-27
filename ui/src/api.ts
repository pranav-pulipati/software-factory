import type { FactoryEvent } from '../../src/kernel/types.ts'

const KEY = 'factory.token'

/** The token arrives as /#token=..., maybe with the page to open as &at=..., is kept locally and removed from the address bar. */
export function takeToken(): void {
  const m = location.hash.match(/(?:^#\/?|&)token=([^&]+)/)
  if (!m?.[1]) return
  localStorage.setItem(KEY, decodeURIComponent(m[1]))
  history.replaceState(
    null,
    '',
    location.pathname + location.search + '#/' + decodeURIComponent(location.hash.match(/&at=([\w%.-]*)/)?.[1] ?? ''),
  )
}
const token = () => localStorage.getItem(KEY) ?? ''

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}
export const OFFLINE = 0

export async function request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response
  try {
    res = await fetch('/api' + path, {
      method,
      signal: signal ?? null,
      headers: { authorization: `Bearer ${token()}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      body: body === undefined ? null : JSON.stringify(body),
    })
  } catch (e) {
    if (signal?.aborted) throw e
    throw new ApiError('The Factory server is not reachable.', OFFLINE)
  }
  if (res.ok) return res
  const text = await res.text()
  let message = ''
  try {
    message = (JSON.parse(text) as { error?: string }).error ?? ''
  } catch {
    /* not from the server */
  }
  // A proxy in front of a stopped server answers 5xx without the server's error shape.
  if (!message && res.status >= 500) throw new ApiError('The Factory server is not reachable.', OFFLINE)
  if (res.status === 401) message = 'This page has no valid access token. Open Factory from the link the server prints.'
  throw new ApiError(message || `The request failed with status ${res.status}.`, res.status)
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await request(method, path, body)
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}
export const get = <T>(path: string) => api<T>('GET', path)
export const post = <T = unknown>(path: string, body: unknown = {}) => api<T>('POST', path, body)

/** Read a held-open body chunk by chunk until it ends or the signal aborts. */
export async function readChunks(res: Response, onChunk: (c: Uint8Array) => void): Promise<void> {
  const reader = res.body?.getReader()
  if (!reader) return
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    onChunk(value)
  }
}

export async function stream(
  query: string,
  signal: AbortSignal,
  onOpen: () => void,
  onEvent: (e: FactoryEvent) => void,
  onBeat: () => void,
) {
  const res = await request('GET', '/stream' + query, undefined, signal)
  onOpen()
  const decoder = new TextDecoder()
  let buffer = ''
  await readChunks(res, (chunk) => {
    onBeat()
    buffer += decoder.decode(chunk, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      if (!line.trim()) continue
      try {
        const e = JSON.parse(line) as FactoryEvent
        if (e.type !== 'ping') onEvent(e)
      } catch {
        /* a partial or foreign line is not worth dropping the stream for */
      }
    }
  })
}
