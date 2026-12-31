import { Download, Plus, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { compact, Page, pageGrid, parsePages, PdfStart, useOpenPdf, usePicked } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { PDFS as ACCEPT } from '@/lib/formats'

type Format = 'jpeg' | 'png' | 'webp'

const FORMAT_HINT: Record<Format, string> = {
  jpeg: 'Smallest for pages with photos.',
  png: 'Sharpest for text and drawings, in bigger files.',
  webp: 'Small and sharp. Opens in browsers and most apps.',
}
const DPI_HINT: Record<string, string> = {
  '72': 'Screen size: quick previews.',
  '150': 'Sharp on screens. Good for sharing.',
  '300': 'Print quality, in big files.',
}

export default function PdfToImages() {
  const { picked, setPicked, toggle, reset } = usePicked()
  const { doc, setDoc, reading, error, open } = useOpenPdf('turned into images', (d) => reset(`1-${d.pages.length}`))
  const [format, setFormat] = useState<Format>('jpeg')
  const [dpi, setDpi] = useState('150')
  const [quality, setQuality] = useState(85)
  const [draft, setDraft] = useState<number>() // the slider while it's dragged
  const [sent, setSent] = useState<number | null>(null) // upload progress while converting
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useFitScreen(root, !!doc)

  if (!doc) return <PdfStart reading={reading} error={error} hint="Then pick the pages and the kind of image." onFiles={open} />

  const count = doc.pages.length
  const parsed = parsePages(picked, count)
  const problem = typeof parsed === 'string' ? parsed : ''
  const pages = typeof parsed === 'string' ? [] : parsed
  const chosen = new Set(pages)
  const ext = format === 'jpeg' ? 'jpg' : format
  const stem = doc.file.name.replace(/\.pdf$/i, '')
  const busy = sent !== null
  // The first page's size in pixels at this resolution (72 DPI is a pixel per point).
  const [w, h] = doc.pages[(pages[0] ?? 1) - 1]
  const px = (v: number) => Math.round((v * Number(dpi)) / 72)

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    try {
      const params = new URLSearchParams({ pages: compact(pages), format, dpi, quality: String(quality), name: stem })
      const blob = await upload(`/api/pdf/images?${params}`, doc.file, { onProgress: setSent })
      const name = pages.length === 1 ? `${stem}-page-${pages[0]}.${ext}` : `${stem}-images.zip`
      await hand(name, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  return (
    // Exactly a screen tall on wide screens: the pages on the left (scrolling on their own), everything to set on the right.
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
              {/* Pages that become images stay as they are; the rest fade. */}
              <Page n={i + 1} size={size} thumb={doc.thumbs[i]} fill={chosen.has(i + 1) ? 'none' : 'off'} pressed={chosen.has(i + 1)} onClick={(shift) => toggle(i + 1, shift, count)} />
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
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked(`1-${count}`)}>All</button>
                <button type="button" className="underline-offset-4 hover:underline" onClick={() => setPicked('')}>None</button>
              </span>
            </div>
            <Input id="pages" value={picked} placeholder="e.g. 1-3, 8" aria-invalid={!!problem} onChange={(e) => setPicked(e.target.value)} />
            {problem && (
              <p role="alert" className="text-xs text-destructive">
                {problem}
              </p>
            )}
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Image" />
          <FieldGroup className="gap-3">
            <Field className="gap-1.5">
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as Format)} aria-label="Image type">
                <ToggleGroupItem value="jpeg" className="flex-1">JPG</ToggleGroupItem>
                <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
                <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription className="text-xs">{FORMAT_HINT[format]}</FieldDescription>
            </Field>
            <Field className="gap-1.5">
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={dpi} onValueChange={(v) => v && setDpi(v)} aria-label="Resolution">
                {['72', '150', '300'].map((d) => (
                  <ToggleGroupItem key={d} value={d} className="flex-1">
                    {d} DPI
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <FieldDescription className="text-xs">{DPI_HINT[dpi]}</FieldDescription>
            </Field>
            {format !== 'png' && (
              <Field className="gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Quality</FieldLabel>
                  <span className="text-sm text-muted-foreground tabular-nums">{draft ?? quality}</span>
                </div>
                <Slider min={1} max={100} step={1} value={[draft ?? quality]} onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => (setDraft(undefined), setQuality(v))} aria-label="Quality" />
              </Field>
            )}
          </FieldGroup>
        </section>

        <section className="space-y-3">
          <Head label="Result">{pages.length > 0 && `${px(w)} × ${px(h)} px${pages.length > 1 ? ' first' : ''}`}</Head>
          <Figure on={pages.length > 0} value={pages.length ? pad(pages.length) : '—'} label={!pages.length ? 'Pick some pages' : pages.length === 1 ? `${ext} image` : `${ext} images in a ZIP`} />
          <UseIn disabled={busy || !pages.length} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={busy || !pages.length} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Drawing…' : pages.length > 1 ? 'Download ZIP' : `Download ${ext.toUpperCase()}`}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Drawing the pages…" />}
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
