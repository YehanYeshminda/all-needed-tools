import { Download, Link2, Link2Off, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { Panel, Spec } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { getSettings, type Settings } from '@/lib/settings'
import { cn, formatBytes } from '@/lib/utils'
import { ACCEPT, PREVIEW_HEIGHT } from '@/tools/image-compressor'

type Source = { file: File; url: string; w: number; h: number }
type Out = { url: string; size: number; w: number; h: number; ext: string }
/** The latest resize; `key` is the settings it was asked for, so a stale one is never shown as current. */
type Job = { key: string; working: boolean; sent: number; out?: Out; error?: string }
type Fit = 'contain' | 'cover' | 'stretch'

const MAX_SIDE = 16383 // the server's limit (WebP's)
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const SCALES = [0.25, 0.5, 0.75, 1, 2]

export default function ImageResizer() {
  const limits = useLimits()
  const [src, setSrc] = useState<Source | null>(null)
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [lock, setLock] = useState(true) // keep the shape: changing one side changes the other
  const [fit, setFit] = useState<Fit>('contain')
  const [format, setFormat] = useState<Settings['image']['format']>('same')
  const [quality, setQuality] = useState(() => getSettings().image.quality)
  const [draft, setDraft] = useState<number>()
  const [job, setJob] = useState<Job>({ key: '', working: false, sent: 0 })
  const root = useRef<HTMLDivElement>(null)

  async function open(files: File[]) {
    const file = files.find((f) => accepts(ACCEPT, f))
    if (!file) return toast.error('Choose a JPEG, PNG, WebP or GIF image.')
    if (limits && file.size > limits.image_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.src = url
    try {
      await img.decode()
    } catch {
      URL.revokeObjectURL(url)
      return toast.error(`${file.name} couldn't be opened as an image.`)
    }
    setSrc({ file, url, w: img.naturalWidth, h: img.naturalHeight })
    setWidth(String(img.naturalWidth))
    setHeight(String(img.naturalHeight))
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src.url)
  }, [src])
  const outUrl = job.out?.url
  useEffect(() => () => {
    if (outUrl) URL.revokeObjectURL(outUrl)
  }, [outUrl])

  const w = Number(width)
  const h = Number(height)
  const valid = (v: number) => Number.isInteger(v) && v >= 1 && v <= MAX_SIDE
  const sizeError = src && !(valid(w) && valid(h)) ? `Width and height must be whole numbers from 1 to ${MAX_SIDE}.` : ''
  const unchanged = !!src && w === src.w && h === src.h
  const mode: Fit = lock ? 'stretch' : fit // locked sides already have the image's shape
  const key = src && !sizeError ? [src.url, unchanged ? '' : `${w}x${h}:${mode}`, format, quality].join('|') : ''

  // Ask the server again a moment after the settings stop changing.
  useEffect(() => {
    if (!src || !key) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      const params = new URLSearchParams({ quality: String(quality) })
      if (format !== 'same') params.set('format', format)
      if (!unchanged) {
        params.set('width', String(w))
        params.set('height', String(h))
        params.set('fit', mode)
      }
      setJob((j) => ({ ...j, key, working: true, sent: 0, error: undefined }))
      try {
        const blob = await upload(`/api/image/resize?${params}`, src.file, { signal: ctrl.signal, onProgress: (sent) => setJob((j) => ({ ...j, sent })) })
        const url = URL.createObjectURL(blob)
        const img = new Image()
        img.src = url
        await img.decode()
        if (ctrl.signal.aborted) return URL.revokeObjectURL(url)
        setJob({ key, working: false, sent: 1, out: { url, size: blob.size, w: img.naturalWidth, h: img.naturalHeight, ext: EXT[blob.type] ?? 'img' } })
      } catch (e) {
        if (!isAbort(e) && !ctrl.signal.aborted) setJob((j) => ({ ...j, working: false, error: (e as Error).message }))
      }
    }, 350)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
    // Keyed on the settings only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Each new result: the download button gets the "it's here" stamp.
  useGSAP(
    () => {
      if (outUrl) stamp('[data-anim="download"]')
    },
    { dependencies: [outUrl], scope: root },
  )

  if (!src) {
    return <Dropzone accept={ACCEPT} title="Drop an image here" hint="Then set its size in pixels, crop it to fit, or convert it to another format." onFiles={open} />
  }

  const working = job.working && job.key === key
  const out = job.out
  const ratio = src.h / src.w
  const side = (v: number) => String(Math.max(1, Math.round(v)))
  const changeWidth = (v: string) => (setWidth(v), lock && Number(v) > 0 && setHeight(side(Number(v) * ratio)))
  const changeHeight = (v: string) => (setHeight(v), lock && Number(v) > 0 && setWidth(side(Number(v) / ratio)))
  const lossy = format === 'jpeg' || format === 'webp' || (format === 'same' && /jpeg|webp/.test(src.file.type))
  const stem = src.file.name.replace(/\.[^.]+$/, '')

  return (
    <div ref={root} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel
        label="Preview"
        aside={
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground" title={src.file.name}>
            {out ? `${out.w} × ${out.h} px` : src.file.name}
          </span>
        }
        {...drop.props}
        className={cn('transition-shadow', drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}
      >
        {/* Shown at its real size when it fits, so a small result looks small. */}
        <div
          className={cn('flex items-center justify-center bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] transition-opacity', working && 'opacity-70')}
          style={{ height: `calc(${PREVIEW_HEIGHT})` }}
        >
          <img src={out?.url ?? src.url} alt={out ? 'Resized' : 'Original'} className="max-h-full max-w-full object-contain" />
        </div>
        {working && <UploadProgress sent={job.sent} working="Resizing…" />}
        {job.error && job.key === key && (
          <p role="alert" className="text-sm text-destructive">
            {job.error}
          </p>
        )}
      </Panel>

      <aside className="space-y-10 lg:sticky lg:top-20 lg:self-start">
        <Panel label="Result" aside={out && <span className="font-mono text-xs text-muted-foreground">{out.ext.toUpperCase()}</span>}>
          <dl className="-mt-5 divide-y border-b text-sm">
            <Spec label="Original" className="px-0">
              {src.w} × {src.h} · {formatBytes(src.file.size)}
            </Spec>
            <Spec label="New" className="px-0">
              {out ? `${out.w} × ${out.h} · ${formatBytes(out.size)}` : '—'}
            </Spec>
          </dl>
          <div className="space-y-2">
            {out ? (
              <Button data-anim="download" className="w-full" asChild>
                <a href={out.url} download={`${stem}-${out.w}x${out.h}.${out.ext}`}>
                  <Download />
                  Download {out.ext.toUpperCase()}
                </a>
              </Button>
            ) : (
              <Button className="w-full" disabled>
                <Download />
                Download
              </Button>
            )}
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" asChild>
                <label className="cursor-pointer">
                  <Plus />
                  Other image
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
              <Button variant="outline" onClick={() => (setSrc(null), setJob({ key: '', working: false, sent: 0 }))}>
                <RotateCcw />
                Start over
              </Button>
            </div>
          </div>
        </Panel>

        <Panel label="Size">
          <FieldGroup>
            <Field>
              <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                <div className="space-y-2">
                  <FieldLabel htmlFor="width">Width</FieldLabel>
                  <Input id="width" type="number" min={1} max={MAX_SIDE} value={width} aria-invalid={!valid(w)} onChange={(e) => changeWidth(e.target.value)} />
                </div>
                <Toggle
                  variant="outline"
                  pressed={lock}
                  onPressedChange={(on) => (setLock(on), on && setHeight(side(w * ratio)))}
                  aria-label="Keep the shape"
                  title={lock ? 'Keeping the shape. Click to set sides on their own.' : 'Setting sides on their own. Click to keep the shape.'}
                >
                  {lock ? <Link2 /> : <Link2Off />}
                </Toggle>
                <div className="space-y-2">
                  <FieldLabel htmlFor="height">Height</FieldLabel>
                  <Input id="height" type="number" min={1} max={MAX_SIDE} value={height} aria-invalid={!valid(h)} onChange={(e) => changeHeight(e.target.value)} />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SCALES.map((s) => (
                  <Button key={s} variant="outline" size="sm" className="flex-1 font-mono" onClick={() => (setWidth(side(src.w * s)), setHeight(side(src.h * s)))}>
                    {s * 100}%
                  </Button>
                ))}
              </div>
              {sizeError ? (
                <p role="alert" className="text-sm text-destructive">
                  {sizeError}
                </p>
              ) : (
                <FieldDescription>In pixels. Unlink the sides to give it a new shape.</FieldDescription>
              )}
            </Field>
            {!lock && (
              <Field>
                <FieldLabel htmlFor="fit">New shape</FieldLabel>
                <Select value={fit} onValueChange={(v) => setFit(v as Fit)}>
                  <SelectTrigger id="fit" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="contain">Fit inside, no cropping</SelectItem>
                    <SelectItem value="cover">Crop to fill exactly</SelectItem>
                    <SelectItem value="stretch">Stretch to fill exactly</SelectItem>
                  </SelectContent>
                </Select>
                <FieldDescription>{fitHelp[fit]}</FieldDescription>
              </Field>
            )}
          </FieldGroup>
        </Panel>

        <Panel label="Format">
          <FieldGroup>
            <Field>
              <FieldLabel>Save as</FieldLabel>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as typeof format)}>
                <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
                <ToggleGroupItem value="jpeg" className="flex-1">JPEG</ToggleGroupItem>
                <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
                <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>JPEG has no transparency: see-through parts turn white.</FieldDescription>
            </Field>
            {lossy && (
              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel>Quality</FieldLabel>
                  <span className="text-sm tabular-nums text-muted-foreground">{draft ?? quality}</span>
                </div>
                <Slider
                  min={1}
                  max={100}
                  step={1}
                  value={[draft ?? quality]}
                  onValueChange={([v]) => setDraft(v)}
                  onValueCommit={([v]) => (setDraft(undefined), setQuality(v))}
                  aria-label="Quality"
                />
              </Field>
            )}
          </FieldGroup>
        </Panel>
      </aside>
    </div>
  )
}

const fitHelp: Record<Fit, string> = {
  contain: 'The whole image, as big as fits in the box. One side may come out shorter.',
  cover: 'Fills the box and trims the edges that stick out, from the middle.',
  stretch: 'Fills the box by squashing or stretching the image.',
}
