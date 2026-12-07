import { Check, Copy, Eraser, LoaderCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { eyebrow } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ApiError, upload, useLimits } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { getSettings } from '@/lib/settings'
import { cn, formatBytes } from '@/lib/utils'

export const ACCEPT = '.json,application/json'

type JsonError = { message: string; line?: number; column?: number }

export default function JsonFormatter() {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [indent, setIndent] = useState(() => getSettings().json.indent as string)
  const [error, setError] = useState<JsonError | null>(null)
  const [sent, setSent] = useState<number | null>(null) // upload progress while formatting
  const busy = sent !== null
  const limits = useLimits()
  const [copied, setCopied] = useState(false)
  // Bumped on every attempt so repeating the same error or success still animates.
  const [attempt, setAttempt] = useState({ n: 0, ok: false })
  const root = useRef<HTMLDivElement>(null)

  // A .json file dropped here, or anywhere in the app, opens in the input.
  const open = async ([file]: File[]) => {
    if (limits && file.size > limits.json_bytes) {
      setError({ message: `${file.name} is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.json_bytes)}.` })
      return setAttempt((a) => ({ n: a.n + 1, ok: false }))
    }
    setInput(await file.text())
    setOutput('')
    setError(null)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  useGSAP(
    () => {
      if (attempt.n === 0) return
      if (attempt.ok) {
        // Success: a green glow fades off the output.
        gsap.fromTo(
          '#json-output',
          { boxShadow: '0 0 0 4px rgb(16 185 129 / 0.45)' },
          { boxShadow: '0 0 0 0px rgb(16 185 129 / 0)', duration: 0.6, ease: 'power2.out', clearProps: 'boxShadow' },
        )
      } else {
        // Error: the message shakes so you notice it even when it was already showing.
        gsap.fromTo('[role="alert"]', { x: -8 }, { x: 0, duration: 0.45, ease: 'elastic.out(1.2, 0.35)' })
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
    if (limits && body.size > limits.json_bytes) {
      setError({ message: `That's ${formatBytes(body.size)} of JSON. The limit is ${formatBytes(limits.json_bytes)}.` })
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
      if (e instanceof ApiError) setOutput('')
      setAttempt((a) => ({ n: a.n + 1, ok: false }))
    } finally {
      setSent(null)
    }
  }

  return (
    <div ref={root} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => run(Number(indent))} disabled={busy}>
          {busy && <LoaderCircle className="animate-spin" />}
          {busy ? 'Formatting…' : 'Format'}
        </Button>
        <Button variant="outline" onClick={() => run(0)} disabled={busy}>
          Minify
        </Button>
        <Select value={indent} onValueChange={setIndent}>
          <SelectTrigger className="w-32" aria-label="Indentation">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="2">2 spaces</SelectItem>
            <SelectItem value="4">4 spaces</SelectItem>
          </SelectContent>
        </Select>
        <span className="ml-auto hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
          <KbdGroup>
            <Kbd>Ctrl</Kbd>
            <Kbd>Enter</Kbd>
          </KbdGroup>
          to format
        </span>
      </div>

      {error && (
        <div role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error.line ? <span className="mr-2 font-mono text-xs">Line {error.line}, column {error.column}</span> : null}
          {error.message}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="flex min-h-9 items-center justify-between border-b pb-2">
            <Label htmlFor="json-input" className={cn(eyebrow, 'font-normal')}>Input</Label>
            <Button variant="ghost" size="sm" onClick={() => { setInput(''); setOutput(''); setError(null) }} disabled={!input}>
              <Eraser />
              Clear
            </Button>
          </div>
          <Textarea
            id="json-input"
            {...drop.props}
            spellCheck={false}
            placeholder='Paste JSON or drop a .json file, e.g. {"name": "Ada", "skills": ["math", "code"]}'
            className={cn('field-sizing-fixed h-[max(13rem,calc(100svh-27rem))] resize-none font-mono text-sm', drop.over && 'ring-2 ring-primary')}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(Number(indent))
            }}
          />
        </div>
        <div className="relative space-y-4">
          {busy && <UploadProgress sent={sent} working="Formatting…" className="absolute inset-x-3 top-16 z-10 rounded-md border bg-background/90 p-2 shadow-sm" />}
          <div className="flex min-h-9 items-center justify-between border-b pb-2">
            <Label htmlFor="json-output" className={cn(eyebrow, 'font-normal')}>Output</Label>
            <Button
              variant="ghost"
              size="sm"
              disabled={!output}
              onClick={() =>
                navigator.clipboard.writeText(output).then(() => {
                  toast.success('Copied to clipboard')
                  setCopied(true)
                  setTimeout(() => setCopied(false), 1500)
                })
              }
            >
              {copied ? <Check data-anim="copied" className="text-emerald-600 dark:text-emerald-400" /> : <Copy />}
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </div>
          <Textarea
            id="json-output"
            readOnly
            spellCheck={false}
            placeholder="Formatted JSON appears here"
            className="field-sizing-fixed h-[max(13rem,calc(100svh-27rem))] resize-none bg-muted/40 font-mono text-sm"
            value={output}
          />
        </div>
      </div>
    </div>
  )
}
