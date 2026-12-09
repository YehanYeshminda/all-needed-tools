import { Check, Copy, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { OFFLINE, statusMessage } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { gsap, useGSAP } from '@/lib/gsap'

type Kind = 'password' | 'passphrase'
type Result = { passwords: string[]; bits: number }

const SETS = [
  ['lower', 'a–z'],
  ['upper', 'A–Z'],
  ['digits', '0–9'],
  ['symbols', '#$%'],
] as const
const SEPARATORS = [
  ['-', 'Dash'],
  [' ', 'Space'],
  ['.', 'Dot'],
  ['_', 'Line'],
] as const

/** How strong `bits` of randomness is, in words and a colour. */
function strength(bits: number) {
  if (bits < 40) return { label: 'Weak', color: 'bg-destructive text-white' }
  if (bits < 64) return { label: 'Fair', color: 'bg-[#ff6b2c] text-[#111]' }
  if (bits < 100) return { label: 'Strong', color: '' }
  return { label: 'Very strong', color: '' }
}

/** How long guessing it would take on average, at 10 billion guesses a second (a fast offline attack). */
function timeToGuess(bits: number) {
  const secs = 2 ** (bits - 1) / 1e10
  const years = secs / 31_557_600
  if (secs < 1) return 'under a second'
  if (years > 1.4e10) return 'longer than the universe has existed'
  if (years > 1e9) return 'billions of years'
  if (years > 1e6) return 'millions of years'
  const [n, unit] = years >= 1 ? [years, 'year'] : secs >= 86400 ? [secs / 86400, 'day'] : secs >= 3600 ? [secs / 3600, 'hour'] : secs >= 60 ? [secs / 60, 'minute'] : [secs, 'second']
  const r = Math.round(n)
  return `about ${r.toLocaleString()} ${unit}${r === 1 ? '' : 's'}`
}

/** The password with digits and symbols coloured, so it's easier to read out or type. */
function Colored({ text }: { text: string }) {
  return (
    <>
      {[...text].map((c, i) => (
        <span key={i} className={/\d/.test(c) ? 'text-[#2b4eff] dark:text-[#8ea0ff]' : /[^\p{L}\s]/u.test(c) ? 'text-[#e2541a] dark:text-[#ff8a57]' : undefined}>
          {c}
        </span>
      ))}
    </>
  )
}

export default function PasswordGenerator() {
  const [kind, setKind] = useState<Kind>('password')
  const [length, setLength] = useState(20)
  const [sets, setSets] = useState({ lower: true, upper: true, digits: true, symbols: true })
  const [avoid, setAvoid] = useState(false)
  const [words, setWords] = useState(5)
  const [separator, setSeparator] = useState('-')
  const [capitalize, setCapitalize] = useState(true)
  const [number, setNumber] = useState(true)
  const [round, setRound] = useState(0) // bumped for a fresh batch with the same settings
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)

  const params = new URLSearchParams(
    kind === 'password'
      ? { kind, length: String(length), ...Object.fromEntries(Object.entries(sets).map(([k, v]) => [k, String(v)])), avoid_look_alikes: String(avoid) }
      : { kind, words: String(words), separator, capitalize: String(capitalize), number: String(number) },
  ).toString()
  // Once you change anything, the whole tool moves into view.
  const [first] = useState(params)
  useFitScreen(root, params !== first || round > 0)

  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/password?${params}`, { signal: ctrl.signal })
        const body = await res.json().catch(() => ({ error: statusMessage(res.status) }))
        if (!res.ok) throw new Error(body.error)
        setResult(body)
        setError('')
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof TypeError ? OFFLINE : (e as Error).message)
      }
    }, 80)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [params, round])

  useGSAP(
    () => {
      if (copied !== null) gsap.fromTo('[data-anim="copied"]', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })
    },
    { dependencies: [copied], scope: root },
  )
  useGSAP(
    () => {
      if (round) gsap.fromTo('[data-anim="fresh"]', { y: 6, opacity: 0.4 }, { y: 0, opacity: 1, duration: 0.25, stagger: 0.02, ease: 'power2.out' })
    },
    { dependencies: [result], scope: root },
  )

  function copy(i: number) {
    if (!result) return
    copyText(result.passwords[i]).then(() => {
      toast.success('Copied to clipboard')
      setCopied(i)
      setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500)
    })
  }

  const [main, ...rest] = result?.passwords ?? []
  const s = result ? strength(result.bits) : null
  const copyIcon = (i: number) => (copied === i ? <Check data-anim="copied" className="text-emerald-600 dark:text-emerald-400" /> : <Copy />)

  return (
    // Exactly a screen tall on wide screens: the passwords on the left, how they're made on the right.
    <div ref={root} className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`${kind === 'password' ? 'Passwords' : 'Passphrases'} · ${pad(result?.passwords.length ?? 0)}`}>Click one to copy it</Head>
        {error && (
          <p role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {main !== undefined && (
          <button type="button" data-anim="fresh" onClick={() => copy(0)} className="group flex items-start gap-4 border-2 border-foreground p-5 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
            <span className="min-w-0 flex-1 font-mono text-[clamp(1.25rem,2.6vw,2.25rem)] leading-tight break-all">
              <Colored text={main} />
            </span>
            <span className="mt-1 flex shrink-0 items-center gap-1.5 font-mono text-xs uppercase [&_svg]:size-4">
              {copyIcon(0)}
              {copied === 0 ? 'Copied' : 'Copy'}
            </span>
          </button>
        )}
        <ul className="min-h-0 flex-1 divide-y overflow-y-auto border-b">
          {rest.map((pw, k) => (
            <li key={k + 1}>
              <button type="button" data-anim="fresh" onClick={() => copy(k + 1)} className="flex w-full items-center gap-3 px-1 py-2.5 text-left outline-none hover:bg-muted focus-visible:bg-muted">
                <span className="min-w-0 flex-1 font-mono text-sm break-all">
                  <Colored text={pw} />
                </span>
                <span className="shrink-0 text-muted-foreground [&_svg]:size-3.5" aria-label="Copy">
                  {copyIcon(k + 1)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Make" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={kind} onValueChange={(v) => v && setKind(v as Kind)}>
            <ToggleGroupItem value="password" className="flex-1">Password</ToggleGroupItem>
            <ToggleGroupItem value="passphrase" className="flex-1">Passphrase</ToggleGroupItem>
          </ToggleGroup>
          {kind === 'password' ? (
            <FieldGroup className="gap-3">
              <Field className="gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Length</FieldLabel>
                  <span className="text-sm text-muted-foreground tabular-nums">{length} characters</span>
                </div>
                <Slider min={6} max={64} step={1} value={[length]} onValueChange={([v]) => setLength(v)} aria-label="Length" />
              </Field>
              <div className="grid grid-cols-4 gap-1.5" role="group" aria-label="Characters to use">
                {SETS.map(([key, label]) => (
                  <Toggle
                    key={key}
                    variant="outline"
                    size="sm"
                    className="font-mono"
                    pressed={sets[key]}
                    // At least one kind stays on.
                    onPressedChange={(on) => (on || Object.values(sets).filter(Boolean).length > 1) && setSets((s) => ({ ...s, [key]: on }))}
                  >
                    {label}
                  </Toggle>
                ))}
              </div>
              <Toggle variant="outline" size="sm" className="w-full justify-start" pressed={avoid} onPressedChange={setAvoid}>
                Leave out look-alikes: 0 O o 1 l I
              </Toggle>
            </FieldGroup>
          ) : (
            <FieldGroup className="gap-3">
              <Field className="gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Words</FieldLabel>
                  <span className="text-sm text-muted-foreground tabular-nums">{words} words</span>
                </div>
                <Slider min={3} max={10} step={1} value={[words]} onValueChange={([v]) => setWords(v)} aria-label="Words" />
              </Field>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={separator} onValueChange={(v) => v && setSeparator(v)} aria-label="Between words">
                {SEPARATORS.map(([sep, label]) => (
                  <ToggleGroupItem key={label} value={sep} className="flex-1">
                    {label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <div className="grid grid-cols-2 gap-1.5">
                <Toggle variant="outline" size="sm" pressed={capitalize} onPressedChange={setCapitalize}>
                  Capitals
                </Toggle>
                <Toggle variant="outline" size="sm" pressed={number} onPressedChange={setNumber}>
                  Add a number
                </Toggle>
              </div>
              <FieldDescription className="text-xs">Random words are easier to remember and type than random characters, and just as hard to guess when there are enough of them.</FieldDescription>
            </FieldGroup>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Strength">{s?.label}</Head>
          <Figure on={!!result} className={s?.color} value={result ? Math.round(result.bits) : '—'} label="Bits of randomness each" />
          {result && <p className="text-xs text-muted-foreground">Guessing one would take {timeToGuess(result.bits)}, at 10 billion tries a second.</p>}
          <Button className="w-full" onClick={() => setRound((r) => r + 1)}>
            <RefreshCw />
            New {kind === 'password' ? 'passwords' : 'passphrases'}
          </Button>
        </section>

        <p className="mt-auto text-xs text-muted-foreground">
          Made fresh by the server's secure random generator for each request, and never stored. Passphrase words come from the EFF's long word list (CC BY 3.0).
        </p>
      </aside>
    </div>
  )
}
