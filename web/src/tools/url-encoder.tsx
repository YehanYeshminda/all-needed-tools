import { ArrowUp, Check, Copy, Eraser } from 'lucide-react'
import { useRef, useState } from 'react'
import { Head, Spec, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Parts = { protocol: string; username: string; host: string; port: number | null; path: string; query: [string, string][]; fragment: string | null }
type Answer = { component: string; whole: string; decoded: string; decoded_plus: string; parts: Parts | null }
type Mode = 'encode' | 'decode'

export default function UrlEncoder() {
  const [text, setText] = useState('')
  const [mode, setMode] = useState<Mode>('encode')
  const [whole, setWhole] = useState(false)
  const [plus, setPlus] = useState(true)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text)
  const { data, error } = useAnswer<Answer>('/api/url', text ? JSON.stringify({ text }) : null)
  const result = !data ? '' : mode === 'encode' ? (whole ? data.whole : data.component) : plus ? data.decoded_plus : data.decoded
  const parts = data?.parts

  function copy() {
    copyText(result).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    // Exactly a screen tall on wide screens: the text and the result on the left, how to change it and the link's parts on the right.
    <div ref={root} className={workbench}>
      <section className="grid h-[min(85svh,44rem)] min-h-0 grid-cols-1 grid-rows-2 gap-5 lg:h-auto">
        <div className="flex min-h-0 flex-col gap-3">
          <Head label={mode === 'encode' ? 'Text or link' : 'Encoded text'} />
          <Textarea
            aria-label="Text"
            placeholder={mode === 'encode' ? 'Paste a link, or a word to put inside one, like a search: red shoes & socks' : 'Paste something with %20s in it, like https%3A%2F%2Fexample.com%2F%3Fq%3Dred%2Bshoes'}
            className="field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed break-all"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          <Head label={mode === 'encode' ? 'Encoded' : 'Decoded'}>
            <Button variant="ghost" size="xs" disabled={!result} onClick={() => (setText(result), setMode(mode === 'encode' ? 'decode' : 'encode'))} title="Put this in the box above and switch direction">
              <ArrowUp />
              Use as input
            </Button>
            <Button size="xs" disabled={!result} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </Head>
          <output aria-live="polite" className={cn('min-h-0 flex-1 overflow-y-auto border-2 border-foreground bg-muted/40 px-3 py-2 font-mono text-sm leading-relaxed break-all whitespace-pre-wrap', !result && 'text-muted-foreground')}>
            {result || (mode === 'encode' ? 'Spaces become %20, & becomes %26, and so on.' : '%20 becomes a space again, and so on.')}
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
          <Head label="Direction" />
          <ToggleGroup type="single" variant="outline" spacing={0} className="w-full" value={mode} onValueChange={(v) => v && setMode(v as Mode)} aria-label="Direction">
            <ToggleGroupItem value="encode" className="flex-1">Encode</ToggleGroupItem>
            <ToggleGroupItem value="decode" className="flex-1">Decode</ToggleGroupItem>
          </ToggleGroup>
          {mode === 'encode' ? (
            <>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={whole ? 'whole' : 'part'} onValueChange={(v) => v && setWhole(v === 'whole')} aria-label="What it is">
                <ToggleGroupItem value="part" className="flex-1">Part of a link</ToggleGroupItem>
                <ToggleGroupItem value="whole" className="flex-1">Whole link</ToggleGroupItem>
              </ToggleGroup>
              <p className="text-xs text-muted-foreground">{whole ? 'Keeps the link working: only spaces and characters links can’t hold are encoded. / ? & = stay as they are.' : 'For a value going inside a link, like a search word. Everything but letters, digits and - _ . ~ is encoded, / ? & = included.'}</p>
            </>
          ) : (
            <>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={plus ? 'space' : 'plus'} onValueChange={(v) => v && setPlus(v === 'space')} aria-label="What + means">
                <ToggleGroupItem value="space" className="flex-1">+ is a space</ToggleGroupItem>
                <ToggleGroupItem value="plus" className="flex-1">+ stays +</ToggleGroupItem>
              </ToggleGroup>
              <p className="text-xs text-muted-foreground">Search forms write spaces as +. In the rest of a link, + is just a plus.</p>
            </>
          )}
        </section>

        <section className="space-y-2">
          <Head label="Link parts" />
          {parts ? (
            <dl className="divide-y border-b text-sm">
              <Spec label="Protocol" className="px-0 py-1.5">{parts.protocol}</Spec>
              {parts.username && <Spec label="User" className="px-0 py-1.5">{parts.username}</Spec>}
              <Spec label="Host" className="px-0 py-1.5" valueClassName="break-all">{parts.host}</Spec>
              {parts.port !== null && <Spec label="Port" className="px-0 py-1.5">{parts.port}</Spec>}
              <Spec label="Path" className="px-0 py-1.5" valueClassName="break-all">{parts.path}</Spec>
              {parts.query.map(([name, value], i) => (
                <Spec key={i} label={<span className="font-mono text-xs">?{name}</span>} className="px-0 py-1.5" valueClassName="break-all">
                  {value || '—'}
                </Spec>
              ))}
              {parts.fragment !== null && <Spec label="#" className="px-0 py-1.5" valueClassName="break-all">{parts.fragment}</Spec>}
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">Paste a whole link to see its host, path and each search value, decoded.</p>
          )}
        </section>

        <Button variant="outline" className="mt-auto" disabled={!text} onClick={() => setText('')}>
          <Eraser />
          Clear
        </Button>
      </aside>
    </div>
  )
}
