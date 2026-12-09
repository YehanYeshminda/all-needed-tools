import { Check, Copy, RefreshCw } from 'lucide-react'
import { useState } from 'react'
import { Head, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Unit = 'paragraphs' | 'sentences' | 'words'
const MAX: Record<Unit, number> = { paragraphs: 20, sentences: 50, words: 500 }
const START: Record<Unit, number> = { paragraphs: 3, sentences: 5, words: 50 }

export default function LoremIpsum() {
  const [unit, setUnit] = useState<Unit>('paragraphs')
  const [count, setCount] = useState(3)
  const [draft, setDraft] = useState<number>() // the slider while it's dragged
  const [classic, setClassic] = useState(true)
  const [html, setHtml] = useState(false)
  const [round, setRound] = useState(0) // bumped for fresh text with the same settings
  const [copied, setCopied] = useState(false)
  const { data, error } = useAnswer<{ text: string; words: number }>('/api/lorem', JSON.stringify({ count, unit, classic, html, round }), 0)

  function copy() {
    if (!data) return
    copyText(data.text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    // Exactly a screen tall on wide screens: the text on the left, how much and what kind on the right.
    <div className={workbench}>
      <section className="flex h-[min(80svh,40rem)] min-h-0 flex-col gap-3 lg:h-auto">
        <Head label={`Placeholder text${data ? ` · ${data.words.toLocaleString()} words` : ''}`}>
          <Button size="xs" disabled={!data} onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
        </Head>
        <output aria-live="polite" className={cn('min-h-0 flex-1 overflow-y-auto border-2 border-foreground px-4 py-3 leading-relaxed whitespace-pre-wrap md:px-6 md:py-5', html ? 'bg-muted/40 font-mono text-sm break-all' : 'text-pretty md:text-lg')}>
          {data?.text}
        </output>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="How much" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={unit} onValueChange={(v) => v && (setUnit(v as Unit), setCount(START[v as Unit]))} aria-label="Count in">
            <ToggleGroupItem value="paragraphs" className="flex-1">Paragraphs</ToggleGroupItem>
            <ToggleGroupItem value="sentences" className="flex-1">Sentences</ToggleGroupItem>
            <ToggleGroupItem value="words" className="flex-1">Words</ToggleGroupItem>
          </ToggleGroup>
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel className="capitalize">{unit}</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{draft ?? count}</span>
            </div>
            <Slider min={1} max={MAX[unit]} step={1} value={[draft ?? count]} onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => (setDraft(undefined), setCount(v))} aria-label={`How many ${unit}`} />
          </Field>
        </section>
        <section className="space-y-3">
          <Head label="Kind" />
          <div className="grid grid-cols-2 gap-1.5">
            <Toggle variant="outline" size="sm" pressed={classic} onPressedChange={setClassic}>
              Lorem ipsum…
            </Toggle>
            <Toggle variant="outline" size="sm" className="font-mono" pressed={html} onPressedChange={setHtml}>
              {'<p> tags'}
            </Toggle>
          </div>
          <p className="text-xs text-muted-foreground">{classic ? 'Starts with the usual “Lorem ipsum dolor sit amet”.' : 'Random from the first word.'} Scrambled Latin, so it reads like text without saying anything.</p>
        </section>
        <Button className="mt-auto" onClick={() => setRound((r) => r + 1)}>
          <RefreshCw />
          New text
        </Button>
      </aside>
    </div>
  )
}
