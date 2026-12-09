import { Check, Copy, Eraser } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { display, Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Sum = 'of' | 'is' | 'change' | 'add'
type Pairs = Record<Sum, [string, string]>

const START: Pairs = { of: ['15', '80'], is: ['12', '48'], change: ['80', '100'], add: ['20', '80'] }
const EMPTY: Pairs = { of: ['', ''], is: ['', ''], change: ['', ''], add: ['', ''] }
const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 })
/** The last box and the word after it, kept on one line so a lone "?" never wraps. */
const Keep = ({ children }: { children: ReactNode }) => <span className="inline-flex items-center gap-2">{children}</span>

export default function PercentageCalculator() {
  const [pairs, setPairs] = useState<Pairs>(START)
  const [copied, setCopied] = useState<Sum | null>(null)
  const { data, error } = useAnswer<Record<Sum, number | null>>('/api/percent', JSON.stringify(pairs))

  const set = (sum: Sum, i: 0 | 1, v: string) => setPairs((p) => ({ ...p, [sum]: i ? [p[sum][0], v] : [v, p[sum][1]] }))
  const box = (sum: Sum, i: 0 | 1, label: string) => (
    <Input aria-label={label} inputMode="decimal" spellCheck={false} className={cn(display, 'inline-flex h-12 w-20 px-2 text-center text-xl tracking-[-0.02em] sm:w-28 sm:text-2xl md:w-32 md:text-3xl')} value={pairs[sum][i]} onChange={(e) => set(sum, i, e.target.value)} />
  )
  function copy(sum: Sum, text: string) {
    copyText(text).then(() => {
      setCopied(sum)
      setTimeout(() => setCopied(null), 1500)
    })
  }

  // One sum: the question with its boxes, the answer large beside it, and how it's worked out underneath.
  const row = (sum: Sum, question: ReactNode, answer: (v: number) => string, how: string) => {
    const v = data?.[sum]
    const text = v == null ? '' : answer(v)
    return (
      <li className="grid grid-cols-1 items-center gap-x-6 gap-y-3 py-5 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-lg">{question}</div>
        <div className="flex items-center gap-2 md:justify-end">
          <output className={cn(display, 'min-w-0 truncate text-[clamp(2rem,6vw,3.25rem)] leading-none tracking-[-0.03em] tabular-nums', !text && 'text-muted-foreground/40')}>{text || '—'}</output>
          <Button variant="ghost" size="icon-xs" aria-label="Copy the answer" disabled={!text} onClick={() => copy(sum, text)}>
            {copied === sum ? <Check /> : <Copy />}
          </Button>
        </div>
        <p className="font-mono text-xs text-muted-foreground md:col-span-2">{how}</p>
      </li>
    )
  }
  const [of, is, change, add] = [pairs.of, pairs.is, pairs.change, pairs.add]
  const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${format.format(Math.abs(v))}%`

  return (
    // Exactly a screen tall on wide screens: the four sums on the left, notes on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="Percentages">Type in any box</Head>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <ol className="min-h-0 divide-y overflow-y-auto border-b-2 border-foreground">
          {row(
            'of',
            <>
              What is {box('of', 0, 'Percent')} % of <Keep>{box('of', 1, 'Number')} ?</Keep>
            </>,
            (v) => format.format(v),
            `${of[0] || 'p'} ÷ 100 × ${of[1] || 'n'}`,
          )}
          {row(
            'is',
            <>
              {box('is', 0, 'Part')} is what % of <Keep>{box('is', 1, 'Whole')} ?</Keep>
            </>,
            (v) => `${format.format(v)}%`,
            `${is[0] || 'a'} ÷ ${is[1] || 'b'} × 100`,
          )}
          {row(
            'change',
            <>
              From {box('change', 0, 'From')} to <Keep>{box('change', 1, 'To')} is</Keep>
            </>,
            signed,
            `(${change[1] || 'new'} − ${change[0] || 'old'}) ÷ ${change[0] || 'old'} × 100`,
          )}
          {row(
            'add',
            <>
              {box('add', 1, 'Number')} with <Keep>{box('add', 0, 'Percent to add')} % more</Keep>
            </>,
            (v) => format.format(v),
            `${add[1] || 'n'} × (1 + ${add[0] || 'p'} ÷ 100)`,
          )}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-2 text-sm">
          <Head label="Tips" />
          <p>Put a minus in the last one to take a share off: 80 with −20 % more is a 20% discount, 64.</p>
          <p>A change is worked out from where it started: 80 to 100 is up 25%, but 100 back to 80 is down 20%.</p>
          <p className="text-muted-foreground">A comma works as the decimal point too: 12,5 is 12.5.</p>
        </section>
        <Button variant="outline" className="mt-auto" onClick={() => setPairs(EMPTY)}>
          <Eraser />
          Clear all
        </Button>
      </aside>
    </div>
  )
}
