import { ArrowLeft, Check, Copy, Download, Eraser, FileUp } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { ResultText } from '@/components/result-text'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useAnswer, useLimits } from '@/lib/api'
import { copyText, showSpot } from '@/lib/feedback'
import { readText } from '@/lib/files'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { YAML_FILES as ACCEPT } from '@/lib/formats'

type Answer = { from: 'json' | 'yaml'; result: string; documents: number }

export default function YamlJson() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [name, setName] = useState('') // the file it came from, if it did
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const textBox = useRef<HTMLTextAreaElement>(null)
  useFitScreen(root, !!text)
  const { data, error } = useAnswer<Answer>('/api/yaml', text.trim() ? text : null)
  const answer = text.trim() && !error ? data : null
  const to = answer?.from === 'json' ? 'YAML' : 'JSON'
  // Both libraries end their messages with where the mistake is.
  const at = / at line (\d+) column (\d+)/.exec(error)

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a .yaml, .yml or .json file.')
    if (limits && file.size > limits.text_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.text_bytes)}.`)
    setText(await readText(file))
    setName(file.name)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  function copy() {
    if (!answer) return
    copyText(answer.result).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  function save(hand: typeof saveAs) {
    if (!answer) return
    const ext = answer.from === 'json' ? 'yaml' : 'json'
    hand(`${name.replace(/\.[^.]+$/, '') || 'converted'}.${ext}`, new Blob([answer.result], { type: answer.from === 'json' ? 'application/yaml' : 'application/json' }))
  }
  const box = 'field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed'

  return (
    // Exactly a screen tall on wide screens: what you paste beside what it becomes, then what to do with it on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <div className="grid min-h-0 gap-6 lg:grid-cols-2">
        <section className="flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={answer ? (answer.from === 'json' ? 'JSON' : 'YAML') : 'YAML or JSON'}>
            <span className="min-w-0 truncate" title={name || undefined}>
              {name}
            </span>
          </Head>
          <Textarea ref={textBox} aria-label="YAML or JSON" spellCheck={false} placeholder={'Paste YAML to get JSON, or JSON to get YAML:\n\nname: All Tools\nport: 3000\ntags:\n  - fast\n  - private'} className={cn(box, at && 'selection:bg-destructive selection:text-background')} value={text} onChange={(e) => setText(e.target.value)} />
        </section>
        <section className="flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={answer ? to : 'Result'}>
            <Button variant="ghost" size="xs" disabled={!answer} onClick={() => answer && (setText(answer.result), setName(''))} title="Put this in the box on the left to turn it back">
              <ArrowLeft />
              Use as input
            </Button>
          </Head>
          <ResultText aria-label="Result" placeholder="The other format appears here." className={cn(box, 'border-border')} value={answer?.result ?? ''} />
        </section>
      </div>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Turned">{answer && answer.documents > 1 && `${answer.documents} documents → a list`}</Head>
          {error ? (
            <div>
              <Figure on className="bg-destructive/10 text-destructive" value={at ? `${at[1]}:${at[2]}` : '!'} label={at ? 'Mistake at line : column' : 'Not turned'} />
              <p role="alert" className="mt-2 text-xs text-destructive">
                {error.replace(/ at line \d+ column \d+.*$/, '')}
                {/* It checks as you type, so it doesn't move your cursor by itself; this does, on request. */}
                {at && (
                  <button onClick={() => showSpot(textBox.current, Number(at[1]), Number(at[2]))} className="ml-1.5 font-semibold underline underline-offset-2 hover:no-underline">
                    Show me
                  </button>
                )}
              </p>
            </div>
          ) : (
            <Figure on={!!answer} value={answer ? `→ ${to}` : '—'} label={answer ? `From ${answer.from === 'json' ? 'JSON' : 'YAML'}` : 'Either way round'} />
          )}
          <Button variant="outline" className="w-full" disabled={!answer} onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <UseIn disabled={!answer} onClick={() => save(passOn)}>
            <Button variant="outline" className="w-full" disabled={!answer} onClick={() => save(saveAs)}>
              <Download />
              Download
            </Button>
          </UseIn>
        </section>
        <p className="text-xs text-muted-foreground">Text starting with {'{'} or [ is read as JSON, anything else as YAML. Several YAML documents, with --- between them, become one JSON list. Comments in YAML don’t carry over.</p>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="relative cursor-pointer">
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
