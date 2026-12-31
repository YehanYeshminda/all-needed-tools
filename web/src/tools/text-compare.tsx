import { ArrowLeftRight, ChevronsUpDown, Eraser } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Figure, Head, Spec, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { OFFLINE, statusMessage, useLimits } from '@/lib/api'
import { readText } from '@/lib/files'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { TEXT_FILES as ACCEPT } from '@/lib/formats'

type Line = { kind: 'same' | 'removed' | 'added'; old: number | null; new: number | null; parts: [string, boolean][] }
type Comparison = { lines: Line[]; same: number; removed: number; added: number }
type Side = 'before' | 'after'
type Row = { line: Line } | { fold: number; count: number }

/** Unchanged lines kept on each side of a change; longer unchanged stretches fold away. */
const CONTEXT = 3
/** More rows than this would make the page crawl. */
const MAX_ROWS = 5000

/** The lines to show: every change, a few unchanged lines around each, and folds for the rest (except folds opened by `open`). */
function rows(lines: Line[], open: number[]) {
  const out: Row[] = []
  for (let i = 0; i < lines.length; ) {
    if (lines[i].kind !== 'same') {
      out.push({ line: lines[i++] })
      continue
    }
    let end = i
    while (end < lines.length && lines[end].kind === 'same') end++
    const head = i === 0 ? 0 : CONTEXT
    const tail = end === lines.length ? 0 : CONTEXT
    const fold = end - i - head - tail
    if (fold > 1 && !open.includes(i)) out.push(...lines.slice(i, i + head).map((line) => ({ line })), { fold: i, count: fold }, ...lines.slice(end - tail, end).map((line) => ({ line })))
    else out.push(...lines.slice(i, end).map((line) => ({ line })))
    i = end
  }
  return out
}

const tint = { same: '', removed: 'bg-destructive/10', added: 'bg-success/12' }
const mark = { same: '', removed: 'bg-destructive/25', added: 'bg-success/30' }
const sign = { same: '', removed: '−', added: '+' }

export default function TextCompare() {
  const limits = useLimits()
  const [text, setText] = useState({ before: '', after: '' })
  const [ignoreCase, setIgnoreCase] = useState(false)
  const [ignoreSpace, setIgnoreSpace] = useState(false)
  const [result, setResult] = useState<Comparison | null>(null)
  const [error, setError] = useState('')
  // Folds opened for this result; a new result starts folded again.
  const [opened, setOpened] = useState<{ of: Comparison | null; at: number[] }>({ of: null, at: [] })
  const root = useRef<HTMLDivElement>(null)
  const empty = !text.before && !text.after
  useFitScreen(root, !empty)
  const max = limits?.text_bytes ?? Infinity // the server checks again either way

  async function load(files: File[], side?: Side) {
    const texts = files.filter((f) => accepts(ACCEPT, f))
    if (!texts.length) return toast.error('Open plain text files, like .txt or .md.')
    if (texts.some((f) => f.size > max)) return toast.error(`Files over ${formatBytes(max)} can't be compared.`)
    const [a, b] = await Promise.all(texts.slice(0, 2).map(readText))
    // Two files go one on each side; one goes where it was asked, or to the first empty side.
    if (b !== undefined && !side) setText({ before: a, after: b })
    else setText((t) => ({ ...t, [side ?? (t.before ? 'after' : 'before')]: a }))
  }
  useIncomingFiles(load)
  const drop = useDropTarget(load)

  // Compared on the server a moment after typing stops.
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(
      async () => {
        if (empty) return (setResult(null), setError(''))
        const body = JSON.stringify({ ...text, ignore_case: ignoreCase, ignore_whitespace: ignoreSpace })
        try {
          if (new Blob([body]).size > max) throw new Error(`Together the two texts are over ${formatBytes(max)}, the most that can be compared at once.`)
          const res = await fetch('/api/text/diff', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal })
          if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? statusMessage(res.status))
          setResult(await res.json())
          setError('')
        } catch (e) {
          if (!ctrl.signal.aborted) setError(e instanceof TypeError ? OFFLINE : (e as Error).message)
        }
      },
      empty ? 0 : 250,
    )
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text, empty, ignoreCase, ignoreSpace, max])

  const identical = !!result && result.removed + result.added === 0
  // Share of lines the two have in common; anything short of identical stays under 100.
  const match = !result ? 0 : identical ? 100 : Math.min(99, Math.round((200 * result.same) / (2 * result.same + result.removed + result.added)))
  const shown = result ? rows(result.lines, opened.of === result ? opened.at : []) : []
  const digits = `${String(result?.lines.length ?? 0).length + 2}ch`

  const input = (side: Side, label: string, placeholder: string) => (
    <div className="flex min-h-0 flex-col gap-2">
      <Head label={label}>
        <label className="cursor-pointer underline-offset-4 hover:text-foreground hover:underline">
          Open file
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              load([...(e.target.files ?? [])], side)
              e.target.value = ''
            }}
          />
        </label>
      </Head>
      <Textarea
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        className="field-sizing-fixed h-40 min-h-0 flex-auto resize-none font-mono text-sm lg:h-auto"
        value={text[side]}
        onChange={(e) => setText((t) => ({ ...t, [side]: e.target.value }))}
      />
    </div>
  )

  return (
    // Exactly a screen tall on wide screens: the two texts and how they differ on the left, the summary on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="flex min-h-0 flex-col gap-4">
        <div className="grid shrink-0 gap-3 sm:grid-cols-2 lg:h-[38%]">
          {input('before', 'Original', 'Paste the original text, or drop two files on the page.')}
          {input('after', 'Changed', 'Paste the changed version.')}
        </div>

        <div className="flex min-h-64 flex-1 flex-col gap-2 lg:min-h-0">
          <Head label="Differences">
            <span className="bg-destructive/25 px-1 text-foreground">− removed</span>
            <span className="rounded-sm bg-success/30 px-1 text-foreground">+ added</span>
          </Head>
          {error ? (
            <p role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {error}
            </p>
          ) : !result ? (
            <p className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-input/70 p-6 text-center text-sm text-muted-foreground">Put text in both boxes and every line that differs shows here, with the changed words marked.</p>
          ) : (
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border bg-background font-mono text-[0.8rem] leading-relaxed">
              {identical && <p className="border-b bg-success/12 px-3 py-1.5 font-sans text-sm font-semibold text-success">No differences{text.before !== text.after ? ', apart from what’s ignored' : ''}</p>}
              {shown.slice(0, MAX_ROWS).map((row) =>
                'fold' in row ? (
                  <button
                    key={`fold-${row.fold}`}
                    type="button"
                    onClick={() => setOpened((o) => ({ of: result, at: [...(o.of === result ? o.at : []), row.fold] }))}
                    className="flex w-full items-center gap-2 border-y border-dashed bg-muted/60 px-3 py-1 text-xs text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted"
                  >
                    <ChevronsUpDown className="size-3.5" />
                    {row.count.toLocaleString()} unchanged lines
                  </button>
                ) : (
                  <div key={`${row.line.old}-${row.line.new}`} className={cn('grid [contain-intrinsic-block-size:auto_1.6em] [content-visibility:auto]', tint[row.line.kind])} style={{ gridTemplateColumns: `${digits} ${digits} 1.5rem minmax(0,1fr)` }}>
                    <span className="pr-2 text-right text-muted-foreground tabular-nums select-none">{row.line.old}</span>
                    <span className="pr-2 text-right text-muted-foreground tabular-nums select-none">{row.line.new}</span>
                    <span className="text-center select-none">{sign[row.line.kind]}</span>
                    <span className="pr-3 break-words whitespace-pre-wrap">
                      {row.line.parts.map(([run, changed], k) => (
                        <span key={k} className={changed ? mark[row.line.kind] : undefined}>
                          {run}
                        </span>
                      ))}
                    </span>
                  </div>
                ),
              )}
              {shown.length > MAX_ROWS && <p className="px-3 py-2 text-xs text-muted-foreground">Showing the first {MAX_ROWS.toLocaleString()} of {shown.length.toLocaleString()} lines.</p>}
            </div>
          )}
        </div>
      </section>

      <aside aria-live="polite" className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Match">{result && (identical ? 'Identical' : `${(result.removed + result.added).toLocaleString()} lines differ`)}</Head>
          <Figure on={!!result} value={result ? `${match}%` : '—'} label="Of the lines are the same" />
          <dl className="divide-y border-b text-sm">
            <Spec label="Added" className="px-0 py-1.5" valueClassName={cn(result?.added && 'font-bold text-success')}>
              +{(result?.added ?? 0).toLocaleString()}
            </Spec>
            <Spec label="Removed" className="px-0 py-1.5" valueClassName={cn(result?.removed && 'font-bold text-destructive')}>
              −{(result?.removed ?? 0).toLocaleString()}
            </Spec>
            <Spec label="Unchanged" className="px-0 py-1.5">{(result?.same ?? 0).toLocaleString()}</Spec>
          </dl>
        </section>

        <section className="space-y-3">
          <Head label="Ignore" />
          <div className="grid grid-cols-2 gap-1.5">
            <Toggle variant="outline" size="sm" pressed={ignoreCase} onPressedChange={setIgnoreCase}>
              Capitals
            </Toggle>
            <Toggle variant="outline" size="sm" pressed={ignoreSpace} onPressedChange={setIgnoreSpace}>
              Extra spaces
            </Toggle>
          </div>
          <p className="text-xs text-muted-foreground">Lines that differ only in what’s ignored count as the same. A line that was edited shows twice: as it was, then as it is, with the changed words marked.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" disabled={empty} onClick={() => setText((t) => ({ before: t.after, after: t.before }))}>
            <ArrowLeftRight />
            Swap
          </Button>
          <Button variant="outline" disabled={empty} onClick={() => setText({ before: '', after: '' })}>
            <Eraser />
            Clear
          </Button>
        </div>
      </aside>
    </div>
  )
}
