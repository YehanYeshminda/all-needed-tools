import { Eraser, FileUp } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, Spec, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { OFFLINE, statusMessage, useLimits } from '@/lib/api'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

export const ACCEPT = '.txt,.md,text/plain,text/markdown'

type Stats = {
  words: number
  characters: number
  characters_no_spaces: number
  sentences: number
  paragraphs: number
  lines: number
  reading_secs: number
  speaking_secs: number
}
const ZERO: Stats = { words: 0, characters: 0, characters_no_spaces: 0, sentences: 0, paragraphs: 0, lines: 0, reading_secs: 0, speaking_secs: 0 }

/** 0 → "0 sec", 150 → "2 min 30 sec", 4000 → "1 h 7 min" */
function duration(secs: number) {
  if (secs < 60) return `${secs} sec`
  const h = Math.floor(secs / 3600)
  const m = Math.floor(secs / 60) % 60
  if (h) return `${h} h ${m} min`
  return secs % 60 ? `${m} min ${secs % 60} sec` : `${m} min`
}

export default function WordCounter() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [stats, setStats] = useState<Stats>(ZERO)
  const [error, setError] = useState('')
  const [name, setName] = useState('') // the file it came from, if it did
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text)
  const max = limits?.text_bytes ?? Infinity // the server checks again either way

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a plain text file, like .txt or .md.')
    if (file.size > max) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(max)}.`)
    setText(await file.text())
    setName(file.name)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // Counted on the server a moment after typing stops; empty text is zero without asking.
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      if (!text) return (setStats(ZERO), setError(''))
      try {
        const res = await fetch('/api/text/stats', { method: 'POST', body: text, signal: ctrl.signal })
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? statusMessage(res.status))
        setStats(await res.json())
        setError('')
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e instanceof TypeError ? OFFLINE : (e as Error).message)
      }
    }, text ? 150 : 0)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text])

  const n = (v: number) => v.toLocaleString()
  const words = n(stats.words)
  return (
    // Exactly a screen tall on wide screens: the text on the left, the counts on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex h-[min(60svh,30rem)] min-h-0 flex-col gap-3 lg:h-auto">
        <Head label="Text">
          <span className="min-w-0 truncate" title={name || undefined}>
            {name || 'Counts update as you type'}
          </span>
        </Head>
        <Textarea
          aria-label="Text"
          placeholder="Type or paste your text here, or drop a .txt or .md file."
          className="field-sizing-fixed min-h-0 flex-1 resize-none text-base leading-relaxed"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </section>

      <aside aria-live="polite" className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Count" />
          {/* Long numbers get smaller so they always fit the block. */}
          <Figure on={stats.words > 0} value={<span style={{ fontSize: `${Math.min(1, 4 / words.length)}em` }}>{words}</span>} label={stats.words === 1 ? 'Word' : 'Words'} />
          <dl className="divide-y border-b text-sm">
            <Spec label="Characters" className="px-0 py-1.5">{n(stats.characters)}</Spec>
            <Spec label="Without spaces" className="px-0 py-1.5">{n(stats.characters_no_spaces)}</Spec>
            <Spec label="Sentences" className="px-0 py-1.5">{n(stats.sentences)}</Spec>
            <Spec label="Paragraphs" className="px-0 py-1.5">{n(stats.paragraphs)}</Spec>
            <Spec label="Lines" className="px-0 py-1.5">{n(stats.lines)}</Spec>
          </dl>
        </section>
        <section className="space-y-3">
          <Head label="Time" />
          <dl className="divide-y border-b text-sm">
            <Spec label="Reading" className="px-0 py-1.5">{duration(stats.reading_secs)}</Spec>
            <Spec label="Speaking aloud" className="px-0 py-1.5">{duration(stats.speaking_secs)}</Spec>
          </dl>
          <p className="text-xs text-muted-foreground">At 238 words a minute for reading and 150 for speaking, typical adult speeds.</p>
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
