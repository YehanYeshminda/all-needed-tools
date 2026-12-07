import { useSyncExternalStore } from 'react'

export const OFFLINE = "Couldn't reach the server. Try again."

/** The message for an error response with no JSON `error` (a proxy in front of a stopped server answers 502–504). */
export const statusMessage = (status: number) => (status >= 502 && status <= 504 ? OFFLINE : `Server error ${status}`)

/** A request the server answered with an error. `body` is its JSON (`error`, plus extras like `line`). */
export class ApiError extends Error {
  body: Record<string, unknown>
  constructor(message: string, body: Record<string, unknown> = {}) {
    super(message)
    this.body = body
  }
}

type UploadOptions = {
  /** 0 to 1 while sending. 1 means everything is sent and the server is working on it. */
  onProgress?: (sent: number) => void
  signal?: AbortSignal
}

/** POST that reports upload progress, which fetch can't. Resolves with the response body. */
export function upload(url: string, body: XMLHttpRequestBodyInit, { onProgress, signal }: UploadOptions = {}) {
  return new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.responseType = 'blob'
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    xhr.upload.onload = () => onProgress?.(1)
    xhr.onload = async () => {
      if (xhr.status < 300) return resolve(xhr.response)
      const body = await (xhr.response as Blob).text().then(JSON.parse).catch(() => ({}))
      reject(new ApiError(typeof body.error === 'string' ? body.error : statusMessage(xhr.status), body))
    }
    xhr.onerror = () => reject(new Error(OFFLINE))
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'))
    if (signal?.aborted) return reject(new DOMException('Aborted', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort(), { once: true })
    xhr.send(body)
  })
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

export type Limits = { json_bytes: number; image_bytes: number; pdf_total_bytes: number; pdf_max_files: number }

let limits: Limits | null = null
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()

/** Fetches the server's limits once. Safe to call again: retries only if the last try failed. */
export function loadLimits() {
  loading ??= fetch('/api/config')
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((c: { limits: Limits }) => {
      limits = c.limits
      listeners.forEach((l) => l())
    })
    .catch(() => {
      loading = null
    })
}
loadLimits()

/** Upload limits exactly as the server enforces them; null until the server has answered. */
export const useLimits = () =>
  useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    },
    () => limits,
  )
