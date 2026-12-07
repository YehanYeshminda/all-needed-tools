import { Check, Copy, Eraser, LoaderCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { gsap, useGSAP } from '@/lib/gsap'

type JsonError = { message: string; line?: number; column?: number }

export default function JsonFormatter() {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [indent, setIndent] = useState('2')
  const [error, setError] = useState<JsonError | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  // Bumped on every attempt so repeating the same error or success still animates.
  const [attempt, setAttempt] = useState({ n: 0, ok: false })
  const root = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      if (attempt.n === 0) return
      if (attempt.ok) {
        // Success: a green glow fades off the output.
        gsap.fromTo(
          '#json-output',
          { boxShadow: '0 0 0 4px rgb(16 185 129 / 0.45)' },
          { boxShadow: '0 0 0 0px rgb(16 185 129 / 0)', duration: 1, ease: 'power2.out', clearProps: 'boxShadow' },
        )
      } else {
        // Error: the message shakes so you notice it even when it was already showing.
        gsap.fromTo('[role="alert"]', { x: -10 }, { x: 0, duration: 0.7, ease: 'elastic.out(1.2, 0.3)' })
      }
    },
    { dependencies: [attempt], scope: root },
  )
  useGSAP(
    () => {
      if (copied) gsap.fromTo('[data-anim="copied"]', { scale: 0, rotate: -45 }, { scale: 1, rotate: 0, duration: 0.45, ease: 'back.out(3)' })
    },
    { dependencies: [copied], scope: root },
  )

  async function run(spaces: number) {
    if (!input.trim()) {
      setError({ message: 'Paste some JSON into the input first.' })
      return setAttempt((a) => ({ n: a.n + 1, ok: false }))
    }
    setBusy(true)
    try {
      const res = await fetch(`/api/json/format?indent=${spaces}`, { method: 'POST', body: input })
      if (res.ok) {
        setOutput(await res.text())
        setError(null)
        setAttempt((a) => ({ n: a.n + 1, ok: true }))
        return
      }
      const err = await res.json().catch(() => ({ error: `Server error ${res.status}` }))
      // serde_json puts the location in the message too; we show it separately.
      setError({ message: String(err.error).replace(/ at line \d+ column \d+$/, ''), line: err.line, column: err.column })
      setOutput('')
      setAttempt((a) => ({ n: a.n + 1, ok: false }))
    } catch {
      setError({ message: "Couldn't reach the server. Check your connection and try again." })
      setAttempt((a) => ({ n: a.n + 1, ok: false }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={root} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => run(Number(indent))} disabled={busy}>
          {busy && <LoaderCircle className="animate-spin" />}
          Format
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
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error.line ? <span className="font-medium">Line {error.line}, column {error.column}: </span> : null}
          {error.message}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <div className="flex h-8 items-center justify-between">
            <Label htmlFor="json-input">Input</Label>
            <Button variant="ghost" size="sm" onClick={() => { setInput(''); setOutput(''); setError(null) }} disabled={!input}>
              <Eraser />
              Clear
            </Button>
          </div>
          <Textarea
            id="json-input"
            spellCheck={false}
            placeholder='{"name": "Ada", "skills": ["math", "code"]}'
            className="field-sizing-fixed h-[60vh] resize-none font-mono text-sm"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run(Number(indent))
            }}
          />
        </div>
        <div className="space-y-2">
          <div className="flex h-8 items-center justify-between">
            <Label htmlFor="json-output">Output</Label>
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
            className="field-sizing-fixed h-[60vh] resize-none bg-muted/40 font-mono text-sm"
            value={output}
          />
        </div>
      </div>
    </div>
  )
}
