import { useState } from 'react'
import { Figure, Head, Spec, workbench } from '@/components/editorial'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useAnswer } from '@/lib/api'
import { cn } from '@/lib/utils'

type Year = { year: number; principal: number; interest: number; balance: number }
type Answer = { payment: number; monthly: number; interest: number; total: number; months: number; saved_months: number; years: Year[] }

const money = new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
/** "12 years 4 months" */
function span(months: number) {
  const [y, m] = [Math.floor(months / 12), months % 12]
  return [y && `${y} ${y === 1 ? 'year' : 'years'}`, m && `${m} ${m === 1 ? 'month' : 'months'}`].filter(Boolean).join(' ') || '0 months'
}

export default function LoanCalculator() {
  const [amount, setAmount] = useState('250000')
  const [rate, setRate] = useState('5.5')
  const [years, setYears] = useState('25')
  const [extra, setExtra] = useState('')
  const { data, error } = useAnswer<Answer>('/api/loan', JSON.stringify({ amount, rate, years, extra }))
  const loan = error ? null : data
  const field = (id: string, label: string, value: string, set: (v: string) => void, hint?: string, suffix?: string) => (
    <Field className="gap-1.5">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="relative">
        <Input id={id} inputMode="decimal" spellCheck={false} className={cn(suffix && 'pr-20')} value={value} onChange={(e) => set(e.target.value)} />
        {suffix && <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-sm text-muted-foreground">{suffix}</span>}
      </div>
      {hint && <FieldDescription className="text-xs">{hint}</FieldDescription>}
    </Field>
  )
  const share = loan && loan.total > 0 ? loan.interest / loan.total : 0
  const biggest = Math.max(1, ...(loan?.years.map((y) => y.principal + y.interest) ?? []))

  return (
    // Exactly a screen tall on wide screens: what it costs and each year on the left, the loan's terms on the right.
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-4">
        <Head label="Each month" />
        <Figure on={!!loan} value={loan ? money.format(loan.monthly) : '—'} label={loan && loan.monthly !== loan.payment ? `${money.format(loan.payment)} + extra` : 'Monthly payment'} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {loan && (
          <>
            {/* What's paid back, split into the loan itself and the interest on it. */}
            <div className="space-y-1.5">
              <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label={`${Math.round(share * 100)}% of everything paid is interest`}>
                <span className="bg-muted-foreground/60" style={{ width: `${(1 - share) * 100}%` }} />
                <span className="bg-primary dark:bg-ring" style={{ width: `${share * 100}%` }} />
              </div>
              <div className="flex justify-between text-sm">
                <span><span className="text-muted-foreground/60">■</span> Loan {Math.round((1 - share) * 100)}%</span>
                <span>Interest {Math.round(share * 100)}% <span className="text-ring">■</span></span>
              </div>
            </div>
            <dl className="divide-y border-y text-sm">
              <Spec label="Interest" className="px-0">{money.format(loan.interest)}</Spec>
              <Spec label="Paid in all" className="px-0">{money.format(loan.total)}</Spec>
              <Spec label="Paid off in" className="px-0">{span(loan.months)}</Spec>
              {loan.saved_months > 0 && <Spec label="Sooner by" className="px-0">{span(loan.saved_months)}</Spec>}
            </dl>
            <Head label="Year by year">Owed at the end</Head>
            <ol className="max-h-[50svh] min-h-0 divide-y overflow-y-auto border-b pr-2.5 lg:max-h-none lg:flex-1">
              {loan.years.map((y) => (
                <li key={y.year} className="grid grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-3 py-1.5 text-sm tabular-nums">
                  <span>Yr {y.year}</span>
                  <span className="flex h-2 overflow-hidden rounded-full" title={`Loan ${money.format(y.principal)}, interest ${money.format(y.interest)}`}>
                    <span className="bg-muted-foreground/60" style={{ width: `${(y.principal / biggest) * 100}%` }} />
                    <span className="bg-primary dark:bg-ring" style={{ width: `${(y.interest / biggest) * 100}%` }} />
                  </span>
                  <span className="text-right">{whole.format(y.balance)}</span>
                </li>
              ))}
            </ol>
          </>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <Head label="The loan" />
        {field('amount', 'Amount borrowed', amount, setAmount)}
        {field('rate', 'Interest rate', rate, setRate, 'The yearly rate, as on the offer.', '% a year')}
        {field('years', 'Paid back over', years, setYears, undefined, 'years')}
        {field('extra', 'Extra each month', extra, setExtra, 'Paying a little more clears it sooner, for less interest.')}
        <p className="mt-auto text-xs text-muted-foreground">Interest is charged each month at a twelfth of the yearly rate, the way most loans and mortgages work. Fees and insurance aren’t counted.</p>
      </aside>
    </div>
  )
}
