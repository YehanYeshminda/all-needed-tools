import { Eraser, FileUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { display, eyebrow, Panel, Spec } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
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
  const max = limits?.text_bytes ?? Infinity // the server checks again either way

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a plain text file, like .txt or .md.')
    if (file.size > max) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(max)}.`)
    setText(await file.text())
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
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="space-y-4">
        <div className="flex min-h-9 items-center justify-between border-b-2 border-foreground pb-2">
          <Label htmlFor="text" className={cn(eyebrow, 'font-normal')}>
            Text
          </Label>
          <div className="flex">
            <Button variant="ghost" size="sm" asChild>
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
            <Button variant="ghost" size="sm" onClick={() => setText('')} disabled={!text}>
              <Eraser />
              Clear
            </Button>
          </div>
        </div>
        <Textarea
          id="text"
          {...drop.props}
          placeholder="Type or paste your text here. The counts update as you write."
          className={cn('field-sizing-fixed h-[max(16rem,calc(100svh-22rem))] resize-none text-base leading-relaxed', drop.over && 'ring-2 ring-primary')}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>

      <aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
        {/* The main count as a poster block in the category colour. */}
        <div aria-live="polite" className="bg-(--cat) px-5 pt-5 pb-4 text-(--cat-fg)">
          <p className={cn(display, 'text-[clamp(3.5rem,6vw,5.5rem)] leading-[0.85] tracking-[-0.03em] tabular-nums break-all')}>{n(stats.words)}</p>
          <p className="mt-3 font-mono text-xs uppercase">{stats.words === 1 ? 'Word' : 'Words'}</p>
        </div>
        <Panel label="Counts">
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Characters" className="px-0">{n(stats.characters)}</Spec>
            <Spec label="Without spaces" className="px-0">{n(stats.characters_no_spaces)}</Spec>
            <Spec label="Sentences" className="px-0">{n(stats.sentences)}</Spec>
            <Spec label="Paragraphs" className="px-0">{n(stats.paragraphs)}</Spec>
            <Spec label="Lines" className="px-0">{n(stats.lines)}</Spec>
          </dl>
        </Panel>
        <Panel label="Time">
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Reading" className="px-0">{duration(stats.reading_secs)}</Spec>
            <Spec label="Speaking aloud" className="px-0">{duration(stats.speaking_secs)}</Spec>
          </dl>
          <p className="text-xs text-muted-foreground">At 238 words a minute for reading and 150 for speaking, typical adult speeds.</p>
        </Panel>
      </aside>
    </div>
  )
}
