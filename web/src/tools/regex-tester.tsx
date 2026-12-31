import { Check, Copy } from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import { Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Span = { start: number; end: number; text: string }
type Answer = { count: number; matches: (Span & { groups: (Span | null)[] })[]; names: (string | null)[]; replaced: string | null }

const FLAGS = [
  ['i', 'Ignore case'],
  ['m', '^ $ per line'],
  ['s', '. matches \\n'],
  ['x', 'Spaces ignored'],
] as const

/** The text with each match marked, every other one in ink so two side by side stay apart. */
function marked(text: string, matches: Answer['matches']) {
  const out: ReactNode[] = []
  let at = 0
  matches.forEach((m, i) => {
    // Skips empty matches, and ones from a moment ago that no longer line up with the text being typed.
    if (m.end <= m.start || m.start < at || text.slice(m.start, m.end) !== m.text) return
    out.push(text.slice(at, m.start), <mark key={i} className={i % 2 ? 'rounded-[3px] bg-primary/45 text-foreground' : 'rounded-[3px] bg-primary/22 text-foreground'}>{m.text}</mark>)
    at = m.end
  })
  out.push(text.slice(at))
  return out
}

export default function RegexTester() {
  const [pattern, setPattern] = useState('')
  const [text, setText] = useState('')
  const [flags, setFlags] = useState('')
  const [replace, setReplace] = useState('')
  const [view, setView] = useState<'matches' | 'replaced'>('matches')
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!pattern || !!text)
  const { data, error } = useAnswer<Answer>('/api/regex', pattern ? JSON.stringify({ pattern, text, flags, replace: view === 'replaced' ? replace : undefined }) : null)
  const answer = pattern && !error ? data : null

  function copy() {
    copyText(answer?.replaced ?? '').then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    // Exactly a screen tall on wide screens: the pattern, the text and what it matches on the left; flags, replacing and the list of matches on the right.
    <div ref={root} className={workbench}>
      <section className="flex min-h-0 flex-col gap-5">
        <div className="space-y-3">
          <Head label="Pattern">Rust regex syntax</Head>
          <label className="flex items-center rounded-lg border border-input bg-background font-mono text-base focus-within:ring-3 focus-within:ring-ring/50">
            <span aria-hidden className="pl-3 text-muted-foreground">/</span>
            <input aria-label="Pattern" spellCheck={false} autoComplete="off" placeholder="(\w+)@(\w+)\.com" aria-invalid={!!error} className="min-w-0 flex-1 bg-transparent px-1 py-2 outline-none placeholder:text-muted-foreground/60" value={pattern} onChange={(e) => setPattern(e.target.value)} />
            <span aria-hidden className="pr-3 text-muted-foreground">/{flags}</span>
          </label>
          {error && (
            <pre role="alert" className="overflow-x-auto font-mono text-xs whitespace-pre text-destructive">
              {error}
            </pre>
          )}
        </div>
        <div className="grid h-[min(80svh,40rem)] min-h-0 grid-cols-1 grid-rows-2 gap-5 lg:h-auto lg:flex-1">
          <div className="flex min-h-0 flex-col gap-3">
            <Head label="Test text" />
            <Textarea aria-label="Test text" spellCheck={false} placeholder="Paste text to search, like a log, a list of emails or some code." className="field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
          </div>
          <div className="flex min-h-0 flex-col gap-3">
            <Head label={view === 'matches' ? 'Matches' : 'Replaced'}>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" value={view} onValueChange={(v) => v && setView(v as typeof view)} aria-label="Show">
                <ToggleGroupItem value="matches">Matches</ToggleGroupItem>
                <ToggleGroupItem value="replaced">Replaced</ToggleGroupItem>
              </ToggleGroup>
              {view === 'replaced' && (
                <Button size="xs" disabled={!answer?.replaced} onClick={copy}>
                  {copied ? <Check /> : <Copy />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              )}
            </Head>
            <output aria-live="polite" className={cn('min-h-0 flex-1 overflow-y-auto rounded-lg border bg-background px-3 py-2 font-mono text-sm leading-relaxed break-words whitespace-pre-wrap', !text && 'font-sans text-muted-foreground')}>
              {!text ? 'The text appears here with every match marked.' : view === 'replaced' ? (answer?.replaced ?? text) : answer ? marked(text, answer.matches) : text}
            </output>
          </div>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Flags" />
          <div className="grid grid-cols-2 gap-1.5">
            {FLAGS.map(([flag, label]) => (
              <Toggle key={flag} variant="outline" size="sm" className="justify-start" pressed={flags.includes(flag)} onPressedChange={(on) => setFlags((f) => (on ? [...f, flag].sort().join('') : f.replace(flag, '')))}>
                <span className="font-mono font-bold">{flag}</span>
                {label}
              </Toggle>
            ))}
          </div>
        </section>
        <section className="space-y-3">
          <Head label="Replace" />
          <Field className="gap-1.5">
            <FieldLabel htmlFor="replace" className="sr-only">
              Replace with
            </FieldLabel>
            <Input id="replace" spellCheck={false} placeholder="$2: $1" className="font-mono" value={replace} onChange={(e) => (setReplace(e.target.value), setView('replaced'))} />
            <FieldDescription className="text-xs">Each match becomes this. $1 stands for the first group, ${'{name}'} for a named one; empty deletes the matches.</FieldDescription>
          </Field>
        </section>
        {/* On wide screens the list takes what the column has left and scrolls there, never less than a few matches' worth. */}
        <section className="flex flex-col gap-3 lg:min-h-72 lg:flex-1">
          <Head label="Found">{answer && answer.count > answer.matches.length && `First ${answer.matches.length.toLocaleString()} listed`}</Head>
          <Figure on={!!answer?.count} value={answer ? answer.count.toLocaleString() : '—'} label={answer?.count === 1 ? 'Match' : 'Matches'} />
          {answer && answer.matches.length > 0 && (
            <ol className="max-h-[60svh] divide-y overflow-y-auto border-b font-mono text-xs lg:max-h-none lg:min-h-0 lg:flex-1">
              {answer.matches.slice(0, 200).map((m, i) => (
                <li key={i} className="space-y-0.5 py-1.5">
                  <div className="flex gap-2">
                    <span className="shrink-0 text-muted-foreground">{i + 1}</span>
                    <span className="min-w-0 flex-1 truncate" title={m.text}>
                      {m.text || '(empty)'}
                    </span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {m.start}–{m.end}
                    </span>
                  </div>
                  {m.groups.map((g, k) => (
                    <div key={k} className="flex gap-2 pl-6 text-muted-foreground">
                      <span className="shrink-0">{answer.names[k] ?? `$${k + 1}`}</span>
                      <span className={cn('min-w-0 truncate', g && 'text-foreground')}>{g ? g.text || '(empty)' : '(no match)'}</span>
                    </div>
                  ))}
                </li>
              ))}
            </ol>
          )}
        </section>

        <p className="mt-auto text-xs text-muted-foreground">Rust’s regex syntax is close to JavaScript’s and PCRE’s, but has no look-ahead, look-behind or back-references. In return no pattern can hang on any text.</p>
      </aside>
    </div>
  )
}
