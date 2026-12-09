import { ArrowUp, Check, Copy, Eraser, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { useAnswer, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { TEXT_FILES as ACCEPT } from '@/lib/formats'

const ORDERS = [
  ['keep', 'As they are'],
  ['az', 'A → Z'],
  ['za', 'Z → A'],
  ['natural', '1, 2, 10'],
  ['length', 'Shortest first'],
  ['reverse', 'Last first'],
] as const
type Order = (typeof ORDERS)[number][0]
const CLEAN = [
  ['trim', 'Trim spaces'],
  ['drop_empty', 'Drop blank lines'],
  ['unique', 'Drop repeats'],
  ['ignore_case', 'Apple = apple'],
] as const
type Clean = Record<(typeof CLEAN)[number][0], boolean>

export default function SortLines() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [name, setName] = useState('') // the file it came from, if it did
  const [order, setOrder] = useState<Order>('az')
  const [clean, setClean] = useState<Clean>({ trim: true, drop_empty: true, unique: true, ignore_case: false })
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text)
  const { data, error } = useAnswer<{ text: string; before: number; after: number }>('/api/text/lines', text ? JSON.stringify({ text, order, ...clean }) : null)
  const result = text ? (data?.text ?? '') : ''
  const max = limits?.text_bytes ?? Infinity

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a plain text file, like .txt or .md.')
    if (file.size > max) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(max)}.`)
    setText(await file.text())
    setName(file.name)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  function copy() {
    copyText(result).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  const removed = data && text ? data.before - data.after : 0

  return (
    // Exactly a screen tall on wide screens: the lines and the result on the left, how to sort and clean them on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="grid h-[min(85svh,44rem)] min-h-0 grid-cols-1 grid-rows-2 gap-5 lg:h-auto">
        <div className="flex min-h-0 flex-col gap-3">
          <Head label="Your lines">
            <span className="min-w-0 truncate" title={name || undefined}>
              {name || 'Type, paste, or drop a .txt file'}
            </span>
          </Head>
          <Textarea aria-label="Your lines" placeholder="One item a line: names, emails, words, file names…" className="field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          <Head label={`Result${data && text ? ` · ${data.after.toLocaleString()} lines` : ''}`}>
            <Button variant="ghost" size="xs" disabled={!result} onClick={() => (setText(result), setName(''))} title="Put this in the box above to work on it again">
              <ArrowUp />
              Use as text
            </Button>
            <Button size="xs" disabled={!result} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </Head>
          <output aria-live="polite" className={cn('min-h-0 flex-1 overflow-y-auto border-2 border-foreground bg-muted/40 px-3 py-2 font-mono text-sm leading-relaxed break-words whitespace-pre-wrap', !result && 'font-sans text-muted-foreground')}>
            {result || 'Your lines appear here, sorted and cleaned.'}
          </output>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Order" />
          <div className="grid grid-cols-2 gap-1.5">
            {ORDERS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={order === key}
                onClick={() => setOrder(key)}
                className={cn('truncate border-2 px-2.5 py-2 text-left font-mono text-sm', order === key ? 'border-foreground bg-(--cat) font-semibold text-(--cat-fg)' : 'border-foreground/15 hover:border-foreground')}
              >
                {label}
              </button>
            ))}
          </div>
          {order === 'natural' && <p className="text-xs text-muted-foreground">Numbers sort by their value, so “file 2” comes before “file 10”.</p>}
        </section>
        <section className="space-y-3">
          <Head label="Clean" />
          <div className="grid grid-cols-2 gap-1.5">
            {CLEAN.map(([key, label]) => (
              <Toggle key={key} variant="outline" size="sm" pressed={clean[key]} onPressedChange={(on) => setClean((c) => ({ ...c, [key]: on }))}>
                {label}
              </Toggle>
            ))}
          </div>
        </section>
        <section className="space-y-3">
          <Head label="Lines">{data && text && `${data.before.toLocaleString()} → ${data.after.toLocaleString()}`}</Head>
          <Figure on={removed > 0} value={removed > 0 ? `−${removed.toLocaleString()}` : '0'} label={removed === 1 ? 'Line dropped' : 'Lines dropped'} />
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <FileUp />
              Open file
              <input
                type="file"
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  open([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
          <Button variant="outline" disabled={!text} onClick={() => (setText(''), setName(''))}>
            <Eraser />
            Clear
          </Button>
        </div>
      </aside>
    </div>
  )
}
