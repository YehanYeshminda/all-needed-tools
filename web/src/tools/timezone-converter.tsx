import { ArrowUpToLine, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { display, Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { setSettings, useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'

type Row = { zone: string; city: string; date: string; time: string; weekday: string; offset: string; abbreviation: string; shift: number; hours: ([string, number] | null)[] }
type Zone = { name: string; offset: string }

const HOME = Intl.DateTimeFormat().resolvedOptions().timeZone
const now = () => {
  const d = new Date()
  return { date: d.toLocaleDateString('sv'), time: d.toTimeString().slice(0, 5) }
}
const dayName = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

/** The zone a typed name means: "Asia/Tokyo", "tokyo" or "new york". */
function find(zones: Zone[], typed: string) {
  const t = typed.trim().toLowerCase().replace(/ /g, '_')
  return zones.find((z) => z.name.toLowerCase() === t) ?? zones.find((z) => z.name.toLowerCase().split('/').pop() === t) ?? zones.find((z) => z.name.toLowerCase().includes(t))
}

export default function TimezoneConverter() {
  const { zones } = useSettings()
  const [{ date, time }, setAt] = useState(now)
  const [from, setFrom] = useState(HOME)
  const [all, setAll] = useState<Zone[]>([])
  const [typed, setTyped] = useState('')
  const { data, error } = useAnswer<{ rows: Row[] }>('/api/timezones', date && time ? JSON.stringify({ date, time, from, zones: [HOME, ...zones] }) : null)
  const rows = data?.rows ?? []

  // Every zone, for the "add a place" list.
  useEffect(() => {
    fetch('/api/timezones')
      .then((r) => r.json())
      .then((r: { zones: Zone[] }) => setAll(r.zones))
      .catch(() => {})
  }, [])

  function add(e: React.FormEvent) {
    e.preventDefault()
    const zone = find(all, typed)
    if (!zone) return toast.error(`No time zone called “${typed}”. Try a big city near it, like Paris or Chicago.`)
    if (zone.name !== HOME && !zones.includes(zone.name)) setSettings({ zones: [...zones, zone.name] })
    setTyped('')
  }
  const remove = (zone: string) => setSettings({ zones: zones.filter((z) => z !== zone) })
  const hour = Number(time.slice(0, 2))

  return (
    // Exactly a screen tall on wide screens: the time in every place, each with its day in hours, on the left; adding places on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="When">{from === HOME ? 'Your time' : `Time in ${from.split('/').pop()?.replace(/_/g, ' ')}`}</Head>
        <div className="flex flex-wrap items-center gap-2">
          <Input type="date" aria-label="Date" className="w-auto" value={date} onChange={(e) => e.target.value && setAt({ date: e.target.value, time })} />
          <Input type="time" aria-label="Time" className="w-auto" value={time} onChange={(e) => e.target.value && setAt({ date, time: e.target.value })} />
          <Button variant="outline" onClick={() => (setAt(now()), setFrom(HOME))}>
            <RotateCcw />
            Now
          </Button>
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Head label="Around the world">Click an hour to move the time</Head>
        <ul className="min-h-0 divide-y overflow-y-auto border-b">
          {rows.map((r) => (
            <li key={r.zone} className="grid items-center gap-x-4 gap-y-2 py-2.5 md:grid-cols-[13rem_minmax(0,1fr)]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold" title={r.zone}>
                    {r.city}
                    {r.zone === from && <span className="ml-2 text-xs font-normal text-muted-foreground">{r.zone === HOME ? 'you' : 'main'}</span>}
                  </p>
                  <p className={cn(display, 'text-2xl leading-tight tabular-nums')}>{r.time}</p>
                  <p className="text-xs text-muted-foreground">
                    {dayName(r.date)}
                    {r.shift !== 0 && <span className="text-foreground"> ({r.shift > 0 ? '+' : '−'}1 day)</span>} · UTC{r.offset} {/^[A-Z]/.test(r.abbreviation) && r.abbreviation}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col">
                  {r.zone !== from && (
                    <Button variant="ghost" size="icon-xs" aria-label={`Count from ${r.city}`} title={`Type times in ${r.city}`} onClick={() => (setFrom(r.zone), setAt({ date: r.date, time: r.time }))}>
                      <ArrowUpToLine />
                    </Button>
                  )}
                  {r.zone !== HOME && r.zone !== from && (
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${r.city}`} onClick={() => remove(r.zone)}>
                      <X />
                    </Button>
                  )}
                </div>
              </div>
              {/* The main place's day, hour by hour, in this place's time: work hours tinted, night dark. */}
              <div className="grid grid-cols-12 gap-px md:grid-cols-24">
                {r.hours.map((h, i) => {
                  const local = h ? Number(h[0].slice(0, 2)) : -1
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!h}
                      title={h ? `${h[0]}${h[1] ? ` (${h[1] > 0 ? '+' : '−'}1 day)` : ''}` : undefined}
                      aria-label={h ? `Set to ${h[0]} in ${r.city}` : 'Skipped by a clock change'}
                      onClick={() => setAt({ date, time: `${String(i).padStart(2, '0')}:${time.slice(3)}` })}
                      className={cn(
                        'h-7 rounded-[3px] text-xs tabular-nums outline-offset-[-2px]',
                        local >= 9 && local < 18 ? 'bg-primary/22 dark:bg-ring/30' : local >= 7 && local < 22 ? 'bg-muted' : 'bg-[#3d4756] text-white dark:bg-black/40 dark:text-muted-foreground',
                        i === hour && 'outline-2 outline-ring',
                        h?.[1] !== 0 && 'italic',
                      )}
                    >
                      {h ? h[0].slice(0, 2) : '·'}
                    </button>
                  )
                })}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Add a place" />
          <form className="flex gap-2" onSubmit={add}>
            <Input aria-label="City or time zone" placeholder="City or zone, like Paris" list="zone-list" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Button type="submit" size="icon" aria-label="Add" disabled={!typed.trim()}>
              <Plus />
            </Button>
          </form>
          <datalist id="zone-list">
            {all.map((z) => (
              <option key={z.name} value={z.name}>
                UTC{z.offset}
              </option>
            ))}
          </datalist>
          <p className="text-xs text-muted-foreground">Places you add are kept in this browser for next time.</p>
        </section>

        <section className="space-y-2">
          <Head label="Key" />
          <ul className="space-y-1.5 text-xs">
            <li className="flex items-center gap-2"><span className="h-4 w-6 rounded-[3px] bg-primary/22 dark:bg-ring/30" />Work hours, 9 to 6</li>
            <li className="flex items-center gap-2"><span className="h-4 w-6 rounded-[3px] bg-muted" />Morning and evening</li>
            <li className="flex items-center gap-2"><span className="h-4 w-6 rounded-[3px] bg-[#3d4756] dark:bg-black/40" />Night</li>
            <li className="flex items-center gap-2"><span className="w-6 text-center italic">07</span>The day before or after</li>
          </ul>
        </section>
        <p className="mt-auto text-xs text-muted-foreground">Daylight saving is counted for the date you pick, so a meeting set for March shows March’s clocks.</p>
      </aside>
    </div>
  )
}
