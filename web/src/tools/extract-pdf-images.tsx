import { Download, Plus, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { compact, Page, pageGrid, parsePages, PdfStart, useOpenPdf, usePicked } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { upload } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { PDFS as ACCEPT } from '@/lib/formats'

export default function ExtractPdfImages() {
  const { picked, setPicked, toggle, reset } = usePicked()
  const [sent, setSent] = useState<number | null>(null) // upload progress while extracting
  const [found, setFound] = useState<number | null>(null) // pictures in the last download
  const { doc, setDoc, reading, error, open } = useOpenPdf('searched for pictures', (d) => {
    reset(`1-${d.pages.length}`)
    setFound(null)
  })
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useFitScreen(root, !!doc)

  if (!doc) return <PdfStart reading={reading} error={error} hint="Every photo, logo and scan in it comes out as its own file, as sharp as it was put in." onFiles={open} />

  const count = doc.pages.length
  const parsed = parsePages(picked, count)
  const problem = typeof parsed === 'string' ? parsed : ''
  const pages = typeof parsed === 'string' ? [] : parsed
  const chosen = new Set(pages)
  const stem = doc.file.name.replace(/\.pdf$/i, '')
  const busy = sent !== null

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    try {
      const blob = await upload(`/api/pdf/extract-images?${new URLSearchParams({ pages: compact(pages), name: stem })}`, doc.file, { onProgress: setSent })
      const name = blob instanceof File ? blob.name : `${stem}-images.zip`
      // A ZIP says how many files it holds in its last 22 bytes (the zip has no comment after them).
      setFound(name.endsWith('.zip') ? new DataView(await blob.slice(-22).arrayBuffer()).getUint16(10, true) : 1)
      await hand(name, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  return (
    // Exactly a screen tall on wide screens: the pages on the left (scrolling on their own), the pick and the download on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Pages · ${pad(count)}`}>
          <span className="min-w-0 truncate" title={doc.file.name}>
            {doc.file.name}
          </span>
        </Head>
        {reading && <UploadProgress sent={reading.sent} working="Drawing the pages…" />}
        <ol className={pageGrid}>
          {doc.pages.map((size, i) => (
            <li key={i}>
              <Page n={i + 1} size={size} thumb={doc.thumbs[i]} fill={chosen.has(i + 1) ? 'none' : 'off'} pressed={chosen.has(i + 1)} onClick={(shift) => (toggle(i + 1, shift, count), setFound(null))} />
            </li>
          ))}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Pages" />
          <Field className="gap-1.5">
            <div className="flex items-center justify-between">
              <FieldLabel htmlFor="pages" className="sr-only">
                Pages
              </FieldLabel>
              <span className="text-xs text-muted-foreground">Click pages or type them.</span>
              <span className="flex gap-3 text-xs">
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => (setPicked(`1-${count}`), setFound(null))}>All</button>
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => (setPicked(''), setFound(null))}>None</button>
              </span>
            </div>
            <Input id="pages" value={picked} placeholder="e.g. 1-3, 8" aria-invalid={!!problem} onChange={(e) => (setPicked(e.target.value), setFound(null))} />
            {problem && (
              <p role="alert" className="text-xs text-destructive">
                {problem}
              </p>
            )}
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Pictures">{found !== null && 'Done'}</Head>
          <Figure on={found !== null} value={found !== null ? pad(found) : '—'} label={found === null ? 'Found once you extract' : found === 1 ? 'Picture found' : 'Pictures found, in a ZIP'} />
          <p className="text-xs text-muted-foreground">JPEGs come out exactly as they were stored; other pictures as PNG. A picture used on several pages comes out once.</p>
          <UseIn disabled={busy || !pages.length} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={busy || !pages.length} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Extracting…' : `Extract from ${pages.length === count ? 'every page' : pages.length === 1 ? 'page ' + pages[0] : pages.length + ' pages'}`}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Taking the pictures out…" />}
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
