import { Download, Plus, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { compact, Page, pageGrid, parsePages, PdfStart, range, useOpenPdf, usePicked } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { PDFS as ACCEPT } from '@/lib/formats'

const MAX_FILES = 500 // the server's limit for one split

export default function PdfSplitter() {
  const [mode, setMode] = useState<'extract' | 'split'>('extract')
  const { picked, setPicked, toggle, reset } = usePicked() // the pages to extract
  const [by, setBy] = useState<'every' | 'custom'>('every')
  const [every, setEvery] = useState('1')
  const [custom, setCustom] = useState('')
  const { doc, setDoc, reading, error, open } = useOpenPdf('split', () => {
    reset()
    setCustom('')
  })
  const [sent, setSent] = useState<number | null>(null) // upload progress while splitting
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  useFitScreen(root, !!doc)

  if (!doc) return <PdfStart reading={reading} error={error} hint="Then pick the pages to pull out, or how to split it into files." onFiles={open} />

  const count = doc.pages.length
  // The files this will make, as lists of pages, or what's wrong with the input.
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

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    try {
      const params = new URLSearchParams({ ranges: files.map(compact).join(';'), name: stem })
      const blob = await upload(`/api/pdf/split?${params}`, doc.file, { onProgress: setSent })
      const name = blob.type === 'application/zip' ? `${stem}-split.zip` : `${stem}-${files[0].length === 1 ? 'page' : 'pages'}-${compact(files[0])}.pdf`
      await hand(name, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  // The result as a poster figure: pages going into one PDF, or how many files the split makes.
  const figure = problem || !files.length ? 0 : mode === 'extract' ? fileOf.size : files.length
  const figureLabel = mode === 'extract' ? `${figure === 1 ? 'page' : 'pages'} into one PDF` : figure === 1 ? 'PDF' : 'PDFs in a ZIP'

  return (
    // Exactly a screen tall on wide screens: the pages on the left (scrolling on their own), everything to set on the right.
    <div
      ref={root}
      {...drop.props}
      className={cn(
        workbench,
        drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background',
      )}
    >
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Pages · ${pad(count)}`}>
          <span className="min-w-0 truncate" title={doc.file.name}>
            {doc.file.name}
          </span>
        </Head>
        {reading && <UploadProgress sent={reading.sent} working="Drawing the pages…" />}
        <ol className={pageGrid}>
          {doc.pages.map((size, i) => {
            const n = i + 1
            const file = fileOf.get(n)
            return (
              <li key={n}>
                <Page
                  n={n}
                  size={size}
                  thumb={doc.thumbs[i]}
                  // Extracting: picked pages fill with the category colour. Splitting: files alternate colour and ink.
                  fill={file === undefined ? 'none' : mode === 'extract' || file % 2 === 0 ? 'cat' : 'ink'}
                  note={mode === 'split' && file !== undefined && files[file][0] === n ? `File ${pad(file + 1)}` : undefined}
                  onClick={mode === 'extract' ? (shift) => toggle(n, shift, count) : undefined}
                />
              </li>
            )
          })}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Split" />
          <FieldGroup className="gap-3.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={mode} onValueChange={(v) => v && setMode(v as typeof mode)}>
              <ToggleGroupItem value="extract" className="flex-1">Extract pages</ToggleGroupItem>
              <ToggleGroupItem value="split" className="flex-1">Split into files</ToggleGroupItem>
            </ToggleGroup>
            {mode === 'extract' ? (
              <Field className="gap-1.5">
                <div className="flex items-center justify-between">
                  <FieldLabel htmlFor="pages">Pages</FieldLabel>
                  <span className="flex gap-3 text-xs">
                    <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked(`1-${count}`)}>All</button>
                    <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked('')}>None</button>
                  </span>
                </div>
                <Input id="pages" value={picked} placeholder="e.g. 1-3, 8" aria-invalid={!!problem} onChange={(e) => setPicked(e.target.value)} />
                <FieldDescription className="text-xs">Click pages or type them. Shift-click picks a run.</FieldDescription>
              </Field>
            ) : (
              <>
                <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={by} onValueChange={(v) => v && setBy(v as typeof by)}>
                  <ToggleGroupItem value="every" className="flex-1">Every N pages</ToggleGroupItem>
                  <ToggleGroupItem value="custom" className="flex-1">Custom ranges</ToggleGroupItem>
                </ToggleGroup>
                {by === 'every' ? (
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="every">Pages per file</FieldLabel>
                    <Input id="every" type="number" min={1} max={count} value={every} aria-invalid={!!problem} onChange={(e) => setEvery(e.target.value)} />
                    <FieldDescription className="text-xs">1 makes a file of each page.</FieldDescription>
                  </Field>
                ) : (
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor="ranges">Ranges</FieldLabel>
                    <Input id="ranges" value={custom} placeholder={`e.g. 1-3, 4-${Math.max(4, count - 1)}, ${count}`} aria-invalid={!!problem} onChange={(e) => setCustom(e.target.value)} />
                    <FieldDescription className="text-xs">Each range is its own PDF. 9- runs to the end.</FieldDescription>
                  </Field>
                )}
              </>
            )}
            {problem && (
              <p role="alert" className="text-xs text-destructive">
                {problem}
              </p>
            )}
          </FieldGroup>
        </section>

        <section className="space-y-3">
          <Head label="Result">
            {fileOf.size} of {count} pages
          </Head>
          <Figure on={!!figure} value={figure ? pad(figure) : '—'} label={figure ? figureLabel : mode === 'extract' ? 'Pick some pages' : 'Set how to split'} />
          <UseIn disabled={busy || !figure} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={busy || !figure} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Splitting…' : files.length > 1 ? 'Download ZIP' : 'Download PDF'}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Splitting…" />}
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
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
      </aside>
    </div>
  )
}
