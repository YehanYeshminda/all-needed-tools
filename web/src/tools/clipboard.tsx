import { RealtimeClient } from '@supabase/realtime-js'
import { Check, Copy, Download, FileUp, RefreshCw, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Head, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useLimits } from '@/lib/api'
import { useDropTarget } from '@/lib/incoming-files'
import { b64url, decrypt, encrypt, fromB64url, newKey, openShare, saveFile, share } from '@/lib/share'
import { cn, formatBytes } from '@/lib/utils'

// A room is a Supabase Realtime channel the devices with its link share. Everything sent in it is encrypted with the
// room key from the link's #fragment first, so Supabase relays only ciphertext, and nothing is stored: items live on the
// devices that are open. Files go up as a Send files share (1 hour, 20 downloads) and only their link goes in the room.

type Item = { id: string; at: number; from: string; text?: string; file?: { name: string; size: number; link: string } }
type Room = { id: string; key: string }

const STORE = 'all-tools:clipboard'
const MAX_TEXT = 50_000 // well inside Realtime's message size limit once encrypted
const KEEP = 30 // items kept, and sent to a device as it joins

const newRoom = (): Room => ({ id: b64url(crypto.getRandomValues(new Uint8Array(16))), key: newKey() })
const roomLink = (r: Room) => `${location.origin}/clipboard#${r.id}.${r.key}`
/** The room in the link, else the last one used here, else a new one. */
function readRoom(): Room {
  const [id, key] = (location.hash.slice(1) || localStorage.getItem(STORE) || '').split('.')
  return id && key ? { id, key } : newRoom()
}

const merge = (now: Item[], item: Item) => (now.some((i) => i.id === item.id) ? now : [...now, item].sort((a, b) => b.at - a.at).slice(0, KEEP))

/** "Android · Chrome": enough to tell your devices apart. */
const device = (() => {
  const ua = navigator.userAgent
  const os = [['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Android', 'Android'], ['Mac', 'Mac'], ['Windows', 'Windows'], ['Linux', 'Linux']].find(([k]) => ua.includes(k))?.[1] ?? 'Device'
  const browser = [['Edg/', 'Edge'], ['Firefox', 'Firefox'], ['Chrome', 'Chrome'], ['Safari', 'Safari']].find(([k]) => ua.includes(k))?.[1]
  return browser ? `${os} · ${browser}` : os
})()

export default function Clipboard() {
  const limits = useLimits()
  const [room, setRoom] = useState(readRoom)
  const [items, setItems] = useState<Item[]>([])
  const [devices, setDevices] = useState(0)
  const [status, setStatus] = useState<'connecting' | 'live' | 'off' | 'error'>('connecting')
  const [text, setText] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState('')
  const sendItem = useRef<((item: Item) => Promise<unknown>) | null>(null)
  const latest = useRef<Item[]>([])

  useEffect(() => {
    latest.current = items
  }, [items])

  function switchRoom(next: Room) {
    setRoom(next)
    setItems([])
    setDevices(0)
    setStatus('connecting')
  }

  // The room goes in the address bar (so it can be copied from there too) and is remembered for next time.
  useEffect(() => {
    history.replaceState(null, '', `/clipboard#${room.id}.${room.key}`)
    localStorage.setItem(STORE, `${room.id}.${room.key}`)
    const onHash = () => location.hash.slice(1) !== `${room.id}.${room.key}` && switchRoom(readRoom())
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [room])

  useEffect(() => {
    let url = ''
    fetch('/api/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: roomLink(room), format: 'svg', size: 512, ecc: 'M' }) })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => setQr((url = URL.createObjectURL(b))))
      .catch(() => setQr(''))
    return () => URL.revokeObjectURL(url)
  }, [room])

  useEffect(() => {
    let client: RealtimeClient | undefined
    let gone = false
    fetch('/api/config')
      .then((r) => r.json())
      .then(({ realtime }: { realtime: { url: string; key: string } | null }) => {
        if (gone) return
        if (!realtime) return setStatus('off')
        client = new RealtimeClient(`${realtime.url.replace(/^http/, 'ws')}/realtime/v1`, { params: { apikey: realtime.key } })
        const ch = client.channel(`clipboard:${room.id}`, { config: { broadcast: { self: false }, presence: { key: crypto.randomUUID() } } })
        const send = async (item: Item) => ch.send({ type: 'broadcast', event: 'item', payload: { data: b64url(await encrypt(room.key, new TextEncoder().encode(JSON.stringify(item)))) } })
        ch.on('broadcast', { event: 'item' }, async ({ payload }) => {
          try {
            const item = JSON.parse(new TextDecoder().decode(await decrypt(room.key, fromB64url(payload.data)))) as Item
            if (typeof item.id === 'string' && (typeof item.text === 'string' || item.file)) setItems((now) => merge(now, item))
          } catch {
            // Not sealed with this room's key: ignore it.
          }
        })
          // A device that just joined asks for what's been sent so far.
          .on('broadcast', { event: 'hello' }, () => latest.current.forEach(send))
          .on('presence', { event: 'sync' }, () => setDevices(Object.keys(ch.presenceState()).length))
          .subscribe((s) => {
            if (gone) return
            if (s === 'SUBSCRIBED') {
              setStatus('live')
              ch.track({ device })
              ch.send({ type: 'broadcast', event: 'hello', payload: {} })
            } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') setStatus('error')
          })
        sendItem.current = send
      })
      .catch(() => !gone && setStatus('error'))
    return () => {
      gone = true
      sendItem.current = null
      client?.disconnect()
    }
  }, [room])

  function post(item: Omit<Item, 'id' | 'at' | 'from'>) {
    if (!sendItem.current) return toast.error('Not connected yet. Try again in a moment.')
    const full = { ...item, id: crypto.randomUUID(), at: Date.now(), from: device }
    setItems((now) => merge(now, full))
    sendItem.current(full)
  }

  /** True if it went. */
  function postText(t: string) {
    if (!t.trim() || !sendItem.current) return false
    if (t.length > MAX_TEXT) {
      toast.error(`That's ${t.length.toLocaleString()} characters. Up to ${MAX_TEXT.toLocaleString()} go at once; use Send files for more.`)
      return false
    }
    post({ text: t })
    return true
  }

  async function sendFiles(files: File[]) {
    for (const f of files) {
      if (limits && f.size > limits.share_bytes) {
        toast.error(`${f.name} is ${formatBytes(f.size)}. The limit is ${formatBytes(limits.share_bytes)}.`)
        continue
      }
      setSent(0)
      try {
        const { link } = await share('file', f.name, new Uint8Array(await f.arrayBuffer()), { views: 20, hours: 1, limit: limits?.share_bytes, onProgress: setSent })
        post({ file: { name: f.name, size: f.size, link } })
      } catch (e) {
        toast.error((e as Error).message)
      } finally {
        setSent(null)
      }
    }
  }

  async function download(file: NonNullable<Item['file']>) {
    try {
      const u = new URL(file.link)
      const got = await openShare(u.pathname.split('/').pop() ?? '', u.hash.slice(1))
      saveFile(got.name || file.name, got.content)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  function copy(value: string, what: string) {
    navigator.clipboard.writeText(value).then(() => {
      setCopied(what)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  // Pasting anywhere outside a text box sends it: text as it is, pictures and files as files.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (files.length) {
        e.preventDefault()
        return void sendFiles(files)
      }
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]')) return
      e.preventDefault()
      postText(e.clipboardData?.getData('text') ?? '')
    }
    addEventListener('paste', onPaste)
    return () => removeEventListener('paste', onPaste)
  })

  const drop = useDropTarget(sendFiles)

  if (status === 'off') return <p className="text-sm text-muted-foreground">The live clipboard isn't set up on this server.</p>

  return (
    <div {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="Send">{text && `${text.length.toLocaleString()} characters`}</Head>
        <Textarea
          aria-label="Text to send"
          placeholder="Type or paste here, then Send (Ctrl+Enter). Or paste anywhere on the page, or drop files."
          className="field-sizing-fixed h-24 shrink-0 resize-none font-mono text-sm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && postText(text)) setText('')
          }}
        />
        <div className="flex gap-2">
          <Button disabled={!text.trim() || status !== 'live'} onClick={() => postText(text) && setText('')}>
            <Send />
            Send
          </Button>
          <Button variant="outline" asChild>
            <label className={cn('cursor-pointer', (sent !== null || status !== 'live') && 'pointer-events-none opacity-50')}>
              <FileUp />
              Send files
              <input
                type="file"
                multiple
                className="sr-only"
                onChange={(e) => {
                  sendFiles([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
        </div>
        {sent !== null && <UploadProgress sent={sent} working="Saving…" />}

        <Head label="In this room">{items.length > 0 && `${items.length} of the last ${KEEP}`}</Head>
        {items.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing yet. What any device here sends shows up on all of them.</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto border-b">
            {items.map((item) => (
              <li key={item.id} className="space-y-1.5 px-2 py-2.5">
                <div className="flex items-center gap-3 font-mono text-xs text-muted-foreground">
                  <span>{item.from}</span>
                  <span>{new Date(item.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}</span>
                  <span className="ml-auto" />
                  {item.file ? (
                    <Button variant="ghost" size="icon-xs" aria-label={`Download ${item.file.name}`} onClick={() => item.file && download(item.file)}>
                      <Download />
                    </Button>
                  ) : (
                    <Button variant="ghost" size="icon-xs" aria-label="Copy" onClick={() => copy(item.text ?? '', item.id)}>
                      {copied === item.id ? <Check /> : <Copy />}
                    </Button>
                  )}
                </div>
                {item.file ? (
                  <p className="flex gap-3 text-sm">
                    <span className="min-w-0 flex-1 truncate font-mono" title={item.file.name}>
                      {item.file.name}
                    </span>
                    <span className="font-mono text-xs text-muted-foreground">{formatBytes(item.file.size)}</span>
                  </p>
                ) : (
                  <pre className="max-h-40 overflow-auto font-mono text-sm break-words whitespace-pre-wrap">{item.text}</pre>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Join from another device" />
          <div className="aspect-square w-full max-w-60 bg-white p-3">{qr && <img src={qr} alt="QR code of this room's link" className="size-full" />}</div>
          <p role="status" className={cn('text-sm', status === 'error' && 'text-destructive')}>
            {status === 'connecting'
              ? 'Connecting…'
              : status === 'error'
                ? "Couldn't connect. Check your connection, then reload."
                : devices > 1
                  ? `${devices} devices here now.`
                  : 'Only this device so far. Scan the code with your phone’s camera.'}
          </p>
          <Button variant="outline" className="w-full" onClick={() => copy(roomLink(room), 'link')}>
            {copied === 'link' ? <Check /> : <Copy />}
            {copied === 'link' ? 'Copied' : 'Copy room link'}
          </Button>
        </section>

        <div className="mt-auto space-y-2">
          <p className="text-xs text-muted-foreground">Anyone with the link can join, so share it only with your own devices. Nothing is stored: text lives on the open devices, and files are deleted after an hour.</p>
          <Button variant="outline" className="w-full" onClick={() => switchRoom(newRoom())}>
            <RefreshCw />
            New room
          </Button>
        </div>
      </aside>
    </div>
  )
}
