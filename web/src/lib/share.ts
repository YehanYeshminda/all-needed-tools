import { ApiError, statusMessage, upload } from '@/lib/api'

// Shares are encrypted here, in the browser, with a new AES-256-GCM key each. The key goes in the link after the #,
// which browsers never send to a server, so the server and its storage only ever hold ciphertext.
// A share is the encryption of [2-byte name length][name as UTF-8][content].

export type Expiry = 1 | 24 | 168
export const EXPIRIES: [Expiry, string][] = [
  [1, '1 hour'],
  [24, '1 day'],
  [168, '7 days'],
]

// A loop, not fromCharCode(...bytes): spreading a big array overflows the call stack.
export const b64url = (bytes: Uint8Array) => btoa(bytes.reduce((s, b) => s + String.fromCharCode(b), '')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))

/** A new 256-bit key, as the text that goes in a link. */
export const newKey = () => b64url(crypto.getRandomValues(new Uint8Array(32)))

/** AES-256-GCM: the 12-byte IV, then the ciphertext and tag. */
export async function encrypt(keyText: string, plain: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', fromB64url(keyText), 'AES-GCM', false, ['encrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain as Uint8Array<ArrayBuffer>))
  const out = new Uint8Array(12 + sealed.length)
  out.set(iv)
  out.set(sealed, 12)
  return out
}

/** Opens what `encrypt` made. Throws if the key is wrong or the bytes were changed. */
export async function decrypt(keyText: string, bytes: Uint8Array) {
  const key = await crypto.subtle.importKey('raw', fromB64url(keyText), 'AES-GCM', false, ['decrypt'])
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, key, bytes.slice(12)))
}

async function seal(name: string, content: Uint8Array) {
  const key = newKey()
  const nameBytes = new TextEncoder().encode(name).slice(0, 1000)
  const plain = new Uint8Array(2 + nameBytes.length + content.length)
  new DataView(plain.buffer).setUint16(0, nameBytes.length)
  plain.set(nameBytes, 2)
  plain.set(content, 2 + nameBytes.length)
  return { blob: new Blob([await encrypt(key, plain)]), key }
}

async function unseal(bytes: ArrayBuffer, key: string) {
  const plain = await decrypt(key, new Uint8Array(bytes))
  const length = new DataView(plain.buffer).getUint16(0)
  return { name: new TextDecoder().decode(plain.subarray(2, 2 + length)), content: plain.subarray(2 + length) }
}

/** Encrypts and uploads; resolves with the link to hand out and when it stops working. */
export async function share(kind: 'file' | 'secret', name: string, content: Uint8Array, opts: { views: number; hours: Expiry; limit?: number; onProgress?: (sent: number) => void; signal?: AbortSignal }) {
  const { blob, key } = await seal(name, content)
  if (opts.limit && blob.size > opts.limit) throw new Error('That’s more than can be shared at once.')
  const res = await upload(`/api/share?kind=${kind}&views=${opts.views}&hours=${opts.hours}`, blob, { onProgress: opts.onProgress, signal: opts.signal })
  const { id, expires_at } = JSON.parse(await res.text()) as { id: string; expires_at: string }
  return { link: `${location.origin}/s/${id}#${key}`, expires: new Date(expires_at) }
}

export type ShareInfo = { kind: 'file' | 'secret'; size: number; views_left: number; expires_at: string }

async function call(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  if (res.ok) return res
  const body = await res.json().catch(() => ({}))
  throw new ApiError(typeof body.error === 'string' ? body.error : statusMessage(res.status), body)
}

/** What a link holds, without using up an opening. */
export const shareInfo = async (id: string): Promise<ShareInfo> => (await call(`/api/share/${id}`)).json()

/** Uses up one opening and decrypts it. */
export async function openShare(id: string, key: string) {
  const res = await call(`/api/share/${id}/open`, { method: 'POST' })
  const left = Number(res.headers.get('X-Views-Left') ?? 0)
  try {
    return { ...(await unseal(await res.arrayBuffer(), key)), left }
  } catch {
    throw new Error('The key in this link doesn’t open it. Check the whole link was copied, including the part after #.')
  }
}

export const formatWhen = (d: Date) => d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Hands decrypted bytes to the browser as a download. */
export function saveFile(name: string, content: Uint8Array) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content as Uint8Array<ArrayBuffer>]))
  a.download = name || 'download'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
