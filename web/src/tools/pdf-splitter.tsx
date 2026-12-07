import { Download, Plus, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, pad, Panel, Spec } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { ACCEPT, isPdf } from '@/tools/pdf-merger'

/** A PDF and each page's [width, height] as shown, from /api/pdf/info. */
type Doc = { file: File; pages: [number, number][] }

const MAX_FILES = 500 // the server's limit for one split
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Pages from a list like "1-3, 5, 9-" (to the end), sorted and without repeats, or what's wrong with it. The server checks again. */
function parsePages(spec: string, count: number): number[] | string {
  const pages = new Set<number>()
  for (const part of spec.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*(?:-\s*(\d*))?$/.exec(part)
    if (!m) return `"${part}" isn't a page or range. Use numbers like 1-3, 5 or 9-.`
    const from = Number(m[1])
    const to = m[2] === undefined ? from : m[2] === '' ? count : Number(m[2])
    const last = Math.max(from, to)
    if (from < 1 || last > count) return `There's no page ${from < 1 ? 0 : last}: this PDF has ${count} ${count === 1 ? 'page' : 'pages'}.`
    if (from > to) return `"${part}" runs backwards. Write it as ${to}-${from}.`
    range(from, to).forEach((p) => pages.add(p))
  }
  return [...pages].sort((a, b) => a - b)
}

/** [1, 2, 3, 5] → "1-3,5" */
function compact(pages: number[]) {
  const runs: [number, number][] = []
  for (const p of pages) {
    const last = runs.at(-1)
    if (last && last[1] + 1 === p) last[1] = p
    else runs.push([p, p])
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',')
}

export default function PdfSplitter() {
  const limits = useLimits()
  const [doc, setDoc] = useState<Doc | null>(null)
  const [reading, setReading] = useState<{ file: File; sent: number } | null>(null)
  const [error, setError] = useState('')
  const [mode, setMode] = useState<'extract' | 'split'>('extract')
  const [picked, setPicked] = useState('') // the pages to extract, as typed (clicking pages writes it too)
  const [by, setBy] = useState<'every' | 'custom'>('every')
  const [every, setEvery] = useState('1')
  const [custom, setCustom] = useState('')
  const [sent, setSent] = useState<number | null>(null) // upload progress while splitting
  const anchor = useRef(0) // the page clicked last, for shift-click
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })

  async function open(files: File[]) {
    const file = files.find(isPdf)
    if (!file) return toast.error('Only PDF files can be split.')
    if (limits && file.size > limits.pdf_total_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.pdf_total_bytes)}.`)
    if (files.length > 1) toast('Split works on one PDF at a time, so the first one is open.')
    setReading({ file, sent: 0 })
    setError('')
    try {
      const blob = await upload('/api/pdf/info', file, { onProgress: (sent) => setReading({ file, sent }) })
      const { pages } = JSON.parse(await blob.text()) as { pages: [number, number][] }
      setDoc({ file, pages })
      setPicked('')
      setCustom('')
      anchor.current = 0
    } catch (e) {
      // With a PDF already open, it stays open.
      if (doc) toast.error((e as Error).message)
      else setError((e as Error).message)
    } finally {
      setReading(null)
    }
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  if (!doc) {
    return reading ? (
      <Panel label="Reading pages" aside={<span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{reading.file.name}</span>}>
        <UploadProgress sent={reading.sent} working="Counting pages…" />
      </Panel>
    ) : (
      <div className="space-y-4">
        <Dropzone accept={ACCEPT} title="Drop a PDF here" hint="Then pick the pages to pull out, or how to split it into files." onFiles={open} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  }

  // The files this will make, as lists of pages, or what's wrong with the input.
  const count = doc.pages.length
  const files: number[][] = []
  let problem = ''
  if (mode === 'extract') {
    const pages = parsePages(picked, count)
    if (typeof pages === 'string') problem = pages
    else if (pages.length) files.push(pages)
  } else if (by === 'every') {
    const n = Number(every)
    if (!Number.isInteger(n) || n < 1) problem = 'Pages per file must be a whole number, 1 or more.'
    else for (let p = 1; p <= count; p += n) files.push(range(p, Math.min(p + n - 1, count)))
  } else {
    for (const part of custom.split(',').filter((p) => p.trim())) {
      const pages = parsePages(part, count)
      if (typeof pages === 'string') {
        problem = pages
        break
      }
      files.push(pages)
    }
  }
  if (!problem && files.length > MAX_FILES) problem = `That would make ${files.length} files. The most is ${MAX_FILES}.`
  const fileOf = new Map<number, number>()
  files.forEach((pages, i) => pages.forEach((p) => fileOf.has(p) || fileOf.set(p, i)))
  const busy = sent !== null
  const stem = doc.file.name.replace(/\.pdf$/i, '')

  // Click a page to pick it or drop it; shift-click does every page from the last one clicked.
  function toggle(page: number, shift: boolean) {
    const from = anchor.current
    anchor.current = page
    setPicked((prev) => {
      const pages = parsePages(prev, count)
      const now = new Set(typeof pages === 'string' ? [] : pages)
      const on = !now.has(page)
      for (const p of shift && from ? range(Math.min(from, page), Math.max(from, page)) : [page]) {
        if (on) now.add(p)
        else now.delete(p)
      }
      return compact([...now].sort((a, b) => a - b)).replaceAll(',', ', ')
    })
  }

  const run = contextSafe(async () => {
    setSent(0)
    try {
      const params = new URLSearchParams({ ranges: files.map(compact).join(';'), name: stem })
      const blob = await upload(`/api/pdf/split?${params}`, doc.file, { onProgress: setSent })
      const name = blob.type === 'application/zip' ? `${stem}-split.zip` : `${stem}-${files[0].length === 1 ? 'page' : 'pages'}-${compact(files[0])}.pdf`
      const url = URL.createObjectURL(blob)
      Object.assign(document.createElement('a'), { href: url, download: name }).click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  const actions = (
    <div className="grid grid-cols-2 gap-2">
      <Button variant="outline" asChild>
        <label className="cursor-pointer">
          <Plus />
          Other PDF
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
      <Button variant="outline" onClick={() => setDoc(null)}>
        <RotateCcw />
        Start over
      </Button>
    </div>
  )

  return (
    <div ref={root} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel
        label={`Pages · ${pad(count)}`}
        aside={
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={doc.file.name}>
            {doc.file.name}
          </span>
        }
        {...drop.props}
        className={cn('transition-shadow', drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}
      >
        {reading && <UploadProgress sent={reading.sent} working="Counting pages…" />}
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(4.75rem,1fr))] gap-x-3 gap-y-5">
          {doc.pages.map((size, i) => {
            const n = i + 1
            const file = fileOf.get(n)
            return (
              <li key={n}>
                <Page
                  n={n}
                  size={size}
                  // Extracting: picked pages fill with the category colour. Splitting: files alternate colour and ink.
                  fill={file === undefined ? 'none' : mode === 'extract' || file % 2 === 0 ? 'cat' : 'ink'}
                  note={mode === 'split' && file !== undefined && files[file][0] === n ? `File ${pad(file + 1)}` : undefined}
                  onClick={mode === 'extract' ? (shift) => toggle(n, shift) : undefined}
                />
              </li>
            )
          })}
        </ol>
      </Panel>

      <aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
        <Panel label="Split">
          <FieldGroup>
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={mode} onValueChange={(v) => v && setMode(v as typeof mode)}>
              <ToggleGroupItem value="extract" className="flex-1">Extract pages</ToggleGroupItem>
              <ToggleGroupItem value="split" className="flex-1">Split into files</ToggleGroupItem>
            </ToggleGroup>
            {mode === 'extract' ? (
              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="pages">Pages</FieldLabel>
                  <span className="flex gap-3 text-xs">
                    <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked(`1-${count}`)}>All</button>
                    <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked('')}>None</button>
                  </span>
                </div>
                <Input id="pages" value={picked} placeholder="e.g. 1-3, 8" aria-invalid={!!problem} onChange={(e) => setPicked(e.target.value)} />
                <FieldDescription>Click pages, or type them. Shift-click picks every page in between.</FieldDescription>
              </Field>
            ) : (
              <>
                <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={by} onValueChange={(v) => v && setBy(v as typeof by)}>
                  <ToggleGroupItem value="every" className="flex-1">Every N pages</ToggleGroupItem>
                  <ToggleGroupItem value="custom" className="flex-1">Custom ranges</ToggleGroupItem>
                </ToggleGroup>
                {by === 'every' ? (
                  <Field>
                    <FieldLabel htmlFor="every">Pages per file</FieldLabel>
                    <Input id="every" type="number" min={1} max={count} value={every} aria-invalid={!!problem} onChange={(e) => setEvery(e.target.value)} />
                    <FieldDescription>1 makes a file of each page.</FieldDescription>
                  </Field>
                ) : (
                  <Field>
                    <FieldLabel htmlFor="ranges">Ranges</FieldLabel>
                    <Input id="ranges" value={custom} placeholder={`e.g. 1-3, 4-${Math.max(4, count - 1)}, ${count}`} aria-invalid={!!problem} onChange={(e) => setCustom(e.target.value)} />
                    <FieldDescription>Each range becomes its own PDF. Leave the end off to go to the last page, like 9-.</FieldDescription>
                  </Field>
                )}
              </>
            )}
            {problem && (
              <p role="alert" className="text-sm text-destructive">
                {problem}
              </p>
            )}
          </FieldGroup>
        </Panel>

        <Panel label="Result">
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Pages" className="px-0">
              {fileOf.size} of {count}
            </Spec>
            <Spec label="You get" className="px-0">
              {problem || !files.length ? '—' : files.length === 1 ? '1 PDF' : `${files.length} PDFs in a ZIP`}
            </Spec>
          </dl>
          <div className="space-y-2">
            <Button data-anim="download" className="w-full" disabled={busy || !!problem || !files.length} onClick={run}>
              <Download />
              {busy ? 'Splitting…' : files.length > 1 ? 'Download ZIP' : 'Download PDF'}
            </Button>
            {busy && <UploadProgress sent={sent} working="Splitting…" />}
            {actions}
          </div>
        </Panel>
      </aside>
    </div>
  )
}

const fills = {
  none: 'bg-background text-muted-foreground border-foreground/35',
  cat: 'bg-(--cat) text-(--cat-fg) border-foreground',
  ink: 'bg-foreground text-background border-foreground',
}

/** A page drawn to its shape, numbered. A button when it can be picked. */
function Page({ n, size: [w, h], fill, note, onClick }: { n: number; size: [number, number]; fill: keyof typeof fills; note?: string; onClick?: (shift: boolean) => void }) {
  // Scaled to fit a 72 × 92 px cell, so landscape pages lie down.
  const s = Math.min(72 / (w || 1), 92 / (h || 1))
  const paper = (
    <span
      className={cn('flex items-center justify-center border-2 text-lg tabular-nums transition-[background-color,color,border-color,translate] duration-200', display, fills[fill], onClick && 'group-hover:-translate-y-1')}
      style={{ width: Math.max(18, w * s), height: Math.max(18, h * s) }}
    >
      {n}
    </span>
  )
  const label = <span className="h-4 font-mono text-[0.65rem] whitespace-nowrap uppercase">{note}</span>
  const cell = 'group flex h-[7.25rem] w-full flex-col items-center justify-end gap-1.5'
  return onClick ? (
    <button type="button" aria-pressed={fill !== 'none'} aria-label={`Page ${n}`} onClick={(e) => onClick(e.shiftKey)} className={cn(cell, 'cursor-pointer outline-none focus-visible:[&>span:first-child]:ring-3 focus-visible:[&>span:first-child]:ring-ring/50')}>
      {paper}
      {label}
    </button>
  ) : (
    <div className={cell} aria-label={note ? `Page ${n}, starts ${note.toLowerCase()}` : `Page ${n}`}>
      {paper}
      {label}
    </div>
  )
}
