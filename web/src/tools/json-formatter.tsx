import { Check, Copy, Download, Eraser, FileUp, LoaderCircle } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { ResultText } from '@/components/result-text'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ApiError, upload, useLimits } from '@/lib/api'
import { copyText, showSpot } from '@/lib/feedback'
import { readText } from '@/lib/files'
import { JSON_FILES as ACCEPT } from '@/lib/formats'
import { gsap, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { getSettings } from '@/lib/settings'
import { cn, formatBytes } from '@/lib/utils'

type JsonError = { message: string; line?: number; column?: number }

export default function JsonFormatter() {
  const [input, setInput] = useState('')
  const [name, setName] = useState('') // of the file that was opened
  const [output, setOutput] = useState('')
  const [indent, setIndent] = useState(() => getSettings().json.indent as string)
  const [error, setError] = useState<JsonError | null>(null)
  const inputBox = useRef<HTMLTextAreaElement>(null)
  const [sent, setSent] = useState<number | null>(null) // upload progress while formatting
  const busy = sent !== null
  const limits = useLimits()
  const [copied, setCopied] = useState(false)
  // Bumped on every attempt so repeating the same error or success still animates.
  const [attempt, setAttempt] = useState({ n: 0, ok: false })
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!input)

  // A .json file dropped here, or anywhere in the app, opens in the input.
  const open = async ([file]: File[]) => {
    if (!file) return
    if (limits && file.size > limits.text_bytes) {
      setError({ message: `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.text_bytes)}.` })
      return setAttempt((a) => ({ n: a.n + 1, ok: false }))
    }
    setInput(await readText(file))
    setName(file.name)
    setOutput('')
    setError(null)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  useGSAP(
    () => {
      if (attempt.n === 0) return
      if (attempt.ok) {
        // Success: the output gets the "result is here" stamp.
        stamp('#json-output')
      } else {
        // Error: the figure and message shake so you notice them even when they were already showing.
        gsap.fromTo('[data-anim="error"]', { x: -8 }, { x: 0, duration: 0.45, ease: 'elastic.out(1.2, 0.35)' })
      }
    },
    { dependencies: [attempt], scope: root },
  )
  useGSAP(
    () => {
      if (copied) gsap.fromTo('[data-anim="copied"]', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })
    },
    { dependencies: [copied], scope: root },
  )

  async function run(spaces: number) {
    if (!input.trim()) {
      setError({ message: 'Paste some JSON into the input first.' })
      return setAttempt((a) => ({ n: a.n + 1, ok: false }))
    }
    const body = new Blob([input])
    if (limits && body.size > limits.text_bytes) {
      setError({ message: `That's ${formatBytes(body.size)} of JSON. The limit is ${formatBytes(limits.text_bytes)}.` })
      return setAttempt((a) => ({ n: a.n + 1, ok: false }))
    }
    setSent(0)
    try {
      setOutput(await (await upload(`/api/json/format?indent=${spaces}`, body, { onProgress: setSent })).text())
      setError(null)
      setAttempt((a) => ({ n: a.n + 1, ok: true }))
    } catch (e) {
      const { line, column } = e instanceof ApiError ? (e.body as { line?: number; column?: number }) : {}
      // serde_json puts the location in the message too; we show it separately.
      setError({ message: (e as Error).message.replace(/ at line \d+ column \d+$/, ''), line, column })
      if (line) showSpot(inputBox.current, line, column ?? 1) // select the mistake in the input
      if (e instanceof ApiError) setOutput('')
      setAttempt((a) => ({ n: a.n + 1, ok: false }))
    } finally {
      setSent(null)
    }
  }

  const copy = () =>
    copyText(output).then(() => {
      toast.success('Copied to clipboard')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  // Measured only when they change: each of these walks the whole text.
  const lines = useMemo(() => (output ? output.split('\n').length : 0), [output])
  const outBytes = useMemo(() => new Blob([output]).size, [output])
  const inBytes = useMemo(() => new Blob([input]).size, [input])
  const save = (hand: typeof saveAs) => hand(`${name.replace(/\.[^.]*$/, '') || 'formatted'}.json`, new Blob([output], { type: 'application/json' }))
  const box = 'field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm'

  return (
    // Exactly a screen tall on wide screens: input and output side by side, the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <div className="grid min-h-0 gap-x-6 gap-y-6 lg:grid-cols-2">
        <section className="flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label="Input">
            <KbdGroup className="hidden sm:flex">
              <Kbd>Ctrl</Kbd>
              <Kbd>Enter</Kbd>
            </KbdGroup>
            <span className="hidden sm:inline">formats</span>
          </Head>
          <Textarea
            ref={inputBox}
            aria-label="JSON to format"
            spellCheck={false}
            placeholder='Paste JSON or drop a .json file, e.g. {"name": "Ada", "skills": ["math", "code"]}'
            className={cn(box, error?.line && 'selection:bg-destructive selection:text-background')} // the mistake is selected: make it red
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(Number(indent))
            }}
          />
        </section>
        <section className="relative flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label="Output">{lines > 0 && `${lines.toLocaleString()} ${lines === 1 ? 'line' : 'lines'}`}</Head>
          <ResultText id="json-output" aria-label="Formatted JSON" placeholder="Formatted JSON appears here" className={cn(box, 'border-border')} value={output} />
          {busy && <UploadProgress sent={sent} working="Formatting…" className="absolute inset-x-3 top-12 z-10 rounded-lg border bg-background p-2.5 shadow-md" />}
        </section>
      </div>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Format" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={indent} onValueChange={(v) => v && setIndent(v)} aria-label="Indentation">
            <ToggleGroupItem value="2" className="flex-1">2 spaces</ToggleGroupItem>
            <ToggleGroupItem value="4" className="flex-1">4 spaces</ToggleGroupItem>
          </ToggleGroup>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => run(Number(indent))} disabled={busy}>
              {busy && <LoaderCircle className="animate-spin" />}
              Format
            </Button>
            <Button variant="outline" onClick={() => run(0)} disabled={busy}>
              Minify
            </Button>
          </div>
        </section>

        <section className="space-y-3">
          <Head label="Result">{output && `${formatBytes(inBytes)} → ${formatBytes(outBytes)}`}</Head>
          {/* Valid: the line count in the category colour. Invalid: where the mistake is, in red. */}
          {error ? (
            <div data-anim="error">
              <Figure on className="bg-destructive/10 text-destructive" value={error.line ? `${error.line}:${error.column}` : '!'} label={error.line ? 'Mistake at line : column' : 'Not formatted'} />
              <p role="alert" className="mt-2 text-xs text-destructive">
                {error.message}
              </p>
            </div>
          ) : (
            <Figure on={!!output} value={output ? lines.toLocaleString() : '—'} label={output ? `Valid JSON · ${lines === 1 ? 'line' : 'lines'}` : 'Format to check it'} />
          )}
          <Button variant="outline" className="w-full" disabled={!output} onClick={copy}>
            {copied ? <Check data-anim="copied" className="text-emerald-600 dark:text-emerald-400" /> : <Copy />}
            {copied ? 'Copied' : 'Copy output'}
          </Button>
          <UseIn disabled={!output} onClick={() => save(passOn)}>
            <Button variant="outline" className="w-full" disabled={!output} onClick={() => save(saveAs)}>
              <Download />
              Download .json
            </Button>
          </UseIn>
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
          <Button variant="outline" disabled={!input} onClick={() => (setInput(''), setName(''), setOutput(''), setError(null))}>
            <Eraser />
            Clear
          </Button>
        </div>
      </aside>
    </div>
  )
}
