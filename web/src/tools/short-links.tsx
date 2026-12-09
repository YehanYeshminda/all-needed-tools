import { Check, Copy, Download, Link2, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { OFFLINE, statusMessage } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { saveFile } from '@/lib/share'
import { cn } from '@/lib/utils'

// The links this browser made, each with the token that edits it. The server checks the token; nothing here is secret
// beyond that, so they're kept in localStorage. "Copy edit link" carries one to another browser.
type Owned = { id: string; token: string }
type Link = { id: string; target: string; clicks: number; created_at: string; disabled: boolean; days: number[] }

const STORE = 'all-tools:links'
const shortUrl = (id: string) => `${location.origin}/go/${id}`

function readOwned(): Owned[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) ?? '[]') as Owned[]
    // An edit link (#id.token) adds that link to this browser's list.
    const [id, token] = location.hash.slice(1).split('.')
    return id && token && !list.some((l) => l.id === id) ? [{ id, token }, ...list] : list
  } catch {
    return []
  }
}

async function call<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, init).catch(() => Promise.reject(new Error(OFFLINE)))
  const body = res.status === 204 ? null : await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(typeof body?.error === 'string' ? body.error : statusMessage(res.status))
  return body as T
}
const json = (method: string, body: unknown, token?: string): RequestInit => ({ method, headers: { 'Content-Type': 'application/json', ...(token && { 'X-Token': token }) }, body: JSON.stringify(body) })

/** Clicks on each of the last 30 days as thin bars, today on the right. Hover a bar for its day. */
function ClickBars({ days }: { days: number[] }) {
  const max = Math.max(1, ...days)
  const total = days.reduce((a, b) => a + b, 0)
  const [now] = useState(Date.now)
  const label = (i: number) => new Date(now - (days.length - 1 - i) * 86_400_000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
  return (
    <div className="space-y-1">
      <div role="img" aria-label={`${total} clicks in the last 30 days`} className="flex h-16 items-end gap-[2px] border-b border-foreground">
        {days.map((n, i) => (
          <span key={i} title={`${label(i)}: ${n} ${n === 1 ? 'click' : 'clicks'}`} className={cn('flex-1 rounded-t-[4px]', n ? 'bg-(--cat)' : 'bg-transparent')} style={{ height: n ? `${Math.max(8, (n / max) * 100)}%` : '100%' }} />
        ))}
      </div>
      <div className="flex justify-between font-mono text-[0.65rem] text-muted-foreground">
        <span>{label(0)}</span>
        <span>Today</span>
      </div>
    </div>
  )
}

export default function ShortLinks() {
  const [owned, setOwned] = useState(readOwned)
  const [links, setLinks] = useState<Link[] | null>(null)
  const [picked, setPicked] = useState<string | null>(() => location.hash.slice(1).split('.')[0] || null)
  const [target, setTarget] = useState('')
  const [slug, setSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [draft, setDraft] = useState<string | null>(null)
  const [sure, setSure] = useState(false)
  const [qr, setQr] = useState('')
  const [copied, setCopied] = useState('')

  // Saved, then fetched again, whenever the list changes.
  useEffect(() => {
    if (location.hash) history.replaceState(null, '', location.pathname)
    localStorage.setItem(STORE, JSON.stringify(owned))
    if (!owned.length) return
    call<{ links: Link[] }>('/api/links/mine', json('POST', { links: owned })).then(
      ({ links }) => {
        setLinks(links)
        // Forget links that were deleted or whose token no longer fits.
        if (links.length < owned.length) setOwned(owned.filter((o) => links.some((l) => l.id === o.id)))
      },
      (e) => toast.error((e as Error).message),
    )
  }, [owned])

  const list = owned.length ? links : [] // nothing to ask the server about
  const link = list?.find((l) => l.id === picked) ?? list?.[0]
  const mine = link && owned.find((o) => o.id === link.id)
  const linkId = link?.id

  useEffect(() => {
    if (!linkId) return
    let url = ''
    fetch('/api/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: shortUrl(linkId), format: 'svg', size: 512, ecc: 'M' }) })
      .then((r) => (r.ok ? r.blob() : Promise.reject()))
      .then((b) => setQr((url = URL.createObjectURL(b))))
      .catch(() => setQr(''))
    return () => URL.revokeObjectURL(url)
  }, [linkId])

  function pick(id: string) {
    setPicked(id)
    setDraft(null)
    setSure(false)
  }

  async function create() {
    setBusy(true)
    try {
      const made = await call<Owned>('/api/links', json('POST', { target, slug }))
      setOwned([made, ...owned])
      pick(made.id)
      setTarget('')
      setSlug('')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function retarget() {
    if (!mine || draft === null) return
    try {
      const { target } = await call<{ target: string }>(`/api/links/${mine.id}`, json('PATCH', { target: draft }, mine.token))
      setLinks((now) => now?.map((l) => (l.id === mine.id ? { ...l, target } : l)) ?? now)
      setDraft(null)
      toast.success('Changed. The link and its QR code go there now.')
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function remove() {
    if (!mine) return
    try {
      await call(`/api/links/${mine.id}`, { method: 'DELETE', headers: { 'X-Token': mine.token } })
      setOwned(owned.filter((o) => o.id !== mine.id))
      setPicked(null)
      setSure(false)
    } catch (e) {
      toast.error((e as Error).message)
    }
  }

  async function downloadPng() {
    if (!link) return
    const res = await fetch('/api/qr', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: shortUrl(link.id), format: 'png', size: 1024, ecc: 'M' }) })
    if (res.ok) saveFile(`qr-${link.id}.png`, new Uint8Array(await res.arrayBuffer()))
    else toast.error(statusMessage(res.status))
  }

  function copy(value: string, what: string) {
    copyText(value).then(() => {
      setCopied(what)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  return (
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="New short link" />
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault()
            create()
          }}
        >
          <Input aria-label="Where it goes" type="url" required placeholder="https://… the long address" className="font-mono text-sm" value={target} onChange={(e) => setTarget(e.target.value)} />
          <div className="flex items-center gap-2">
            <span className="shrink-0 font-mono text-xs text-muted-foreground">{location.host}/go/</span>
            <Input aria-label="Ending (optional)" placeholder="ending (optional)" className="font-mono text-sm" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} />
            <Button type="submit" disabled={busy || !target.trim()} className="shrink-0">
              <Link2 />
              Shorten
            </Button>
          </div>
        </form>

        <Head label="Your links">{list && list.length > 0 && list.length}</Head>
        {list === null ? null : list.length === 0 ? (
          <p className="text-sm text-muted-foreground">Links you make in this browser are listed here, with how often each is opened.</p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y overflow-y-auto border-b">
            {list.map((l) => (
              <li key={l.id}>
                <button type="button" onClick={() => pick(l.id)} className={cn('flex w-full items-center gap-3 px-2 py-2.5 text-left hover:bg-muted', l.id === link?.id && 'bg-(--cat) text-(--cat-fg) hover:bg-(--cat)')}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-sm font-semibold">/go/{l.id}</span>
                    <span className="block truncate text-xs opacity-75">{l.disabled ? 'Stopped' : l.target}</span>
                  </span>
                  <span className="shrink-0 text-right font-mono text-xs">
                    <span className="block text-sm font-semibold tabular-nums">{l.clicks.toLocaleString()}</span>
                    {l.clicks === 1 ? 'click' : 'clicks'}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        {link && mine ? (
          <>
            <section className="space-y-3">
              <Head label="QR code" />
              <div className="aspect-square w-full max-w-60 bg-white p-3">{qr && <img src={qr} alt={`QR code for ${shortUrl(link.id)}`} className="size-full" />}</div>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" onClick={() => copy(shortUrl(link.id), 'link')}>
                  {copied === 'link' ? <Check /> : <Copy />}
                  {copied === 'link' ? 'Copied' : 'Copy link'}
                </Button>
                <Button variant="outline" onClick={downloadPng}>
                  <Download />
                  PNG
                </Button>
              </div>
            </section>

            <section className="space-y-2">
              <Head label="Goes to" />
              <Input aria-label="Goes to" className="font-mono text-xs" value={draft ?? link.target} onChange={(e) => setDraft(e.target.value)} />
              {draft !== null && draft !== link.target && (
                <div className="flex gap-2">
                  <Button size="sm" onClick={retarget}>
                    Save
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDraft(null)}>
                    Cancel
                  </Button>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Change it any time: the link and printed QR codes go to the new address straight away.</p>
            </section>

            <section className="space-y-2">
              <Head label="Clicks">{`${link.days.at(-1)} today · ${link.clicks.toLocaleString()} in all`}</Head>
              <ClickBars days={link.days} />
              <p className="text-xs text-muted-foreground">Link previews in chat apps count as clicks too.</p>
            </section>

            <div className="mt-auto grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => copy(`${location.origin}/short-links#${mine.id}.${mine.token}`, 'edit')} title="Open it in another browser to manage this link there">
                {copied === 'edit' ? <Check /> : <Copy />}
                Edit link
              </Button>
              <Button variant={sure ? 'destructive' : 'outline'} onClick={() => (sure ? remove() : setSure(true))}>
                <Trash2 />
                {sure ? 'Sure? Delete' : 'Delete'}
              </Button>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Make a link to see its QR code, where it goes and how often it's opened. You can change where it goes later, even after the QR code is printed.</p>
        )}
      </aside>
    </div>
  )
}
