import { zipSync } from 'fflate'
import { Download, FileArchive, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { eyebrow, pad, Panel, Spec } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { gsap, stamp, useGSAP } from '@/lib/gsap'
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
  const [selected, setSelected] = useState<string>()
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

  if (items.length === 0) {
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

  const settings = <OutputSettings value={opts} onChange={setOpts} png={isPng(opts, items)} />
  const actions = (
    // Secondary actions, side by side under the main button.
    <div className="grid grid-cols-2 gap-2">
      <Button variant="outline" asChild>
        <label className="cursor-pointer">
          <Plus />
          Add images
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
        </label>
      </Button>
      <Button variant="outline" onClick={() => (setItems([]), setJobs({}))}>
        <RotateCcw />
        Start over
      </Button>
    </div>
  )
  const dropClass = cn('rounded-sm transition-shadow', drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')

  if (items.length === 1) {
    const [item] = items
    return <Single item={item} job={jobs[item.id]} dropProps={drop.props} dropClass={dropClass} settings={settings} actions={actions} />
  }

  // Batch: totals over the images that are done.
  const done = items.filter((i) => jobs[i.id]?.status === 'done')
  const finished = items.filter((i) => jobs[i.id] && jobs[i.id].status !== 'working').length
  const before = done.reduce((n, i) => n + i.file.size, 0)
  const after = done.reduce((n, i) => n + jobs[i.id].result!.size, 0)
  const saved = before ? Math.round((1 - after / before) * 100) : 0
  const working = finished < items.length
  // The image shown under the list: the one clicked last, or the first.
  const current = items.find((i) => i.id === selected) ?? items[0]

  async function downloadZip() {
    const files: Record<string, Uint8Array> = {}
    for (const i of done) {
      const { blob, ext } = jobs[i.id].result!
      const name = outName(i.file, ext)
      let unique = name
      for (let n = 2; unique in files; n++) unique = name.replace(/(\.[^.]+)$/, ` (${n})$1`)
      files[unique] = new Uint8Array(await blob.arrayBuffer())
    }
    // Images are already compressed, so the ZIP just stores them.
    const zip = zipSync(files, { level: 0 })
    const url = URL.createObjectURL(new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: 'compressed-images.zip' })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="min-w-0 space-y-10">
        <Panel
          label={`Images · ${pad(items.length)}`}
          aside={
            <span aria-live="polite" className="font-mono text-xs text-muted-foreground">
              {working ? `${finished} of ${items.length} done` : 'All done'}
            </span>
          }
          {...drop.props}
          className={dropClass}
        >
          {/* A long batch scrolls inside, so the selected image's panel stays close by. */}
          <ol className="-mt-5 max-h-[26rem] overflow-y-auto">
            {items.map((item, i) => (
              <Row
                key={item.id}
                n={i + 1}
                item={item}
                job={jobs[item.id]}
                selected={item === current}
                onSelect={() => setSelected(item.id)}
                onRemove={() => remove(item.id)}
              />
            ))}
          </ol>
        </Panel>

        {/* The selected image: its own output settings, then its before/after. */}
        <Panel
          label={`Image ${pad(items.indexOf(current) + 1)}`}
          aside={
            <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={current.file.name}>
              {current.file.name}
            </span>
          }
        >
          <div className="@container space-y-4">
            <div className="flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <p className={eyebrow}>{current.own ? 'Custom settings' : 'Same as all images'}</p>
              {current.own ? (
                <Button variant="outline" size="sm" onClick={() => setOwn(current.id)}>
                  <RotateCcw />
                  Use all-images settings
                </Button>
              ) : (
                <p className="text-sm text-muted-foreground">Change anything here to set this image apart.</p>
              )}
            </div>
            <OutputSettings value={optsOf(current)} onChange={(o) => setOwn(current.id, o)} png={isPng(optsOf(current), [current])} compact />
          </div>
          <Preview key={current.id} item={current} job={jobs[current.id]} />
        </Panel>
      </div>

      {/* Stays in view while a long list scrolls. */}
      <aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
        <Panel label="Result" aside={<span className="font-mono text-xs text-muted-foreground">{done.length} of {items.length}</span>}>
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Original" className="px-0">{done.length ? <CountUp value={before} format={formatBytes} /> : '—'}</Spec>
            <Spec label="Compressed" className="px-0">{done.length ? <CountUp value={after} format={formatBytes} /> : '—'}</Spec>
            <Spec label="Saved" className="px-0" valueClassName={done.length ? savedColor : undefined}>
              {done.length ? <CountUp value={saved} format={(n) => `${Math.round(n)}%`} /> : '—'}
            </Spec>
          </dl>
          <div className="space-y-2">
            <Button className="w-full" disabled={working || !done.length} onClick={downloadZip}>
              <FileArchive />
              {working ? `Compressing ${finished} of ${items.length}…` : `Download all (${done.length}) as ZIP`}
            </Button>
            {actions}
          </div>
        </Panel>
        <Panel label="Output" aside={<span className="font-mono text-xs text-muted-foreground">All images</span>}>
          {settings}
        </Panel>
      </aside>
    </div>
  )
}

// A green poster chip, like the Developer category block.
const savedColor = 'bg-[#19c37d] px-1.5 py-0.5 font-bold text-[#111]'

/** Format, quality and max width. `compact` lays them out in a row (when there's room) without the hints. */
function OutputSettings({ value, onChange, png, compact }: { value: Opts; onChange: (o: Opts) => void; png: boolean; compact?: boolean }) {
  const id = useId()
  // The slider moves freely; the setting (and a new compression) only changes when it's let go.
  const [draft, setDraft] = useState<number>()
  const set = (change: Partial<Opts>) => onChange({ ...value, ...change })
  return (
    <FieldGroup className={cn(compact && '@2xl:grid @2xl:grid-cols-3 @2xl:items-start @2xl:gap-6 [&_[data-slot=field-description]]:hidden')}>
      <Field>
        <FieldLabel>Output format</FieldLabel>
        <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={value.format} onValueChange={(v) => v && set({ format: v as Opts['format'] })}>
          <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
          <ToggleGroupItem value="jpeg" className="flex-1">JPEG</ToggleGroupItem>
          <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
          <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
        </ToggleGroup>
        <FieldDescription>WebP is usually the smallest. PNG is lossless.</FieldDescription>
      </Field>
      {!png && (
        <Field>
          <div className="flex items-center justify-between">
            <FieldLabel>Quality</FieldLabel>
            <span className="text-sm tabular-nums text-muted-foreground">{draft ?? value.quality}</span>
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
          <FieldDescription>70–80 looks the same as the original for most photos.</FieldDescription>
        </Field>
      )}
      <Field>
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
        <FieldDescription>Smaller images never get enlarged.</FieldDescription>
      </Field>
    </FieldGroup>
  )
}

// The preview is as big as fits on screen under the page header, never taller.
export const PREVIEW_HEIGHT = 'max(16rem, 100svh - 23rem)'

/** The image in a frame exactly its shape: before/after once there's a result, the original until then. */
function Preview({ item, job }: { item: Item; job?: Job }) {
  const [ratio, setRatio] = useState(0)
  useEffect(() => {
    const img = new Image()
    img.onload = () => setRatio(img.naturalWidth / img.naturalHeight)
    img.src = item.url
  }, [item.url])
  const frame = ratio ? { aspectRatio: String(ratio), width: `min(100%, calc((${PREVIEW_HEIGHT}) * ${ratio}))` } : { height: `calc(${PREVIEW_HEIGHT})` }
  return (
    <div className={cn('mx-auto transition-opacity', job?.status === 'working' && 'opacity-70')} style={frame}>
      {job?.result ? <Compare before={item.url} after={job.result.url} /> : <img src={item.url} alt="Original" className="size-full rounded-lg object-contain" />}
    </div>
  )
}

type SingleProps = { item: Item; job?: Job; dropProps: object; dropClass: string; settings: ReactNode; actions: ReactNode }

/** One image: before/after slider, sizes, and download. */
function Single({ item, job, dropProps, dropClass, settings, actions }: SingleProps) {
  const result = job?.result
  const root = useRef<HTMLDivElement>(null)
  // Each new result: the savings figure and download button pop.
  useGSAP(
    () => {
      if (!result) return
      gsap.fromTo('[data-anim="saved"]', { scale: 0.85 }, { scale: 1, ease: 'back.out(3)' })
      stamp('[data-anim="download"]')
    },
    { dependencies: [result?.url], scope: root },
  )
  const saved = result ? Math.round((1 - result.size / item.file.size) * 100) : 0

  return (
    <div ref={root} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel
        label="Preview"
        aside={
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={item.file.name}>
            {item.file.name}
          </span>
        }
        {...dropProps}
        className={dropClass}
      >
        <Preview item={item} job={job} />
        {job?.status === 'working' && <UploadProgress sent={job.sent} working="Compressing…" />}
        {job?.error && (
          <p role="alert" className="text-sm text-destructive">
            {job.error}
          </p>
        )}
      </Panel>

      <aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
        <Panel label="Result" aside={result && <span className="font-mono text-xs text-muted-foreground">{result.ext.toUpperCase()}</span>}>
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Original" className="px-0">
              <CountUp value={item.file.size} format={formatBytes} />
            </Spec>
            <Spec label="Compressed" className="px-0">
              {result ? <CountUp value={result.size} format={formatBytes} /> : '—'}
            </Spec>
            <Spec label="Saved" className="px-0" valueClassName={result && saved > 0 ? savedColor : undefined}>
              {!result ? (
                '—'
              ) : saved > 0 ? (
                <span data-anim="saved" className="inline-block">
                  <CountUp value={saved} format={(n) => `${Math.round(n)}%`} />
                </span>
              ) : (
                'Already optimal'
              )}
            </Spec>
          </dl>
          <div className="space-y-2">
            {result ? (
              <Button data-anim="download" className="w-full" asChild>
                <a href={result.url} download={outName(item.file, result.ext)}>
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
            {actions}
          </div>
        </Panel>
        <Panel label="Output">{settings}</Panel>
      </aside>
    </div>
  )
}

type RowProps = { n: number; item: Item; job?: Job; selected: boolean; onSelect: () => void; onRemove: () => void }

/** One image in a batch: number, thumbnail, sizes, progress, and its own download. Click it to show it under the list. */
function Row({ n, item, job, selected, onSelect, onRemove }: RowProps) {
  const result = job?.result
  const saved = result ? Math.round((1 - result.size / item.file.size) * 100) : 0
  const root = useRef<HTMLLIElement>(null)
  const shown = useRef(result?.url)
  // Pop the figure when this image's result arrives (not when the row first appears with one).
  useGSAP(
    () => {
      if (result && result.url !== shown.current) gsap.fromTo('[data-anim="saved"]', { scale: 0.8 }, { scale: 1, ease: 'back.out(3)' })
      shown.current = result?.url
    },
    { dependencies: [result?.url], scope: root },
  )

  return (
    <li ref={root} className="relative grid grid-cols-[1.75rem_2.5rem_minmax(0,1fr)_auto] items-center gap-3 border-b py-3">
      {/* The selected image's number turns into a block of the category colour. */}
      <span className={cn('justify-self-start px-1 py-0.5 font-mono text-xs tabular-nums transition-colors duration-200', selected ? 'bg-(--cat) text-(--cat-fg)' : 'text-muted-foreground')}>
        {pad(n)}
      </span>
      <img src={item.url} alt="" className="size-10 rounded-md bg-muted object-cover" />
      <div className="min-w-0 space-y-1">
        <div className="flex items-baseline gap-3">
          {/* The button covers the whole row. */}
          <button
            type="button"
            onClick={onSelect}
            aria-current={selected || undefined}
            title={item.file.name}
            className={cn('min-w-0 flex-1 cursor-pointer truncate text-left text-sm outline-none after:absolute after:inset-0 hover:underline focus-visible:underline', selected ? 'font-bold' : 'font-medium')}
          >
            {item.file.name}
          </button>
          {item.own && <span className="shrink-0 border border-current px-1 font-mono text-[0.65rem] uppercase">Custom</span>}
          {result && saved > 0 && (
            <span data-anim="saved" className={cn('inline-block shrink-0 font-mono text-sm tabular-nums', savedColor)}>
              −{saved}%
            </span>
          )}
        </div>
        {job?.status === 'working' ? (
          <UploadProgress sent={job.sent} working="Compressing…" />
        ) : job?.status === 'error' ? (
          <p role="alert" className="text-xs text-destructive">
            {job.error}
          </p>
        ) : (
          <p className="font-mono text-xs text-muted-foreground tabular-nums">
            {formatBytes(item.file.size)}
            {result && ` → ${formatBytes(result.size)}${saved <= 0 ? ' · already optimal' : ''}`}
          </p>
        )}
      </div>
      {/* Above the row-wide button so they can be clicked on their own. */}
      <div className="relative z-10 flex">
        {result ? (
          <Button variant="ghost" size="icon-sm" asChild>
            <a href={result.url} download={outName(item.file, result.ext)} aria-label={`Download ${item.file.name}`}>
              <Download />
            </a>
          </Button>
        ) : (
          <Button variant="ghost" size="icon-sm" disabled aria-label={`Download ${item.file.name}`}>
            <Download />
          </Button>
        )}
        <Button variant="ghost" size="icon-sm" aria-label={`Remove ${item.file.name}`} onClick={onRemove}>
          <X />
        </Button>
      </div>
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
