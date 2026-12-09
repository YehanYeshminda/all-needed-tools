import { Check, Copy, Eraser } from 'lucide-react'
import { useState } from 'react'
import { display, Figure, Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Answer = { bin: string; oct: string; dec: string; hex: string; other: string; bits: number }

const BASES = [
  ['bin', 2, 'Binary'],
  ['oct', 8, 'Octal'],
  ['dec', 10, 'Decimal'],
  ['hex', 16, 'Hex'],
] as const
const OTHERS = Array.from({ length: 35 }, (_, i) => i + 2).filter((b) => ![2, 8, 10, 16].includes(b))

/** Digits in groups from the right (4 for binary and hex, 3 for the rest) so long numbers can be read. */
function grouped(s: string, base: number) {
  const size = base === 2 || base === 16 ? 4 : 3
  const [sign, digits] = s.startsWith('-') ? ['-', s.slice(1)] : ['', s]
  const out: string[] = []
  for (let i = digits.length; i > 0; i -= size) out.unshift(digits.slice(Math.max(0, i - size), i))
  return sign + out.join(' ')
}

export default function NumberBase() {
  const [value, setValue] = useState('255')
  const [from, setFrom] = useState(10)
  const [to, setTo] = useState(36)
  const [copied, setCopied] = useState('')
  const { data, error } = useAnswer<Answer>('/api/base', value.trim() ? JSON.stringify({ value, from, to }) : null)
  const answer = value.trim() && !error ? data : null

  function copy(key: string, text: string) {
    copyText(text).then(() => {
      setCopied(key)
      setTimeout(() => setCopied(''), 1500)
    })
  }
  // Clicking a row makes it the number being typed, in its own base.
  const use = (text: string, base: number) => (setValue(text), setFrom(base))

  const rows = [...BASES.map(([key, base, name]) => [key, base, name] as const), ['other', to, `Base ${to}`] as const]

  return (
    // Exactly a screen tall on wide screens: the number and what it is in each base on the left, the bases on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Number · base ${from}`}>Spaces and _ are fine</Head>
        <Input aria-label={`Number in base ${from}`} spellCheck={false} autoComplete="off" className={cn(display, 'h-16 font-mono text-3xl tracking-[-0.02em] normal-case md:text-4xl')} value={value} onChange={(e) => setValue(e.target.value)} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Head label="Is the same as">Click one to type in it</Head>
        <ul className="min-h-0 divide-y overflow-y-auto border-b">
          {rows.map(([key, base, name]) => {
            const text = answer?.[key] ?? ''
            return (
              <li key={key} className={cn('flex items-center gap-2', base === from && 'bg-(--cat) text-(--cat-fg)')}>
                <button type="button" aria-pressed={base === from} disabled={!text} className="flex min-w-0 flex-1 items-baseline gap-4 px-3 py-3 text-left" onClick={() => use(text, base)}>
                  <span className="w-20 shrink-0 text-sm">{name}</span>
                  <span className="min-w-0 font-mono text-lg break-all tabular-nums md:text-xl">{text ? grouped(text, base) : '—'}</span>
                </button>
                <Button variant="ghost" size="icon-xs" className="mr-2 shrink-0" aria-label={`Copy ${name}`} disabled={!text} onClick={() => copy(key, text)}>
                  {copied === key ? <Check /> : <Copy />}
                </Button>
              </li>
            )
          })}
        </ul>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Typed in" />
          <div className="grid grid-cols-4 gap-1.5">
            {BASES.map(([, base, name]) => (
              <button key={base} type="button" aria-pressed={from === base} onClick={() => setFrom(base)} className={cn('border-2 px-1 py-2 text-sm', from === base ? 'border-foreground bg-(--cat) font-semibold text-(--cat-fg)' : 'border-foreground/15 hover:border-foreground')}>
                {name}
              </button>
            ))}
          </div>
          <label className="flex items-center justify-between gap-3 text-sm">
            Or base
            <select aria-label="Typed in base" value={from} onChange={(e) => setFrom(Number(e.target.value))} className="h-8 w-24 border border-input bg-background px-2">
              {Array.from({ length: 35 }, (_, i) => i + 2).map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            Also show base
            <select aria-label="Also show base" value={to} onChange={(e) => setTo(Number(e.target.value))} className="h-8 w-24 border border-input bg-background px-2">
              {OTHERS.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </label>
        </section>
        <section className="space-y-3">
          <Head label="Size" />
          <Figure on={!!answer} value={answer ? answer.bits : '—'} label={answer?.bits === 1 ? 'Bit' : 'Bits'} />
          <p className="text-xs text-muted-foreground">Whole numbers up to 2¹²⁸ − 1, with a minus for negatives. 0x, 0o and 0b in front are fine. Bases past 10 use the letters A to Z for 10 to 35.</p>
        </section>
        <Button variant="outline" className="mt-auto" disabled={!value} onClick={() => setValue('')}>
          <Eraser />
          Clear
        </Button>
      </aside>
    </div>
  )
}
