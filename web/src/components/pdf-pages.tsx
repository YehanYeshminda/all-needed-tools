import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, Panel } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { upload, useLimits } from '@/lib/api'
import { cn, formatBytes } from '@/lib/utils'
import { PDFS as ACCEPT, isPdf } from '@/lib/formats'

// What the one-PDF tools (split, to images, organize) share: opening the PDF, picking pages, and the page tiles.

/** A PDF, each page's [width, height] as shown and a small picture of it (null if it couldn't be drawn), from /api/pdf/info. */
export type Doc = { file: File; pages: [number, number][]; thumbs: (string | null)[] }

export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

/** Pages from a list like "1-3, 5, 9-" (to the end), sorted and without repeats, or what's wrong with it. The server checks again. */
export function parsePages(spec: string, count: number): number[] | string {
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
export function compact(pages: number[]) {
  const runs: [number, number][] = []
  for (const p of pages) {
    const last = runs.at(-1)
    if (last && last[1] + 1 === p) last[1] = p
    else runs.push([p, p])
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',')
}

/** Opens one PDF: sends it to /api/pdf/info for its page sizes and pictures. `what` ends "Only PDF files can be …". */
export function useOpenPdf(what: string, onOpen?: (doc: Doc) => void) {
  const limits = useLimits()
  const [doc, setDoc] = useState<Doc | null>(null)
  const [reading, setReading] = useState<{ file: File; sent: number } | null>(null)
  const [error, setError] = useState('')
  const reads = useRef(0) // only the latest PDF counts, if two are opened quickly

  async function open(files: File[]) {
    const file = files.find(isPdf)
    if (!file) return toast.error(`Only PDF files can be ${what}.`)
    if (limits && file.size > limits.pdf_total_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.pdf_total_bytes)}.`)
    if (files.length > 1) toast('This works on one PDF at a time, so the first one is open.')
    setReading({ file, sent: 0 })
    setError('')
    const n = ++reads.current
    try {
      const blob = await upload('/api/pdf/info', file, { onProgress: (sent) => n === reads.current && setReading({ file, sent }) })
      const next = { file, ...(JSON.parse(await blob.text()) as Omit<Doc, 'file'>) }
      if (n !== reads.current) return
      if (!next.pages.length) throw new Error(`${file.name} has no pages.`)
      setDoc(next)
      onOpen?.(next)
    } catch (e) {
      if (n !== reads.current) return
      // With a PDF already open, it stays open.
      if (doc) toast.error((e as Error).message)
      else setError((e as Error).message)
    } finally {
      if (n === reads.current) setReading(null)
    }
  }
  return { doc, setDoc, reading, error, open }
}

/** Before a PDF is open: the drop zone, then the upload while its pages are read. */
export function PdfStart({ reading, error, hint, onFiles }: { reading: { file: File; sent: number } | null; error: string; hint: string; onFiles: (files: File[]) => void }) {
  return reading ? (
    <Panel label="Reading pages" aside={<span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{reading.file.name}</span>}>
      <UploadProgress sent={reading.sent} working="Drawing the pages…" />
    </Panel>
  ) : (
    <div className="space-y-4">
      <Dropzone accept={ACCEPT} title="Drop a PDF here" hint={hint} onFiles={onFiles} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

/** Pages picked by clicking (shift-click for a run from the last one) or typing, kept as the text, e.g. "1-3, 8". */
export function usePicked() {
  const [picked, setPicked] = useState('')
  const anchor = useRef(0) // the page clicked last
  function toggle(page: number, shift: boolean, count: number) {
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
  function reset(to = '') {
    setPicked(to)
    anchor.current = 0
  }
  return { picked, setPicked, toggle, reset }
}

/** A grid of page tiles that scrolls on its own. */
export const pageGrid = 'grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(6.75rem,1fr))] content-start gap-x-3 gap-y-5 overflow-y-auto pt-1 pr-1'

const fills = {
  none: 'bg-background text-muted-foreground border-foreground/35',
  cat: 'bg-(--cat) text-(--cat-fg) border-foreground',
  ink: 'bg-foreground text-background border-foreground',
  off: 'border-dashed bg-background text-muted-foreground/50 border-foreground/35',
}
// With a picture of the page: picked pages are printed over in the category colour, ink ones get a heavier frame,
// and pages left out fade.
const framed = {
  none: 'border-foreground/35',
  cat: 'border-foreground',
  ink: 'border-foreground ring-2 ring-foreground',
  off: 'border-dashed border-foreground/35 [&>img]:opacity-30',
}

type PageProps = {
  n: number
  size: [number, number]
  thumb?: string | null
  fill: keyof typeof fills
  /** A quarter turn or more, clockwise, on top of how the page already shows. */
  turn?: number
  note?: string
  /** Whether a clickable page counts as picked: by default, any fill but none. */
  pressed?: boolean
  onClick?: (shift: boolean) => void
}

/** A page drawn to its shape, showing its picture (or just its number). A button when it can be picked. */
export function Page({ n, size, thumb, fill, turn = 0, note, pressed = fill !== 'none', onClick }: PageProps) {
  const sideways = turn % 180 !== 0
  const [w, h] = sideways ? [size[1], size[0]] : size
  // Scaled to fit a 100 × 130 px cell, so landscape pages lie down.
  const s = Math.min(100 / (w || 1), 130 / (h || 1))
  const [pw, ph] = [Math.max(18, w * s), Math.max(18, h * s)]
  const paper = (
    <span
      className={cn(
        'relative isolate flex items-center justify-center overflow-hidden border-2 text-lg tabular-nums transition-[background-color,color,border-color,box-shadow,translate,width,height] duration-200',
        display,
        thumb ? framed[fill] : fills[fill],
        onClick && 'group-hover:-translate-y-1',
      )}
      style={{ width: pw, height: ph }}
    >
      {thumb ? (
        <>
          {/* Turned in place: the picture keeps the page's own shape and rotates into the tile's. */}
          <img
            src={thumb}
            alt=""
            draggable={false}
            className="absolute top-1/2 left-1/2 max-w-none bg-white transition-[transform,opacity] duration-200"
            style={{ width: sideways ? ph : pw, height: sideways ? pw : ph, transform: `translate(-50%, -50%) rotate(${turn}deg)` }}
          />
          <span className={cn('absolute inset-0 bg-(--cat) mix-blend-multiply transition-opacity duration-200', fill === 'cat' ? 'opacity-100' : 'opacity-0')} />
          <span className="absolute bottom-0 left-0 min-w-6 bg-foreground px-1 text-center text-sm leading-5 text-background">{n}</span>
        </>
      ) : (
        n
      )}
    </span>
  )
  const label = <span className="h-4 font-mono text-[0.65rem] whitespace-nowrap uppercase">{note}</span>
  const cell = 'group flex h-[9.5rem] w-full flex-col items-center justify-end gap-1.5'
  return onClick ? (
    <button type="button" aria-pressed={pressed} aria-label={`Page ${n}`} onClick={(e) => onClick(e.shiftKey)} className={cn(cell, 'cursor-pointer outline-none focus-visible:[&>span:first-child]:ring-3 focus-visible:[&>span:first-child]:ring-ring/50')}>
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
