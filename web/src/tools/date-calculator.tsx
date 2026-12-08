import { useState } from 'react'
import { display, Figure, Head, Spec, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useAnswer } from '@/lib/api'
import { cn } from '@/lib/utils'

type Between = { days: number; years: number; months: number; days_part: number; weeks: number; weeks_days: number; business_days: number; weekend_days: number; hours: number; minutes: number; from_weekday: string; to_weekday: string }
type Added = { date: string; weekday: string; week: number; day_of_year: number; from_today: number }
type Unit = 'days' | 'weeks' | 'months' | 'years' | 'business_days'

/** Today in your time zone, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('sv')
const n = (v: number) => v.toLocaleString()
const plural = (v: number, word: string) => `${n(v)} ${word}${v === 1 ? '' : 's'}`
const longDate = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })

export default function DateCalculator() {
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(() => `${new Date().getFullYear()}-12-31`)
  const [includeEnd, setIncludeEnd] = useState(false)
  const [start, setStart] = useState(today)
  const [amount, setAmount] = useState('30')
  const [back, setBack] = useState(false)
  const [unit, setUnit] = useState<Unit>('days')
  const between = useAnswer<Between>('/api/dates/between', from && to ? JSON.stringify({ from, to, include_end: includeEnd }) : null)
  const count = Number.parseInt(amount, 10)
  const added = useAnswer<Added>('/api/dates/add', start && Number.isFinite(count) ? JSON.stringify({ from: start, amount: back ? -count : count, unit }) : null)
  const b = between.data
  const a = added.data

  const dateField = (label: string, value: string, set: (v: string) => void) => (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-between">
        <Label htmlFor={label}>{label}</Label>
        <Button variant="link" size="xs" className="h-auto p-0 text-xs" onClick={() => set(today())}>
          Today
        </Button>
      </div>
      <Input id={label} type="date" required className="h-11 font-mono" value={value} onChange={(e) => set(e.target.value)} />
    </div>
  )

  return (
    // Exactly a screen tall on wide screens: the days between two dates on the left, adding to a date on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <Head label="Between two dates">{b && `${b.from_weekday} to ${b.to_weekday}`}</Head>
        <div className="grid gap-3 sm:grid-cols-2">
          {dateField('From', from, setFrom)}
          {dateField('To', to, setTo)}
        </div>
        <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full max-w-md" value={includeEnd ? 'in' : 'out'} onValueChange={(v) => v && setIncludeEnd(v === 'in')} aria-label="Count the last day">
          <ToggleGroupItem value="out" className="flex-1">Up to the last day</ToggleGroupItem>
          <ToggleGroupItem value="in" className="flex-1">Counting the last day</ToggleGroupItem>
        </ToggleGroup>
        {between.error && (
          <p role="alert" className="text-sm text-destructive">
            {between.error}
          </p>
        )}
        <Figure on={!!b} value={b ? n(Math.abs(b.days)) : '—'} label={b ? `${Math.abs(b.days) === 1 ? 'Day' : 'Days'}${b.days < 0 ? ', the second date is earlier' : ''}` : 'Days'} />
        {b && (
          <dl className="divide-y border-b text-sm">
            <Spec label="In years, months and days" className="px-0 py-2" valueClassName="text-sm">
              {[b.years && plural(b.years, 'year'), b.months && plural(b.months, 'month'), plural(b.days_part, 'day')].filter(Boolean).join(', ')}
            </Spec>
            <Spec label="In weeks" className="px-0 py-2" valueClassName="text-sm">
              {plural(b.weeks, 'week')}
              {b.weeks_days ? `, ${plural(b.weeks_days, 'day')}` : ''}
            </Spec>
            <Spec label="Weekdays, Monday to Friday" className="px-0 py-2" valueClassName="text-sm">{n(b.business_days)}</Spec>
            <Spec label="Weekend days" className="px-0 py-2" valueClassName="text-sm">{n(b.weekend_days)}</Spec>
            <Spec label="Hours" className="px-0 py-2" valueClassName="text-sm">{n(b.hours)}</Spec>
            <Spec label="Minutes" className="px-0 py-2" valueClassName="text-sm">{n(b.minutes)}</Spec>
          </dl>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <Head label="Add or take away" />
        {dateField('Start', start, setStart)}
        <div className="flex gap-2">
          <ToggleGroup type="single" variant="outline" spacing={0} value={back ? 'minus' : 'plus'} onValueChange={(v) => v && setBack(v === 'minus')} aria-label="Add or take away">
            <ToggleGroupItem value="plus" aria-label="Add" className="w-10 font-mono text-lg">+</ToggleGroupItem>
            <ToggleGroupItem value="minus" aria-label="Take away" className="w-10 font-mono text-lg">−</ToggleGroupItem>
          </ToggleGroup>
          <Input aria-label="How many" inputMode="numeric" className="font-mono" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d]/g, '').slice(0, 7))} />
        </div>
        <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="grid w-full grid-cols-3" value={unit} onValueChange={(v) => v && setUnit(v as Unit)} aria-label="Of what">
          <ToggleGroupItem value="days">Days</ToggleGroupItem>
          <ToggleGroupItem value="weeks">Weeks</ToggleGroupItem>
          <ToggleGroupItem value="business_days">Weekdays</ToggleGroupItem>
          <ToggleGroupItem value="months">Months</ToggleGroupItem>
          <ToggleGroupItem value="years">Years</ToggleGroupItem>
        </ToggleGroup>
        {added.error && (
          <p role="alert" className="text-sm text-destructive">
            {added.error}
          </p>
        )}
        <div className={cn('space-y-1 px-4 py-3', a ? 'bg-(--cat) text-(--cat-fg)' : 'border-2 border-dashed border-foreground/30 text-muted-foreground')}>
          <p className="font-mono text-xs uppercase">{a?.weekday ?? 'Lands on'}</p>
          <p className={cn(display, 'text-[clamp(1.5rem,4.5svh,2rem)] leading-none tracking-[-0.02em]')}>{a ? longDate(a.date) : '—'}</p>
          {a && <p className="text-xs">{a.from_today === 0 ? 'Today' : a.from_today > 0 ? `In ${plural(a.from_today, 'day')}` : `${plural(-a.from_today, 'day')} ago`} · week {a.week}</p>}
        </div>
        <p className="mt-auto text-xs text-muted-foreground">A month on from the 31st stops at the month’s last day. Weekdays skip Saturdays and Sundays, but not public holidays.</p>
      </aside>
    </div>
  )
}
