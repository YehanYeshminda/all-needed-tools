import { ArrowUp, Check, Copy, Eraser, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Head, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useAnswer, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { readText } from '@/lib/files'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { TEXT_FILES as ACCEPT } from '@/lib/formats'

// Each case is named in itself, so the list shows what it does.
const WRITING = [
  ['sentence', 'Sentence case'],
  ['title', 'Title Case'],
  ['upper', 'UPPER CASE'],
  ['lower', 'lower case'],
] as const
const CODE = [
  ['camel', 'camelCase'],
  ['pascal', 'PascalCase'],
  ['snake', 'snake_case'],
  ['kebab', 'kebab-case'],
  ['constant', 'CONSTANT_CASE'],
  ['dot', 'dot.case'],
] as const
type Case = (typeof WRITING)[number][0] | (typeof CODE)[number][0]

export default function CaseConverter() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [name, setName] = useState('') // the file it came from, if it did
  const [pick, setPick] = useState<Case>('title')
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text)
  const { data, error } = useAnswer<Record<Case, string>>('/api/text/case', text ? JSON.stringify({ text }) : null)
  const result = data?.[pick] ?? ''
  const max = limits?.text_bytes ?? Infinity

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a plain text file, like .txt or .md.')
    if (file.size > max) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(max)}.`)
    setText(await readText(file))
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

  const option = ([key, label]: readonly [Case, string]) => (
    <button
      key={key}
      type="button"
      aria-pressed={pick === key}
      onClick={() => setPick(key)}
      className={cn('truncate rounded-md border px-2 py-2 text-left text-xs', pick === key ? 'border-ring bg-accent font-semibold text-accent-foreground' : 'bg-background hover:border-input')}
    >
      {label}
    </button>
  )
  const label = [...WRITING, ...CODE].find(([key]) => key === pick)?.[1] ?? ''

  return (
    // Exactly a screen tall on wide screens: the text and the result on the left, the cases on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="grid h-[min(85svh,44rem)] min-h-0 grid-cols-1 grid-rows-2 gap-5 lg:h-auto">
        <div className="flex min-h-0 flex-col gap-3">
          <Head label="Your text">
            <span className="min-w-0 truncate" title={name || undefined}>
              {name || 'Type, paste, or drop a .txt file'}
            </span>
          </Head>
          <Textarea aria-label="Your text" placeholder="Paste the text to change, like a heading in capitals or a list of names to turn into code." className="field-sizing-fixed min-h-0 flex-1 resize-none text-base leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          <Head label={label}>
            <Button variant="ghost" size="xs" disabled={!result} onClick={() => (setText(result), setName(''))} title="Put this in the box above to change it again">
              <ArrowUp />
              Use as text
            </Button>
            <Button size="xs" disabled={!result} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </Head>
          <output aria-live="polite" className={cn('min-h-0 flex-1 overflow-y-auto rounded-lg border bg-background px-3 py-2 text-base leading-relaxed break-words whitespace-pre-wrap', !result && 'text-muted-foreground')}>
            {result || 'Your text appears here in the case you pick.'}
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
          <Head label="For writing" />
          <div className="grid grid-cols-2 gap-1.5">{WRITING.map(option)}</div>
        </section>
        <section className="space-y-3">
          <Head label="For code" />
          <div className="grid grid-cols-2 gap-1.5">{CODE.map(option)}</div>
          <p className="text-xs text-muted-foreground">Each line becomes one name. Words are split at spaces, symbols and capitals, so parseHTTPResponse works too.</p>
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
