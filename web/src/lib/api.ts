import { useEffect, useState, useSyncExternalStore } from 'react'

export const OFFLINE = "Couldn't reach the server. Try again."

/** The message for an error response with no JSON `error` (a proxy in front of a stopped server answers 502–504). */
export const statusMessage = (status: number) =>
  status >= 502 && status <= 504 ? OFFLINE : status === 413 ? 'That’s more than the server takes at once. Try less text or a smaller file.' : `Server error ${status}`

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
  headers?: Record<string, string>
}

/** POST that reports upload progress, which fetch can't. Resolves with the response body: a File when the server names it (Content-Disposition). */
export function upload(url: string, body: XMLHttpRequestBodyInit, { onProgress, signal, headers = {} }: UploadOptions = {}) {
  return new Promise<Blob>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v)
    xhr.responseType = 'blob'
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
    xhr.upload.onload = () => onProgress?.(1)
    xhr.onload = async () => {
      if (xhr.status < 300) {
        const name = /filename="?([^";]+)/.exec(xhr.getResponseHeader('Content-Disposition') ?? '')?.[1]
        return resolve(name ? new File([xhr.response], name, { type: xhr.response.type }) : xhr.response)
      }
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

/** POSTs `body` (JSON, or raw text) a moment after it stops changing, and gives back the latest answer: the last good one stays while the next is on its way. A null body asks nothing. */
export function useAnswer<T>(url: string, body: string | null, delay = 150) {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' })
  useEffect(() => {
    if (body === null) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal })
        const json = await res.json().catch(() => null)
        // Stopped while the answer was arriving: a newer question is on its way, so this half-read one doesn't count.
        if (ctrl.signal.aborted) return
        if (!res.ok) throw new Error(json?.error ?? statusMessage(res.status))
        setState({ data: json, error: '' })
      } catch (e) {
        if (!ctrl.signal.aborted) setState((s) => ({ ...s, error: e instanceof TypeError ? OFFLINE : (e as Error).message }))
      }
    }, delay)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [url, body, delay])
  return body === null ? { data: null, error: '' } : state
}

export const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

export type Limits = { text_bytes: number; hash_bytes: number; table_bytes: number; base64_bytes: number; image_bytes: number; pdf_total_bytes: number; pdf_max_files: number; pdf_max_images: number; watermark_max_photos: number; share_bytes: number }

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

const subscribeLimits = (cb: () => void) => {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}
/** Upload limits exactly as the server enforces them; null until the server has answered. */
export const useLimits = () => useSyncExternalStore(subscribeLimits, () => limits)

export type Health = { ok: boolean; ms?: number; version?: string; uptimeSecs?: number }

let health: Health | null = null
let poll: ReturnType<typeof setInterval> | undefined
const healthListeners = new Set<() => void>()

/** Asks the server how it is, and tells everything showing the status. */
export async function checkHealth() {
  const start = performance.now()
  try {
    const res = await fetch('/api/health', { cache: 'no-store' })
    const body = await res.json()
    health = { ok: res.ok, ms: Math.round(performance.now() - start), version: body.version, uptimeSecs: body.uptime_secs }
    if (res.ok) loadLimits() // in case the server was down when the app loaded
  } catch {
    health = { ok: false }
  }
  healthListeners.forEach((l) => l())
}

// One shared poll (every 30 s and on window focus) while anything on screen shows the status.
const subscribeHealth = (cb: () => void) => {
  healthListeners.add(cb)
  if (healthListeners.size === 1) {
    checkHealth()
    poll = setInterval(checkHealth, 30_000)
    addEventListener('focus', checkHealth)
  }
  return () => {
    healthListeners.delete(cb)
    if (healthListeners.size) return
    clearInterval(poll)
    removeEventListener('focus', checkHealth)
  }
}
/** Live server status; null until the first check answers. */
export const useHealth = () => useSyncExternalStore(subscribeHealth, () => health)
