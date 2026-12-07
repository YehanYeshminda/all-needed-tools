import { zipSync } from 'fflate'
import { Download, FileArchive, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { display, eyebrow, pad } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { gsap, reducedMotion, stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { getSettings, type Settings } from '@/lib/settings'
import { cn, formatBytes } from '@/lib/utils'

export const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif'
export const WIDTHS = ['3840', '2560', '1920', '1280', '800']
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const PARALLEL = 3 // the server runs 4 compressions at once

type Opts = Settings['image']
/** `own` is set when this image has its own output settings instead of the shared ones. */
type Item = { id: string; file: File; url: string; own?: Opts }
type Result = { url: string; size: number; ext: string; blob: Blob }
/** One compression of an item. `sig` is the settings it was made with, so changing a setting redoes it. */
type Job = { sig: string; status: 'working' | 'done' | 'error'; sent: number; result?: Result; error?: string }

const outName = (file: File, ext: string) => `${file.name.replace(/\.[^.]+$/, '')}-compressed.${ext}`
const sigOf = (o: Opts) => `${o.format}|${o.quality}|${o.maxWidth}`
// PNG output (or keeping PNG/GIF as they are) is lossless, so quality doesn't apply.
const isPng = (o: Opts, items: Item[]) => o.format === 'png' || (o.format === 'same' && items.every((i) => /png|gif/.test(i.file.type)))

export default function ImageCompressor() {
  const limits = useLimits()
  const [items, setItems] = useState<Item[]>([])
  const [jobs, setJobs] = useState<Record<string, Job>>({})
  const [opts, setOpts] = useState<Opts>(() => getSettings().image)
  const [selected, setSelected] = useState<string>() // the image on stage
  const [scope, setScope] = useState<'all' | 'one'>('all') // whether the settings change every image or only the one on stage
  const optsOf = (i: Item) => i.own ?? opts

  function add(files: File[]) {
    const images = files.filter((f) => accepts(ACCEPT, f))
    if (images.length < files.length) toast.error('Only JPEG, PNG, WebP and GIF images can be compressed. Other files were skipped.')
    const max = limits?.image_bytes ?? Infinity // the server checks again either way
    const fits = images.filter((f) => f.size <= max)
    const tooBig = images.length - fits.length
    if (tooBig === 1 && images.length === 1) toast.error(`That file is ${formatBytes(images[0].size)}. The limit is ${formatBytes(max)}.`)
    else if (tooBig) toast.error(`${tooBig} images are over the ${formatBytes(max)} limit and were skipped.`)
    setItems((prev) => [...prev, ...fits.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))])
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)

  function remove(id: string) {
    const rest = items.filter((i) => i.id !== id)
    // Down to one image: its own settings become the settings, so its result is kept.
    if (rest.length === 1 && rest[0].own) {
      setOpts(rest[0].own)
      rest[0] = { ...rest[0], own: undefined }
    }
    setItems(rest)
    setJobs((prev) => Object.fromEntries(Object.entries(prev).filter(([key]) => key !== id)))
  }

  // Changing an image back to the shared settings means it follows them again.
  const setOwn = (id: string, own?: Opts) =>
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, own: own && sigOf(own) !== sigOf(opts) ? own : undefined } : i)))

  // (Re)compress every image that has no result for its settings (its own, or the shared ones), a few at a time.
  // Adding or removing images, or changing settings, restarts the ones in flight; finished ones are kept.
  const plan = items.map((i) => `${i.id}:${sigOf(optsOf(i))}`).join()
  const jobsNow = useRef(jobs)
  useEffect(() => {
    jobsNow.current = jobs
  })
  useEffect(() => {
    const todo = items.filter((i) => {
      const job = jobsNow.current[i.id]
      return !(job?.sig === sigOf(optsOf(i)) && job.status !== 'working')
    })
    if (!todo.length) return
    const ctrl = new AbortController()
    const patch = (id: string, change: Partial<Job>) => setJobs((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...change } } : prev))

    // The old result stays on screen until the new one replaces it.
    setJobs((prev) => {
      const next = { ...prev }
      for (const i of todo) next[i.id] = { sig: sigOf(optsOf(i)), status: 'working', sent: 0, result: prev[i.id]?.result }
      return next
    })
    const queue = [...todo]
    const worker = async () => {
      while (!ctrl.signal.aborted) {
        const item = queue.shift()
        if (!item) return
        const o = optsOf(item)
        const params = new URLSearchParams({ quality: String(o.quality) })
        if (o.format !== 'same') params.set('format', o.format)
        if (o.maxWidth !== 'original') params.set('max_width', o.maxWidth)
        try {
          const blob = await upload(`/api/image/compress?${params}`, item.file, {
            signal: ctrl.signal,
            onProgress: (sent) => patch(item.id, { sent }),
          })
          if (ctrl.signal.aborted) return // finished just as the run was replaced
          const result = { url: URL.createObjectURL(blob), size: blob.size, ext: EXT[blob.type] ?? 'img', blob }
          patch(item.id, { status: 'done', result, error: undefined })
        } catch (e) {
          if (!isAbort(e)) patch(item.id, { status: 'error', error: (e as Error).message, result: undefined })
        }
      }
    }
    for (let i = 0; i < PARALLEL; i++) worker()
    return () => ctrl.abort()
    // Keyed on the images and their settings only: progress updates must not restart the run.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan])

  // Free object URLs once nothing on screen uses them.
  const live = useRef(new Set<string>())
  useEffect(() => {
    const now = new Set([...items.map((i) => i.url), ...Object.values(jobs).flatMap((j) => (j.result ? [j.result.url] : []))])
    for (const url of live.current) if (!now.has(url)) URL.revokeObjectURL(url)
    live.current = now
  })
  useEffect(() => () => live.current.forEach((url) => URL.revokeObjectURL(url)), [])

  // The first images in: scroll the band away so the whole workbench fits the screen.
  const root = useRef<HTMLDivElement>(null)
  const hadItems = useRef(false)
  useEffect(() => {
    if (items.length && !hadItems.current) root.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    hadItems.current = items.length > 0
  }, [items.length])

  // Batch totals over the images that are done.
  const done = items.filter((i) => jobs[i.id]?.status === 'done')
  const finished = items.filter((i) => jobs[i.id] && jobs[i.id].status !== 'working').length
  const working = finished < items.length
  const current = items.find((i) => i.id === selected) ?? items[0]
  const job = current && jobs[current.id]
  const result = job?.result

  // Each new result of the image on stage: its figure pops and the download button gets the stamp.
  // A finished batch stamps the ZIP button.
  const seen = useRef({ url: result?.url, working })
  useGSAP(
    () => {
      if (result && result.url !== seen.current.url) {
        gsap.fromTo('[data-anim="figure"]', { scale: 0.85 }, { scale: 1, ease: 'back.out(3)' })
        if (items.length === 1) stamp('[data-anim="download"]')
      }
      if (items.length > 1 && seen.current.working && !working) stamp('[data-anim="download"]')
      seen.current = { url: result?.url, working }
    },
    { dependencies: [result?.url, working], scope: root },
  )

  if (!current) {
    return (
      <Dropzone
        accept={ACCEPT}
        multiple
        title="Drop images here"
        hint="Add one, or several to compress them all at once and download a ZIP."
        onFiles={add}
      />
    )
  }

  const batch = items.length > 1
  const n = items.indexOf(current) + 1
  const editing = batch && scope === 'one' // the settings apply to the image on stage only
  const shown = editing ? optsOf(current) : opts
  const custom = items.filter((i) => i.own)
  const before = batch ? done.reduce((s, i) => s + i.file.size, 0) : current.file.size
  const after = batch ? done.reduce((s, i) => s + jobs[i.id].result!.size, 0) : (result?.size ?? 0)
  const has = batch ? done.length > 0 : !!result
  const saved = has && before ? Math.round((1 - after / before) * 100) : 0
  const savedOf = (i: Item) => (jobs[i.id]?.result ? Math.round((1 - jobs[i.id].result!.size / i.file.size) * 100) : 0)

  async function downloadZip() {
    const files: Record<string, Uint8Array> = {}
    for (const i of done) {
      const { blob, ext } = jobs[i.id].result!
      const name = outName(i.file, ext)
      let unique = name
      for (let k = 2; unique in files; k++) unique = name.replace(/(\.[^.]+)$/, ` (${k})$1`)
      files[unique] = new Uint8Array(await blob.arrayBuffer())
    }
    // Images are already compressed, so the ZIP just stores them.
    const zip = zipSync(files, { level: 0 })
    const url = URL.createObjectURL(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
    Object.assign(document.createElement('a'), { href: url, download: 'compressed-images.zip' }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const startOver = () => (setItems([]), setJobs({}), setScope('all'))

  // ← and → step through the strip.
  function step(e: KeyboardEvent<HTMLElement>) {
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    const next = items[n - 1 + by]
    if (!by || !next) return
    e.preventDefault()
    setSelected(next.id)
    e.currentTarget.querySelectorAll<HTMLElement>('[data-tile]')[n - 1 + by]?.focus()
  }

  const addButton = (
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

  return (
    // The workbench is exactly a screen tall on wide screens: preview, strip and settings, no scrolling.
    <div
      ref={root}
      {...drop.props}
      className={cn(
        'grid scroll-mt-24 gap-x-10 gap-y-6 transition-shadow lg:h-[max(34rem,calc(100svh-7rem))] lg:grid-cols-[minmax(0,1fr)_300px] lg:grid-rows-[minmax(0,1fr)_auto]',
        drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background',
      )}
    >
      <section className={cn('flex h-[min(60svh,30rem)] min-h-0 flex-col gap-3 lg:h-auto', !batch && 'lg:row-span-2')}>
        <Head label={batch ? `Image ${pad(n)} of ${pad(items.length)}` : 'Preview'}>
          <span className="min-w-0 truncate" title={current.file.name}>
            {current.file.name}
          </span>
          {batch && (
            // The image on stage: its sizes and its own download.
            <>
              <span className="hidden shrink-0 tabular-nums sm:inline">
                {formatBytes(current.file.size)} → {result ? formatBytes(result.size) : '…'}
              </span>
              <Button variant="outline" size="icon-xs" disabled={!result} asChild={!!result} aria-label={`Download ${current.file.name}`} className="shrink-0 text-foreground">
                {result ? (
                  <a href={result.url} download={outName(current.file, result.ext)}>
                    <Download />
                  </a>
                ) : (
                  <Download />
                )}
              </Button>
            </>
          )}
        </Head>
        <Stage key={current.id} item={current} job={job} />
      </section>

      {batch && (
        <section aria-label="Images" className="min-w-0 lg:col-start-1 lg:row-start-2">
          <ol onKeyDown={step} className="flex gap-3 overflow-x-auto px-1 pt-3 pb-2">
            {items.map((item, i) => (
              <Tile
                key={item.id}
                n={i + 1}
                item={item}
                job={jobs[item.id]}
                saved={savedOf(item)}
                selected={item === current}
                onSelect={() => setSelected(item.id)}
                onRemove={() => remove(item.id)}
              />
            ))}
            <li className="shrink-0">
              <label className={stripAction}>
                <Plus className="size-5" />
                Add
                {addButton}
              </label>
            </li>
            <li className="shrink-0">
              <button type="button" className={stripAction} onClick={startOver}>
                <RotateCcw className="size-5" />
                Start over
              </button>
            </li>
          </ol>
        </section>
      )}

      <aside className="flex min-h-0 flex-col gap-6 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Result">{batch ? (working ? `${finished} of ${items.length} done` : 'All done') : result?.ext.toUpperCase()}</Head>
          {/* The saving as a poster block, green once there is one. */}
          <div className={cn('flex items-end justify-between gap-3 px-4 py-3', saved > 0 ? 'bg-[#19c37d] text-[#111]' : 'border-2 border-dashed border-foreground/30 text-muted-foreground')}>
            <p data-anim="figure" className={cn(display, 'origin-bottom-left text-[clamp(2.75rem,8svh,4.5rem)] leading-[0.85] tracking-[-0.03em] tabular-nums')}>
              {!has ? '—' : saved > 0 ? <CountUp value={saved} format={(v) => `−${Math.round(v)}%`} /> : '0%'}
            </p>
            <p className="pb-0.5 text-right font-mono text-[0.7rem] leading-tight uppercase">
              {!has ? (working ? 'Working…' : 'No result') : saved > 0 ? 'Saved' : 'Already optimal'}
              {batch && has && (
                <>
                  <br />
                  {done.length} {done.length === 1 ? 'image' : 'images'}
                </>
              )}
            </p>
          </div>
          <p className="font-mono text-xs tabular-nums">
            {has ? (
              <>
                <CountUp value={before} format={formatBytes} /> → <CountUp value={after} format={formatBytes} />
              </>
            ) : (
              `${formatBytes(before)} → …`
            )}
          </p>
          {batch ? (
            <Button data-anim="download" className="w-full" disabled={working || !done.length} onClick={downloadZip}>
              <FileArchive />
              {working ? `Compressing ${finished} of ${items.length}…` : `Download all (${done.length}) as ZIP`}
            </Button>
          ) : result ? (
            <Button data-anim="download" className="w-full" asChild>
              <a href={result.url} download={outName(current.file, result.ext)}>
                <Download />
                Download {result.ext.toUpperCase()}
              </a>
            </Button>
          ) : (
            <Button className="w-full" disabled>
              <Download />
              Download
            </Button>
          )}
        </section>

        <section className="space-y-4">
          <Head label="Output">{editing ? `Image ${pad(n)}` : batch ? 'All images' : null}</Head>
          {batch && (
            <div className="space-y-2">
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={scope} onValueChange={(v) => v && setScope(v as typeof scope)}>
                <ToggleGroupItem value="all" className="flex-1">All images</ToggleGroupItem>
                <ToggleGroupItem value="one" className="flex-1">Only {pad(n)}</ToggleGroupItem>
              </ToggleGroup>
              <p className="flex min-h-4 items-center justify-between gap-2 text-xs text-muted-foreground">
                {editing && current.own ? (
                  <>
                    {pad(n)} has its own settings.
                    <button type="button" className="shrink-0 font-semibold text-foreground underline underline-offset-4" onClick={() => setOwn(current.id)}>
                      Use all-images
                    </button>
                  </>
                ) : editing ? (
                  `Change anything to give ${pad(n)} its own settings.`
                ) : custom.length ? (
                  `${custom.map((i) => pad(items.indexOf(i) + 1)).join(', ')} ${custom.length === 1 ? 'keeps its' : 'keep their'} own settings.`
                ) : null}
              </p>
            </div>
          )}
          <OutputSettings value={shown} onChange={editing ? (o) => setOwn(current.id, o) : setOpts} png={editing ? isPng(shown, [current]) : isPng(opts, items)} />
        </section>

        {/* With several images these live in the strip. */}
        {!batch && (
          <div className="mt-auto grid grid-cols-2 gap-2">
            <Button variant="outline" asChild>
              <label className="cursor-pointer">
                <Plus />
                Add images
                {addButton}
              </label>
            </Button>
            <Button variant="outline" onClick={startOver}>
              <RotateCcw />
              Start over
            </Button>
          </div>
        )}
      </aside>
    </div>
  )
}

// The Add and Start over tiles at the end of the strip.
const stripAction =
  'flex size-20 cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed border-foreground/50 text-center text-xs font-semibold leading-tight outline-none transition-colors hover:border-foreground hover:bg-muted focus-visible:border-foreground focus-visible:bg-muted focus-within:border-foreground focus-within:bg-muted'

// A green poster chip, like the Developer category block.
const savedColor = 'bg-[#19c37d] font-bold text-[#111]'

// The preview is as big as fits on screen under the page header, never taller. (Resize & convert uses it.)
export const PREVIEW_HEIGHT = 'max(16rem, 100svh - 23rem)'

/** A slim section heading: mono label on the left, a note on the right. */
function Head({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-7 items-center justify-between gap-3 border-b-2 border-foreground pb-1.5">
      <h2 className={eyebrow}>{label}</h2>
      <span className="flex min-w-0 items-center gap-3 font-mono text-xs text-muted-foreground">{children}</span>
    </header>
  )
}

const formatHint: Record<Opts['format'], string> = {
  same: 'Each image keeps the format it has.',
  jpeg: 'Small for photos. Transparent parts turn white.',
  png: 'Lossless. Best for screenshots and graphics.',
  webp: 'Usually the smallest. Works in modern browsers.',
}

/** Format, quality and max width, stacked tight enough to fit beside the preview. */
function OutputSettings({ value, onChange, png }: { value: Opts; onChange: (o: Opts) => void; png: boolean }) {
  const id = useId()
  // The slider moves freely; the setting (and a new compression) only changes when it's let go.
  const [draft, setDraft] = useState<number>()
  const set = (change: Partial<Opts>) => onChange({ ...value, ...change })
  return (
    <FieldGroup className="gap-4">
      <Field className="gap-1.5">
        <FieldLabel>Format</FieldLabel>
        <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={value.format} onValueChange={(v) => v && set({ format: v as Opts['format'] })}>
          <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
          <ToggleGroupItem value="jpeg" className="flex-1">JPEG</ToggleGroupItem>
          <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
          <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
        </ToggleGroup>
        <FieldDescription className="text-xs">{formatHint[value.format]}</FieldDescription>
      </Field>
      {!png && (
        <Field className="gap-2.5">
          <div className="flex items-center justify-between">
            <FieldLabel>Quality</FieldLabel>
            <span className="text-sm tabular-nums text-muted-foreground" title="70–80 looks the same as the original for most photos.">
              {draft ?? value.quality}
            </span>
          </div>
          <Slider
            min={1}
            max={100}
            step={1}
            value={[draft ?? value.quality]}
            onValueChange={([v]) => setDraft(v)}
            onValueCommit={([v]) => (setDraft(undefined), set({ quality: v }))}
            aria-label="Quality"
          />
        </Field>
      )}
      <Field className="gap-1.5">
        <FieldLabel htmlFor={id}>Max width</FieldLabel>
        <Select value={value.maxWidth} onValueChange={(maxWidth) => set({ maxWidth })}>
          <SelectTrigger id={id} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="original">Keep original size</SelectItem>
            {WIDTHS.map((w) => (
              <SelectItem key={w} value={w}>{w} px wide</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </FieldGroup>
  )
}

/** The image as big as the space allows, in a frame exactly its shape: before/after once there's a result. */
function Stage({ item, job }: { item: Item; job?: Job }) {
  const [ratio, setRatio] = useState(0)
  useEffect(() => {
    const img = new Image()
    img.onload = () => setRatio(img.naturalWidth / img.naturalHeight)
    img.src = item.url
  }, [item.url])
  return (
    // A size container, so the frame can be as wide as the space or as tall, whichever runs out first.
    <div className="relative flex min-h-0 flex-1 items-center justify-center [container-type:size]">
      {ratio > 0 && (
        <div className={cn('transition-opacity', job?.status === 'working' && 'opacity-70')} style={{ aspectRatio: String(ratio), width: `min(100cqw, ${ratio} * 100cqh)` }}>
          {job?.result ? <Compare before={item.url} after={job.result.url} /> : <img src={item.url} alt="Original" className="size-full object-contain" />}
        </div>
      )}
      {job?.status === 'working' && <UploadProgress sent={job.sent} working="Compressing…" className="absolute inset-x-3 bottom-3 border bg-background/90 p-2 shadow-sm" />}
      {job?.error && (
        <p role="alert" className="absolute inset-x-3 bottom-3 border border-destructive bg-background/95 p-3 text-sm text-destructive">
          {job.error}
        </p>
      )}
    </div>
  )
}

type TileProps = { n: number; item: Item; job?: Job; saved: number; selected: boolean; onSelect: () => void; onRemove: () => void }

/** One image in the strip: thumbnail, number, how much it saved. The one on stage lifts with a shadow in the category colour. */
function Tile({ n, item, job, saved, selected, onSelect, onRemove }: TileProps) {
  const result = job?.result
  const root = useRef<HTMLLIElement>(null)
  const shown = useRef(result?.url)
  // Pop the figure when this image's result arrives (not when the tile first appears with one).
  useGSAP(
    () => {
      if (result && result.url !== shown.current) gsap.fromTo('[data-anim="saved"]', { scale: 0.6 }, { scale: 1, ease: 'back.out(3)' })
      shown.current = result?.url
    },
    { dependencies: [result?.url], scope: root },
  )
  const chip = 'absolute bottom-0 left-0 px-1 py-px font-mono text-[0.65rem] tabular-nums'
  const sizes = `${formatBytes(item.file.size)}${result ? ` → ${formatBytes(result.size)}` : ''}`

  return (
    <li ref={root} className={cn('group relative shrink-0 transition-transform duration-200', selected ? '-translate-y-1.5' : 'hover:-translate-y-0.5')}>
      <button
        type="button"
        data-tile
        onClick={onSelect}
        aria-current={selected || undefined}
        aria-label={`${pad(n)}: ${item.file.name}, ${sizes}`}
        title={`${item.file.name} · ${sizes}`}
        className={cn(
          'relative block size-20 cursor-pointer overflow-hidden border-2 border-foreground bg-muted outline-none transition-shadow duration-200 focus-visible:ring-3 focus-visible:ring-ring/50',
          selected && 'shadow-[5px_5px_0_var(--cat)]',
        )}
      >
        <img src={item.url} alt="" className="size-full object-cover" />
        <span className={cn('absolute top-0 left-0 px-1 font-mono text-[0.65rem] tabular-nums transition-colors', selected ? 'bg-(--cat) text-(--cat-fg)' : 'bg-foreground text-background')}>{pad(n)}</span>
        {item.own && <span title="Has its own settings" className="absolute top-0 right-0 bg-background px-1 font-mono text-[0.6rem] uppercase">Own</span>}
        {job?.status === 'working' ? (
          <span aria-hidden className="stripes absolute inset-x-0 bottom-0 h-1.5" />
        ) : job?.status === 'error' ? (
          <span className={cn(chip, 'bg-destructive text-white')}>Failed</span>
        ) : result ? (
          <span data-anim="saved" className={cn(chip, 'origin-bottom-left', saved > 0 ? savedColor : 'bg-foreground text-background')}>
            {saved > 0 ? `−${saved}%` : 'Optimal'}
          </span>
        ) : null}
      </button>
      {/* Shows on hover or focus, and always on the tile on stage. */}
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${item.file.name}`}
        className={cn(
          'absolute -top-2 -right-2 z-10 flex size-5 cursor-pointer items-center justify-center border-2 border-foreground bg-background opacity-0 outline-none transition-opacity group-hover:opacity-100 hover:bg-foreground hover:text-background focus-visible:opacity-100',
          selected && 'opacity-100',
        )}
      >
        <X className="size-3" strokeWidth={3} />
      </button>
    </li>
  )
}

/** Drag the divider to compare: original on the left, compressed on the right. */
function Compare({ before, after }: { before: string; after: string }) {
  const [pos, setPos] = useState(50)
  const hint = useRef<ReturnType<typeof gsap.timeline>>(null)
  useGSAP(() => {
    const p = { v: 50 }
    hint.current = gsap
      .timeline({ delay: 0.15, defaults: { ease: 'power2.inOut' }, onUpdate: () => setPos(Math.round(p.v * 10) / 10) })
      .to(p, { v: 35, duration: 0.35 })
      .to(p, { v: 65, duration: 0.5 })
      .to(p, { v: 50, duration: 0.35 })
  })
  const tag = 'pointer-events-none absolute top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white'
  return (
    <div className="relative size-full overflow-hidden rounded-lg bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] select-none">
      <img src={after} alt="Compressed" className="block size-full object-contain" draggable={false} />
      <img
        src={before}
        alt="Original"
        className="absolute inset-0 size-full object-contain"
        style={{ clipPath: `inset(0 ${100 - pos}% 0 0)` }}
        draggable={false}
      />
      <div className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_4px_rgba(0,0,0,.5)]" style={{ left: `${pos}%` }}>
        <div className="absolute top-1/2 left-1/2 size-7 -translate-1/2 rounded-full border-2 border-white bg-black/40" />
      </div>
      <span className={`${tag} left-2`}>Original</span>
      <span className={`${tag} right-2`}>Compressed</span>
      <input
        type="range"
        min={0}
        max={100}
        value={pos}
        onChange={(e) => {
          hint.current?.kill()
          setPos(Number(e.target.value))
        }}
        aria-label="Compare original and compressed"
        className="absolute inset-0 size-full cursor-ew-resize opacity-0"
      />
    </div>
  )
}
