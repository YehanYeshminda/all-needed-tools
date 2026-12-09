import { CalendarClock, Check, Copy, CornerLeftUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { display, Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Moment = {
  read_as: string
  unix: number
  unix_ms: number
  iso: string
  rfc2822: string | null // years 0 to 9999 only
  local: string
  local_iso: string
  zone: string
  offset: string
  relative: string
  weekday: string
  week: number
  day_of_year: number
}

const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone
const nowSecs = () => String(Math.floor(Date.now() / 1000))

/** The current Unix time, ticking. */
function useNow() {
  const [now, setNow] = useState(nowSecs)
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSecs()), 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export default function TimestampConverter() {
  const [input, setInput] = useState(nowSecs)
  const [copied, setCopied] = useState('')
  const now = useNow()
  const { data, error } = useAnswer<Moment>('/api/time', JSON.stringify({ input, zone: ZONE }))

  function copy(value: string) {
    copyText(value).then(() => {
      setCopied(value)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  const rows: [string, string][] = data
    ? [
        ['Unix seconds', String(data.unix)],
        ['Unix milliseconds', String(data.unix_ms)],
        ['ISO 8601, UTC', data.iso],
        [`Your time, ${data.zone}`, `${data.local} (UTC${data.offset})`],
        ['ISO 8601, your time', data.local_iso],
        ['Email and HTTP (RFC 2822)', data.rfc2822 ?? 'Only for years 0 to 9999'],
        ['Day', `${data.weekday}, week ${data.week}, day ${data.day_of_year} of the year`],
      ]
    : []

  return (
    // Exactly a screen tall on wide screens: the moment and every way of writing it on the left, the clock on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="Timestamp or date">{data?.read_as}</Head>
        <div className="flex gap-2">
          <Input aria-label="Timestamp or date" spellCheck={false} placeholder="1765200000, 2026-12-08 14:30, or now" className="h-14 flex-1 font-mono text-xl md:text-2xl" value={input} onChange={(e) => setInput(e.target.value)} />
          {/* The browser's own date picker; its pick is read in your time zone. */}
          <Button variant="outline" asChild className="h-14 w-14 shrink-0">
            <label className="relative cursor-pointer" title="Pick a date and time">
              <CalendarClock className="size-5" />
              <span className="sr-only">Pick a date and time</span>
              <input type="datetime-local" step={1} className="absolute inset-0 cursor-pointer opacity-0" onChange={(e) => e.target.value && setInput(e.target.value.replace('T', ' '))} onClick={(e) => e.currentTarget.showPicker?.()} />
            </label>
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Head label="Written every way" />
        <dl className="divide-y border-b">
          {rows.map(([label, value]) => (
            // On phones the name goes above, so the value gets the whole width and wraps at spaces, not mid-number.
            <div key={label} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2">
              <dt className="w-full text-sm text-muted-foreground sm:w-44 sm:shrink-0">{label}</dt>
              <dd className="min-w-0 flex-1 font-mono text-sm break-words">{value}</dd>
              <Button variant="ghost" size="icon-xs" aria-label={`Copy ${label}`} onClick={() => copy(value)}>
                {copied === value ? <Check /> : <Copy />}
              </Button>
            </div>
          ))}
        </dl>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="From now" />
          <p className={cn(display, 'bg-(--cat) px-4 py-3 text-[clamp(1.75rem,5svh,2.5rem)] leading-[0.95] tracking-[-0.02em] text-(--cat-fg)')}>{data?.relative ?? '—'}</p>
        </section>

        <section className="space-y-3">
          <Head label="Now">{ZONE}</Head>
          <p className="font-mono text-3xl tabular-nums">{now}</p>
          <p className="text-sm text-muted-foreground">{new Date(Number(now) * 1000).toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' })}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => copy(now)}>
              {copied === now ? <Check /> : <Copy />}
              Copy
            </Button>
            <Button variant="outline" size="sm" onClick={() => setInput(now)}>
              <CornerLeftUp />
              Use
            </Button>
          </div>
        </section>

        <p className="mt-auto text-xs text-muted-foreground">Numbers are read by length: 10 digits are seconds, 13 milliseconds, 16 microseconds, 19 nanoseconds. Dates without a time zone are taken as your time ({ZONE}).</p>
      </aside>
    </div>
  )
}
