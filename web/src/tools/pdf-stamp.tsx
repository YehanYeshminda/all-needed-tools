import { ChevronLeft, ChevronRight, Download, Plus, RotateCcw } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Head, useFitScreen, workbench } from '@/components/editorial'
import { PageStrip, parsePages, PdfStart, useOpenPdf, usePagePicture } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { PDFS as ACCEPT } from '@/lib/formats'

const PLACES = ['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const
type Place = (typeof PLACES)[number]
const LABELS = { '{n}': '1', 'Page {n}': 'Page 1', 'Page {n} of {total}': 'Page 1 of 9', '{n} / {total}': '1 / 9' }
const COLORS = { '#808080': 'Grey', '#d03030': 'Red', '#2b4eff': 'Blue', '#111111': 'Black' }
const SPANS = { '0.4': 'S', '0.6': 'M', '0.85': 'L' }
// Drawn the same as the server draws them, so the preview matches the PDF.
const NUMBER_SIZE = 10
const NUMBER_MARGIN = 28

/** How wide text is in Helvetica (Arial has the same widths), as a multiple of the font size. */
function textWidth(text: string) {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return text.length * 0.6
  ctx.font = '100px Helvetica, Arial, sans-serif'
  return ctx.measureText(text).width / 100
}

export default function PdfStamp() {
  const { doc, setDoc, reading, error, open } = useOpenPdf('stamped')
  const [numbers, setNumbers] = useState(true)
  const [place, setPlace] = useState<Place>('bottom-center')
  const [label, setLabel] = useState<keyof typeof LABELS>('Page {n} of {total}')
  const [start, setStart] = useState('1')
  const [skipFirst, setSkipFirst] = useState(false)
  const [watermark, setWatermark] = useState('')
  const [color, setColor] = useState<keyof typeof COLORS>('#808080')
  const [opacity, setOpacity] = useState(20)
  const [span, setSpan] = useState<keyof typeof SPANS>('0.6')
  const [diagonal, setDiagonal] = useState(true)
  const [shown, setShown] = useState(0) // the page in the preview, from 0
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useFitScreen(root, !!doc)
  const wmWidth = useMemo(() => textWidth(watermark.trim()), [watermark])

  const picture = usePagePicture(doc, Math.min(shown, (doc?.pages.length ?? 1) - 1))
  if (!doc) return <PdfStart reading={reading} error={error} hint="Then choose where the numbers go, and any watermark." onFiles={open} />

  const count = doc.pages.length
  const page = Math.min(shown, count - 1)
  const first = Math.min(Math.max(1, Math.floor(Number(start)) || 1), 999_999)
  const numbered = numbers ? (skipFirst ? (count > 1 ? parsePages('2-', count) : []) : parsePages('1-', count)) : []
  const pages = typeof numbered === 'string' ? [] : numbered
  const last = first + pages.length - 1
  const text = watermark.trim()
  const nothing = !pages.length && !text
  // The PDF's built-in Helvetica has Latin letters and common symbols only: say so before the upload, not after.
  const odd = [...text].find((c) => !/[\x20-\x7e\xa0-\xff€…‘’“”•–—]/.test(c))
  const stem = doc.file.name.replace(/\.pdf$/i, '')

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    try {
      const params = new URLSearchParams({ place, label, start: String(first), watermark: text, opacity: String(opacity / 100), span, diagonal: String(diagonal), color })
      if (numbers) params.set('numbers', skipFirst ? '2-' : '')
      const blob = await upload(`/api/pdf/stamp?${params}`, doc.file, { onProgress: setSent })
      await hand(`${stem}-${numbers ? 'numbered' : 'watermarked'}.pdf`, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  // The page in the preview, in points as it shows, with the number and watermark drawn over it.
  const [w, h] = doc.pages[page]
  const n = pages.indexOf(page + 1)
  const pageLabel = n < 0 ? '' : label.replace('{n}', String(first + n)).replace('{total}', String(last))
  const numberWidth = pageLabel ? textWidth(pageLabel) * NUMBER_SIZE : 0
  const nx = place.endsWith('left') ? NUMBER_MARGIN : place.endsWith('right') ? w - NUMBER_MARGIN - numberWidth : (w - numberWidth) / 2
  const ny = place.startsWith('top') ? NUMBER_MARGIN + NUMBER_SIZE * 0.72 : h - NUMBER_MARGIN
  const angle = diagonal ? (Math.atan2(h, w) * 180) / Math.PI : 0
  const wmSize = text ? Math.min(((diagonal ? Math.hypot(w, h) : w) * Number(span)) / (wmWidth || 1), h * 0.6) : 0

  return (
    // Exactly a screen tall on wide screens: one page as it will look on the left, the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Page ${page + 1} of ${count}`}>
          <span className="min-w-0 truncate" title={doc.file.name}>
            {doc.file.name}
          </span>
          <span className="flex">
            <Button variant="ghost" size="icon-xs" aria-label="Previous page" disabled={page === 0} onClick={() => setShown(page - 1)}>
              <ChevronLeft />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Next page" disabled={page === count - 1} onClick={() => setShown(page + 1)}>
              <ChevronRight />
            </Button>
          </span>
        </Head>
        <div className="flex min-h-80 flex-1 gap-5 lg:min-h-0">
          <PageStrip doc={doc} page={page} onPick={setShown} />
          <div className="flex min-w-0 flex-1 items-center justify-center">
            <svg viewBox={`0 0 ${w} ${h}`} className="max-h-full max-w-full bg-white shadow-md" style={{ aspectRatio: `${w} / ${h}`, height: '100%' }} role="img" aria-label={`Preview of page ${page + 1}`}>
              {picture && <image href={picture} width={w} height={h} preserveAspectRatio="none" />}
              {text && (
                <text x={w / 2} y={h / 2} textAnchor="middle" dominantBaseline="central" fontFamily="Helvetica, Arial, sans-serif" fontSize={wmSize} fill={color} opacity={opacity / 100} transform={`rotate(${-angle} ${w / 2} ${h / 2})`}>
                  {text}
                </text>
              )}
              {pageLabel && (
                <text x={nx} y={ny} fontFamily="Helvetica, Arial, sans-serif" fontSize={NUMBER_SIZE} fill="#000">
                  {pageLabel}
                </text>
              )}
            </svg>
          </div>
        </div>
        {reading && <UploadProgress sent={reading.sent} working="Drawing the pages…" />}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Page numbers">
            <Toggle variant="outline" size="sm" pressed={numbers} onPressedChange={setNumbers} className="h-6 px-2 text-xs">
              {numbers ? 'On' : 'Off'}
            </Toggle>
          </Head>
          {numbers && (
            <div className="grid grid-cols-[auto_1fr] gap-3">
              {/* Where on the page: a little page with six spots. */}
              <div role="radiogroup" aria-label="Position" className="grid aspect-[1/1.3] w-16 grid-cols-3 grid-rows-[auto_1fr_auto] gap-1 rounded-lg border p-1">
                {PLACES.map((p, i) => (
                  <button
                    key={p}
                    type="button"
                    role="radio"
                    aria-checked={place === p}
                    aria-label={p.replace('-', ' ')}
                    onClick={() => setPlace(p)}
                    className={cn('h-3 rounded-[2px] border border-input/70 transition-colors hover:bg-muted', place === p && 'border-primary bg-primary dark:border-ring dark:bg-ring', i >= 3 && 'row-start-3')}
                  />
                ))}
              </div>
              <div className="space-y-2">
                <select aria-label="How the number reads" value={label} onChange={(e) => setLabel(e.target.value as keyof typeof LABELS)} className="h-8 w-full border border-input bg-background px-2 text-sm">
                  {Object.entries(LABELS).map(([value, example]) => (
                    <option key={value} value={value}>
                      {example}
                    </option>
                  ))}
                </select>
                <div className="flex items-center gap-2">
                  <FieldLabel htmlFor="start" className="text-xs whitespace-nowrap text-muted-foreground">
                    Start at
                  </FieldLabel>
                  <Input id="start" type="number" min={1} value={start} onChange={(e) => setStart(e.target.value)} className="h-8" />
                </div>
              </div>
              <Toggle variant="outline" size="sm" pressed={skipFirst} onPressedChange={setSkipFirst} className="col-span-2">
                Skip the first page (a cover)
              </Toggle>
            </div>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Watermark" />
          <Input aria-label="Watermark text" placeholder="e.g. DRAFT or CONFIDENTIAL" value={watermark} maxLength={60} aria-invalid={!!odd} onChange={(e) => setWatermark(e.target.value)} />
          {odd && <p role="alert" className="text-xs text-destructive">“{odd}” can’t be used: Latin letters, numbers and common symbols only.</p>}
          {text && (
            <div className="space-y-3">
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Colour">
                {Object.entries(COLORS).map(([value, name]) => (
                  <button key={value} type="button" role="radio" aria-checked={color === value} aria-label={name} title={name} onClick={() => setColor(value as keyof typeof COLORS)} className={cn('size-6 rounded-full border border-input', color === value && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')} style={{ background: value }} />
                ))}
                <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="ml-auto" value={span} onValueChange={(v) => v && setSpan(v as keyof typeof SPANS)} aria-label="Size">
                  {Object.entries(SPANS).map(([value, name]) => (
                    <ToggleGroupItem key={value} value={value} className="w-8">
                      {name}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
              </div>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={diagonal ? 'diagonal' : 'flat'} onValueChange={(v) => v && setDiagonal(v === 'diagonal')} aria-label="Direction">
                <ToggleGroupItem value="diagonal" className="flex-1">Corner to corner</ToggleGroupItem>
                <ToggleGroupItem value="flat" className="flex-1">Across</ToggleGroupItem>
              </ToggleGroup>
              <Field className="gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Opacity</FieldLabel>
                  <span className="text-sm text-muted-foreground tabular-nums">{opacity}%</span>
                </div>
                <Slider min={5} max={80} step={5} value={[opacity]} onValueChange={([v]) => setOpacity(v)} aria-label="Opacity" />
              </Field>
            </div>
          )}
          <FieldDescription className="text-xs">Latin letters, numbers and common symbols. It goes on every page, over the content.</FieldDescription>
        </section>

        <section className="space-y-3">
          <UseIn disabled={nothing || !!odd || sent !== null} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={nothing || !!odd || sent !== null} onClick={() => run(saveAs)}>
              <Download />
              {sent !== null ? 'Stamping…' : 'Download PDF'}
            </Button>
          </UseIn>
          {sent !== null && <UploadProgress sent={sent} working="Stamping the pages…" />}
          {nothing && <p className="text-xs text-muted-foreground">Turn on page numbers or type a watermark.</p>}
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
          <Button variant="outline" onClick={() => (setDoc(null), setShown(0))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
