import { Check, Copy, Download, Eraser, Pencil, RefreshCw, Send, Webhook } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ApiError, OFFLINE, statusMessage } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { realtimeClient } from '@/lib/realtime'
import { formatWhen, saveFile } from '@/lib/share'
import { cn, formatBytes } from '@/lib/utils'

type Hook = { id: string; token: string }
/** What the URL answers every request with (a CORS preflight always gets 204). */
type Answer = { status: number; type: string; body: string; delay_ms: number }
const TYPES = ['application/json', 'text/plain', 'text/html', 'application/xml']
const DELAYS: [number, string][] = [
  [0, 'None'],
  [500, '0.5 s'],
  [2000, '2 s'],
  [5000, '5 s'],
]

type Req = { id: number; method: string; path: string; query: string; headers: [string, string][]; body: string; body_base64: boolean; size: number; ip: string | null; created_at: string }

const STORE = 'all-tools:webhook'
const hookUrl = (h: Hook) => `${location.origin}/h/${h.id}`

/** The URL in the page's link (so it opens on another device too), else the last one made here. */
function readHook(): Hook | null {
  const [id, token] = (location.hash.slice(1) || localStorage.getItem(STORE) || '').split('.')
  return id && token ? { id, token } : null
}

async function api(path: string, hook: Hook, init: RequestInit = {}) {
  const res = await fetch(path, { ...init, headers: { ...(init.headers as Record<string, string>), 'X-Token': hook.token } }).catch(() => Promise.reject(new Error(OFFLINE)))
  if (res.ok) return res
  const body = await res.json().catch(() => ({}))
  throw new ApiError(typeof body.error === 'string' ? body.error : statusMessage(res.status), { ...body, status: res.status })
}

const isJson = (text: string) => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** The body as readable as it gets: JSON indented, a form as name = value lines, else as sent. */
function readable(r: Req) {
  try {
    return JSON.stringify(JSON.parse(r.body), null, 2)
  } catch {
    const type = r.headers.find(([k]) => k === 'content-type')?.[1] ?? ''
    return type.includes('x-www-form-urlencoded') ? [...new URLSearchParams(r.body)].map(([k, v]) => `${k} = ${v}`).join('\n') : r.body
  }
}

export default function WebhookInspector() {
  const [hook, setHook] = useState(readHook)
  const [expires, setExpires] = useState('')
  const [requests, setRequests] = useState<Req[]>([])
  const [picked, setPicked] = useState<number | null>(null)
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState('')
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [draft, setDraft] = useState<Answer | null>(null) // set while editing

  function switchHook(next: Hook | null) {
    setHook(next)
    setRequests([])
    setPicked(null)
    setLive(false)
    setAnswer(null)
    setDraft(null)
    if (next) localStorage.setItem(STORE, `${next.id}.${next.token}`)
    else localStorage.removeItem(STORE)
    history.replaceState(null, '', next ? `#${next.id}.${next.token}` : location.pathname)
  }

  const load = useCallback(async () => {
    if (!hook) return
    try {
      const data = (await (await api(`/api/hooks/${hook.id}`, hook)).json()) as { expires_at: string; response: Answer; requests: Req[] }
      setExpires(data.expires_at)
      setAnswer(data.response)
      setRequests(data.requests)
    } catch (e) {
      if ((e as ApiError).body?.status === 404) {
        toast.error('That webhook URL has expired. Make a new one.')
        switchHook(null)
      } else toast.error((e as Error).message)
    }
  }, [hook])

  // Loads once listening (so nothing slips between the two), then again each time the server says a request arrived.
  useEffect(() => {
    if (!hook) return
    history.replaceState(null, '', `#${hook.id}.${hook.token}`)
    let gone = false
    let client: Awaited<ReturnType<typeof realtimeClient>> = null
    realtimeClient()
      .then((c) => {
        if (gone) {
          c?.disconnect()
          return
        }
        if (!c) return load() // no Realtime on this server: what's there so far, and Refresh
        client = c
        c.channel(`hook:${hook.id}`)
          .on('broadcast', { event: 'request' }, () => load())
          .subscribe((s) => {
            if (gone) return
            setLive(s === 'SUBSCRIBED')
            if (s === 'SUBSCRIBED') load()
          })
      })
      .catch(() => {
        if (!gone) load()
      })
    return () => {
      gone = true
      client?.disconnect()
    }
  }, [hook, load])

  async function create() {
    setBusy(true)
    try {
      const res = await fetch('/api/hooks', { method: 'POST' })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body.error ?? statusMessage(res.status))
      switchHook({ id: body.id, token: body.token })
    } catch (e) {
      toast.error(e instanceof TypeError ? OFFLINE : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function saveAnswer() {
    if (!hook || !draft) return
    try {
      const res = await api(`/api/hooks/${hook.id}/response`, hook, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft) })
      setAnswer(await res.json())
      setDraft(null)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function clear() {
    if (!hook) return
    try {
      await api(`/api/hooks/${hook.id}/requests`, hook, { method: 'DELETE' })
      setRequests([])
      setPicked(null)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  function copy(value: string, what: string) {
    copyText(value).then(() => {
      setCopied(what)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  if (!hook)
    return (
      <div className="m-auto flex max-w-md flex-col items-center gap-5 p-6 text-center">
        <div className="space-y-1.5">
          <p className="text-xl font-semibold tracking-[-0.01em]">Catch a webhook</p>
          <p className="text-pretty text-muted-foreground">Get a URL to give a service that sends them: Stripe, GitHub, a form, your own app. Every request shows up here the moment it arrives, with its headers and body.</p>
        </div>
        <Button size="lg" disabled={busy} onClick={create}>
          <Webhook />
          {busy ? 'Making one…' : 'Get a webhook URL'}
        </Button>
      </div>
    )

  const url = hookUrl(hook)
  const curl = `curl -X POST ${url} -H 'Content-Type: application/json' -d '{"hello": "world"}'`
  const req = requests.find((r) => r.id === picked) ?? requests[0]
  const stored = req && (req.body_base64 ? Math.floor((req.body.length * 3) / 4) : new TextEncoder().encode(req.body).length)

  return (
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <div className="space-y-2">
          <Head label="Your webhook URL">{expires && `Until ${formatWhen(new Date(expires))}`}</Head>
          <div className="flex gap-2">
            <Input readOnly aria-label="Webhook URL" value={url} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
            <Button className="shrink-0" onClick={() => copy(url, 'url')}>
              {copied === 'url' ? <Check /> : <Copy />}
              {copied === 'url' ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Any method, and any path after it (…/stripe, …/github) so one URL can take several services.</p>
        </div>

        <section className="space-y-2">
          <Head label="It answers">
            {answer && !draft && (
              <Button variant="ghost" size="xs" onClick={() => setDraft(answer)}>
                <Pencil />
                Change
              </Button>
            )}
          </Head>
          {draft ? (
            <div className="space-y-3">
              <div className="grid grid-cols-[5.5rem_1fr] gap-2">
                <Input aria-label="Status code" type="number" min={200} max={599} className="font-mono" value={draft.status} onChange={(e) => setDraft({ ...draft, status: Number(e.target.value) })} />
                <Input aria-label="Content type" list="content-types" className="font-mono text-xs" value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })} />
                <datalist id="content-types">
                  {TYPES.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
              <Textarea aria-label="Response body" className="field-sizing-fixed h-32 resize-y font-mono text-xs" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
              {draft.type.includes('json') && draft.body.trim() && !isJson(draft.body) && <p className="text-xs text-destructive">That isn't valid JSON. It will still be sent exactly as written.</p>}
              <div className="space-y-1.5">
                <p className="text-xs text-muted-foreground">Wait before answering, to see how your app copes with a slow API</p>
                <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={String(draft.delay_ms)} onValueChange={(v) => v && setDraft({ ...draft, delay_ms: Number(v) })} aria-label="Delay">
                  {DELAYS.map(([ms, label]) => (
                    <ToggleGroupItem key={ms} value={String(ms)} className="flex-1">
                      {label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <div className="flex gap-2">
                <Button onClick={saveAnswer}>Save</Button>
                <Button variant="outline" onClick={() => setDraft(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            answer && (
              <div className="space-y-1.5">
                <p className="font-mono text-xs">
                  <span className="font-semibold">{answer.status}</span> · {answer.type}
                  {answer.delay_ms > 0 && ` · after ${answer.delay_ms / 1000} s`}
                </p>
                <pre className="max-h-24 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs break-all whitespace-pre-wrap">{answer.body || '(no body)'}</pre>
              </div>
            )
          )}
        </section>

        {req ? (
          <div className="space-y-4">
            <Head label="Request">{new Date(req.created_at).toLocaleString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit', day: 'numeric', month: 'short' })}</Head>
            {/* Not in the heading: that's all capitals, and paths are case-sensitive. */}
            <p className="font-mono text-sm break-all">
              <span className="font-semibold">{req.method}</span> {req.path}
            </p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs">
              <dt className="text-muted-foreground">From</dt>
              <dd>{req.ip ?? '—'}</dd>
              <dt className="text-muted-foreground">Size</dt>
              <dd>{formatBytes(req.size)}</dd>
              {req.query && (
                <>
                  <dt className="text-muted-foreground">Query</dt>
                  <dd className="break-all">
                    {[...new URLSearchParams(req.query)].map(([k, v], i) => (
                      <div key={i}>
                        {k} = {v}
                      </div>
                    ))}
                  </dd>
                </>
              )}
            </dl>

            <section className="space-y-2">
              <Head label="Body">
                {req.size > 0 && !req.body_base64 && (
                  <Button variant="ghost" size="icon-xs" aria-label="Copy body" onClick={() => copy(req.body, 'body')}>
                    {copied === 'body' ? <Check /> : <Copy />}
                  </Button>
                )}
              </Head>
              {req.size === 0 ? (
                <p className="text-sm text-muted-foreground">No body.</p>
              ) : req.body_base64 ? (
                <Button variant="outline" onClick={() => saveFile(`body-${req.id}`, Uint8Array.from(atob(req.body), (c) => c.charCodeAt(0)))}>
                  <Download />
                  Binary body: download it
                </Button>
              ) : (
                <pre className="max-h-[50svh] overflow-auto rounded-lg border bg-background p-3 font-mono text-xs break-all whitespace-pre-wrap">{readable(req)}</pre>
              )}
              {stored < req.size && <p className="text-xs text-muted-foreground">Only the first {formatBytes(stored)} of {formatBytes(req.size)} was kept.</p>}
            </section>

            <section className="space-y-2">
              <Head label="Headers">{req.headers.length}</Head>
              <dl className="grid grid-cols-[minmax(0,12rem)_1fr] gap-x-4 gap-y-1 font-mono text-xs">
                {req.headers.map(([k, v], i) => (
                  <div key={i} className="contents">
                    <dt className="truncate text-muted-foreground" title={k}>
                      {k}
                    </dt>
                    <dd className="break-all">{v}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        ) : (
          <div className="space-y-2">
            <Head label="Try it" />
            <pre className="overflow-x-auto rounded-lg border bg-background p-3 font-mono text-xs">{curl}</pre>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => copy(curl, 'curl')}>
                {copied === 'curl' ? <Check /> : <Copy />}
                Copy command
              </Button>
              <Button
                variant="outline"
                onClick={() => fetch(`${url}/test?from=browser`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hello: 'world', sent: new Date().toISOString() }) }).catch(() => toast.error(OFFLINE))}
              >
                <Send />
                Send a test
              </Button>
            </div>
          </div>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-3 lg:overflow-y-auto">
        <Head label="Requests">
          <span className={cn('size-2 rounded-full', live ? 'bg-success' : 'bg-muted-foreground')} aria-hidden />
          {live ? 'Live' : 'Connecting'}
        </Head>
        {requests.length === 0 ? (
          <p className="text-sm text-muted-foreground">Waiting for the first request…</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto border-b">
            {requests.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setPicked(r.id)} className={cn('flex w-full items-baseline gap-2 rounded-md px-2 py-2 text-left font-mono text-xs hover:bg-muted', r.id === req?.id && 'bg-accent text-accent-foreground hover:bg-accent')}>
                  <span className="w-14 shrink-0 font-semibold">{r.method}</span>
                  <span className="min-w-0 flex-1 truncate">{r.path}</span>
                  <span className="shrink-0 opacity-70">{new Date(r.created_at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">The last 50 are kept, for 7 days. Anyone with the URL can send to it; only this page's link can read what arrives.</p>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={!requests.length} onClick={clear}>
            <Eraser />
            Clear
          </Button>
          <Button variant="outline" disabled={busy} onClick={create}>
            <RefreshCw />
            New URL
          </Button>
        </div>
      </aside>
    </div>
  )
}
