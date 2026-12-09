import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { display, Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Answer = { kinds: { id: string; name: string }[]; units: { id: string; name: string; value: number }[] }

// Where each kind starts: the unit people most often convert from. The server has the full lists.
const START: Record<string, string> = { length: 'm', weight: 'kg', temperature: 'c', volume: 'l', area: 'm2', speed: 'kmh', data: 'mb', time: 'h' }
const format = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 10 })
const show = (n: number) => (n !== 0 && (Math.abs(n) >= 1e15 || Math.abs(n) < 1e-9) ? n.toExponential(6) : format.format(n))

export default function UnitConverter() {
  const [kind, setKind] = useState('length')
  const [unit, setUnit] = useState('m')
  const [value, setValue] = useState('1')
  const [copied, setCopied] = useState('')
  // An empty box counts as 0, so the lists stay put while you retype.
  const { data, error } = useAnswer<Answer>('/api/units', JSON.stringify({ kind, unit, value: value.trim() || '0' }))
  // The last answer stays while the next is on its way; it's for another kind just after switching.
  const units = data?.units.some((u) => u.id === unit) ? data.units : []
  const from = units.find((u) => u.id === unit)

  function copy(text: string) {
    copyText(text).then(() => {
      setCopied(text)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  return (
    // Exactly a screen tall on wide screens: the amount and every unit on the left, the kinds of measure on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="Amount">{from?.name}</Head>
        <Input aria-label={`Amount in ${from?.name ?? 'the chosen unit'}`} inputMode="decimal" spellCheck={false} className={cn(display, 'h-16 text-3xl tracking-[-0.02em] md:text-4xl')} value={value} onChange={(e) => setValue(e.target.value)} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Head label="Is the same as">Click one to convert from it</Head>
        <ul className="min-h-0 divide-y overflow-y-auto border-b">
          {units.map((u) => {
            const text = show(u.value)
            return (
              <li key={u.id} className={cn('flex items-center gap-2', u.id === unit && 'bg-(--cat) text-(--cat-fg)')}>
                <button type="button" aria-pressed={u.id === unit} className="flex min-w-0 flex-1 items-baseline justify-between gap-4 px-3 py-2 text-left" onClick={() => (setUnit(u.id), setValue(String(Number(u.value.toPrecision(12)))))}>
                  <span className="text-sm">{u.name}</span>
                  <span className="truncate font-mono text-lg tabular-nums">{text}</span>
                </button>
                <Button variant="ghost" size="icon-xs" className="mr-2" aria-label={`Copy ${u.name}`} onClick={() => copy(text)}>
                  {copied === text ? <Check /> : <Copy />}
                </Button>
              </li>
            )
          })}
        </ul>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Measure" />
          <div className="grid grid-cols-2 gap-1.5">
            {(data?.kinds ?? []).map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={kind === k.id}
                onClick={() => (setKind(k.id), setUnit(START[k.id] ?? ''), setValue('1'))}
                className={cn('border-2 px-2.5 py-2 text-left text-sm', kind === k.id ? 'border-foreground bg-(--cat) font-semibold text-(--cat-fg)' : 'border-foreground/15 hover:border-foreground')}
              >
                {k.name}
              </button>
            ))}
          </div>
        </section>
        <p className="mt-auto text-xs text-muted-foreground">Cups, pints and gallons are US measures; the UK gallon is listed apart. Kilobytes count in 1000s, kibibytes in 1024s, the way Windows counts.</p>
      </aside>
    </div>
  )
}
