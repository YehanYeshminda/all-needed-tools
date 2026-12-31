import { ArrowLeft, ArrowRight, Download, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, Figure, fitHeight, fitPreview, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { FadeImg } from '@/components/fade-img'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Item = { id: string; file: File; url: string }
type Layout = 'row' | 'column' | 'grid'
type Result = { url: string; blob: Blob; w: number; h: number }

const LAYOUT_HINT: Record<Layout, string> = {
  row: 'Side by side, all as tall as the shortest.',
  column: 'One above the other, all as wide as the narrowest.',
  grid: 'In rows, each as wide as the narrowest.',
}
const checkers = 'bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px]'

export default function CombineImages() {
  const limits = useLimits()
  const [items, setItems] = useState<Item[]>([])
  const [layout, setLayout] = useState<Layout>('row')
  const [columns, setColumns] = useState(2)
  const [gap, setGap] = useState(0)
  const [gapDraft, setGapDraft] = useState<number>() // the slider while it's dragged
  const [background, setBackground] = useState('#ffffff') // empty: see-through
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, items.length > 0)
  useGSAP(() => void (result && stamp('[data-anim="download"]')), { dependencies: [result?.url], scope: root })

  // Every picture's preview goes when the page does, the combined one when it's replaced.
  const urls = useRef(new Set<string>())
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])

  const max = limits?.watermark_max_photos ?? Infinity // the server checks again either way
  function add(files: File[]) {
    const pictures = files.filter((f) => accepts(ACCEPT, f))
    if (pictures.length < files.length) toast.error('Only JPG, PNG, WebP and GIF pictures can be combined. Other files were skipped.')
    const room = max - items.length
    if (pictures.length > room) toast.error(`You can combine up to ${max} pictures.`)
    const added = pictures.slice(0, room).map((file) => {
      const url = URL.createObjectURL(file)
      urls.current.add(url)
      return { id: crypto.randomUUID(), file, url }
    })
    if (added.length) setItems((prev) => [...prev, ...added])
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    setItems(next)
  }

  const total = useMemo(() => items.reduce((sum, { file }) => sum + file.size, 0), [items])
  const tooBig = !!limits && total > limits.pdf_total_bytes

  // Combined again a moment after anything changes.
  useEffect(() => {
    if (items.length < 2 || tooBig) return (setResult(null), setError(''))
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      const form = new FormData()
      for (const { file } of items) form.append('files', file, file.name)
      // See-through needs PNG; otherwise the first picture's format.
      const params = new URLSearchParams({ layout, columns: String(columns), gap: String(gap), background, ...(background ? {} : { format: 'png' }) })
      setSent(0)
      try {
        const blob = await upload(`/api/image/combine?${params}`, form, { signal: ctrl.signal, onProgress: setSent })
        const url = URL.createObjectURL(blob)
        const img = new Image()
        img.src = url
        await img.decode()
        if (ctrl.signal.aborted) return URL.revokeObjectURL(url) // the pictures changed meanwhile
        setResult({ url, blob, w: img.naturalWidth, h: img.naturalHeight })
        setError('')
      } catch (e) {
        if (!isAbort(e)) setError((e as Error).message)
      } finally {
        if (!ctrl.signal.aborted) setSent(null)
      }
    }, 300)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [items, layout, columns, gap, background, tooBig])

  if (items.length === 0) return <Dropzone accept={ACCEPT} multiple title="Drop pictures here" hint="Two or more: they’re put side by side, one above the other, or in a grid, as one picture." onFiles={add} />

  const addInput = (
    <input
      type="file"
      accept={ACCEPT}
      multiple
      className="sr-only"
      onChange={(e) => {
        add([...(e.target.files ?? [])])
        e.target.value = ''
      }}
    />
  )
  const ext = result?.blob.type.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png'
  const busy = sent !== null

  return (
    // Exactly a screen tall on wide screens: the combined picture and the pictures in order on the left, how they're laid out on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label="Combined">{result && `${result.w} × ${result.h} px · ${formatBytes(result.blob.size)}`}</Head>
        <div className={cn('relative flex items-center justify-center border-2 border-foreground p-3 [container-type:size]', fitPreview)} style={fitHeight(result ? result.w / result.h : 0, '1.75rem')}>
          {result ? (
            <FadeImg src={result.url} alt="The pictures combined" className={cn('block max-h-full max-w-full object-contain transition-opacity', checkers, busy && 'opacity-70')} />
          ) : items.length < 2 ? (
            <p className={cn(display, 'text-center text-[min(2.5rem,9cqw)] leading-none text-muted-foreground')}>Add one more picture</p>
          ) : null}
          {busy && <UploadProgress sent={sent} working="Combining…" className="absolute inset-x-4 bottom-4 bg-background p-3" />}
          {error && !busy && (
            <p role="alert" className="absolute inset-x-4 bottom-4 bg-background p-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>

        <Head label={`Pictures · ${pad(items.length)}`}>Drag to reorder</Head>
        <ol className="scrollbar-ink flex shrink-0 gap-3 overflow-x-auto pb-2">
          {items.map(({ id, file, url }, i) => (
            <li
              key={id}
              data-file
              draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (dragIndex !== null) move(dragIndex, i)
                setDragIndex(null)
              }}
              onDragEnd={() => setDragIndex(null)}
              className={cn('w-28 shrink-0 space-y-1', dragIndex === i && 'opacity-40')}
            >
              <div title={file.name} className="relative flex h-20 cursor-grab items-center justify-center overflow-hidden border-2 border-foreground bg-muted active:cursor-grabbing">
                <img src={url} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                <span className={cn(display, 'absolute top-0 left-0 bg-foreground px-1 text-base leading-tight text-background tabular-nums')}>{pad(i + 1)}</span>
              </div>
              {/* The tile is too narrow for a name worth reading: it's the tooltip and in each button's label. */}
              <div className="flex justify-center">
                <span className="flex">
                  <Button variant="ghost" size="icon-xs" aria-label={`Move ${file.name} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                    <ArrowLeft />
                  </Button>
                  <Button variant="ghost" size="icon-xs" aria-label={`Move ${file.name} later`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                    <ArrowRight />
                  </Button>
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${file.name}`} onClick={() => setItems((prev) => prev.filter((it) => it.id !== id))}>
                    <X />
                  </Button>
                </span>
              </div>
            </li>
          ))}
          {items.length < max && (
            <li className="w-28 shrink-0">
              <label className="relative flex h-20 cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed border-foreground/50 text-xs font-semibold transition-colors hover:border-foreground hover:bg-muted focus-within:border-foreground focus-within:bg-muted">
                <Plus className="size-5" />
                Add pictures
                {addInput}
              </label>
            </li>
          )}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Layout" />
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={layout} onValueChange={(v) => v && setLayout(v as Layout)} aria-label="Layout">
              <ToggleGroupItem value="row" className="flex-1">Side by side</ToggleGroupItem>
              <ToggleGroupItem value="column" className="flex-1">Stacked</ToggleGroupItem>
              <ToggleGroupItem value="grid" className="flex-1">Grid</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription className="text-xs">{LAYOUT_HINT[layout]} Nothing is enlarged.</FieldDescription>
          </Field>
          {layout === 'grid' && (
            <Field className="gap-1.5">
              <FieldLabel>Across</FieldLabel>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={String(columns)} onValueChange={(v) => v && setColumns(Number(v))} aria-label="Pictures across">
                {[2, 3, 4, 5].map((n) => (
                  <ToggleGroupItem key={n} value={String(n)} className="flex-1">
                    {n}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            </Field>
          )}
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Space between</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{gapDraft ?? gap} px</span>
            </div>
            <Slider min={0} max={100} step={2} value={[gapDraft ?? gap]} onValueChange={([v]) => setGapDraft(v)} onValueCommit={([v]) => (setGapDraft(undefined), setGap(v))} aria-label="Space between" />
          </Field>
          <Field className="gap-1.5">
            <FieldLabel htmlFor="background">Background</FieldLabel>
            <div className="flex gap-1.5">
              <input id="background" type="color" className="h-7 w-12 cursor-pointer border-2 border-foreground bg-transparent disabled:opacity-40" value={background || '#ffffff'} disabled={!background} onChange={(e) => setBackground(e.target.value)} />
              <Toggle variant="outline" size="sm" className="flex-1" pressed={!background} onPressedChange={(on) => setBackground(on ? '' : '#ffffff')}>
                See-through (PNG)
              </Toggle>
            </div>
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Picture">{result && ext.toUpperCase()}</Head>
          <Figure on={!!result} value={pad(items.length)} label="Pictures in one" />
          {tooBig && <p className="text-xs text-destructive">The pictures are over {formatBytes(limits?.pdf_total_bytes ?? 0)} together. Remove some to continue.</p>}
          <UseIn disabled={!result || busy} onClick={() => result && passOn(`combined.${ext}`, result.url)}>
            <Button data-anim="download" className="w-full" disabled={!result || busy} asChild={!!result && !busy}>
              {result && !busy ? (
                <a href={result.url} download={`combined.${ext}`}>
                  <Download />
                  Download {ext.toUpperCase()}
                </a>
              ) : (
                <>
                  <Download />
                  Download
                </>
              )}
            </Button>
          </UseIn>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add pictures
              {addInput}
            </label>
          </Button>
          <Button variant="outline" onClick={() => setItems([])}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
