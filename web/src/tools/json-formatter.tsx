import { Copy, Eraser, LoaderCircle } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'

type JsonError = { message: string; line?: number; column?: number }

export default function JsonFormatter() {
  const [input, setInput] = useState('')
  const [output, setOutput] = useState('')
  const [indent, setIndent] = useState('2')
  const [error, setError] = useState<JsonError | null>(null)
  const [busy, setBusy] = useState(false)

  async function run(spaces: number) {
    if (!input.trim()) return setError({ message: 'Paste some JSON into the input first.' })
    setBusy(true)
    try {
      const res = await fetch(`/api/json/format?indent=${spaces}`, { method: 'POST', body: input })
      if (res.ok) {
        setOutput(await res.text())
        setError(null)
        return
      }
      const err = await res.json().catch(() => ({ error: `Server error ${res.status}` }))
      // serde_json puts the location in the message too; we show it separately.
      setError({ message: String(err.error).replace(/ at line \d+ column \d+$/, ''), line: err.line, column: err.column })
      setOutput('')
    } catch {
      setError({ message: "Couldn't reach the server. Check your connection and try again." })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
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
              onClick={() => navigator.clipboard.writeText(output).then(() => toast.success('Copied to clipboard'))}
            >
              <Copy />
              Copy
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
