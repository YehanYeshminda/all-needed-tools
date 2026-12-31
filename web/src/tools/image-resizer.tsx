import { Download, Plus, RotateCcw, X as Times } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { FadeImg } from '@/components/fade-img'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { getSettings, type Settings } from '@/lib/settings'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Source = { file: File; url: string; w: number; h: number }
type Out = { url: string; size: number; w: number; h: number; ext: string }
/** The latest resize; `key` is the settings it was asked for, so a stale one is never shown as current. */
type Job = { key: string; working: boolean; sent: number; out?: Out; error?: string }
/** "keep" links the sides to the image's shape; the others give it a new shape. */
type Shape = 'keep' | 'contain' | 'cover' | 'stretch'

const MAX_SIDE = 16383 // the server's limit (WebP's)
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const SCALES = [0.25, 0.5, 0.75, 1, 2]
const shapeHint: Record<Shape, string> = {
  keep: 'Change one side and the other follows.',
  contain: 'Fits all of it inside. One side may be shorter.',
  cover: 'Fills it exactly by trimming the edges.',
  stretch: 'Fills it exactly by squashing the image.',
}

export default function ImageResizer() {
  const limits = useLimits()
  const [src, setSrc] = useState<Source | null>(null)
  const [width, setWidth] = useState('')
  const [height, setHeight] = useState('')
  const [shape, setShape] = useState<Shape>('keep')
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
    setJob({ key: '', working: false, sent: 0 }) // the last image's result isn't this one's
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

  useFitScreen(root, !!src)

  const w = Number(width)
  const h = Number(height)
  const valid = (v: number) => Number.isInteger(v) && v >= 1 && v <= MAX_SIDE
  const sizeError = src && !(valid(w) && valid(h)) ? `Width and height must be whole numbers from 1 to ${MAX_SIDE}.` : ''
  const unchanged = !!src && w === src.w && h === src.h
  const fit = shape === 'keep' ? 'stretch' : shape // linked sides already have the image's shape
  const key = src && !sizeError ? [src.url, unchanged ? '' : `${w}x${h}:${fit}`, format, quality].join('|') : ''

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
        params.set('fit', fit)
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
  const keep = shape === 'keep'
  const changeWidth = (v: string) => (setWidth(v), keep && Number(v) > 0 && setHeight(side(Number(v) * ratio)))
  const changeHeight = (v: string) => (setHeight(v), keep && Number(v) > 0 && setWidth(side(Number(v) / ratio)))
  const lossy = format === 'jpeg' || format === 'webp' || (format === 'same' && /jpeg|webp/.test(src.file.type))
  const stem = src.file.name.replace(/\.[^.]+$/, '')
  const startOver = () => (setSrc(null), setJob({ key: '', working: false, sent: 0 }))

  return (
    // Exactly a screen tall on wide screens: the image on the left, everything to set on the right.
    <div
      ref={root}
      {...drop.props}
      className={cn(
        workbench,
        drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background',
      )}
    >
      <section className="@container flex min-h-0 flex-col gap-3 lg:h-auto">
        <Head label="Preview">
          <span className="min-w-0 truncate" title={src.file.name}>
            {src.file.name}
          </span>
        </Head>
        <Stage src={out?.url ?? src.url} w={out?.w ?? src.w} h={out?.h ?? src.h} working={working} sent={job.sent} error={job.key === key ? job.error : undefined} />
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Result">{out?.ext.toUpperCase()}</Head>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <dt className="text-muted-foreground uppercase">Size</dt>
            <dd className="text-right">
              {src.w} × {src.h} → <strong className="font-semibold">{out ? `${out.w} × ${out.h}` : '…'}</strong>
            </dd>
            <dt className="text-muted-foreground uppercase">File</dt>
            <dd className="text-right">
              {formatBytes(src.file.size)} → <strong className="font-semibold">{out ? formatBytes(out.size) : '…'}</strong>
            </dd>
          </dl>
          {out ? (
            <UseIn disabled={working} onClick={() => passOn(`${stem}-${out.w}x${out.h}.${out.ext}`, out.url)}>
              <Button data-anim="download" className="w-full" asChild>
                <a href={out.url} download={`${stem}-${out.w}x${out.h}.${out.ext}`}>
                  <Download />
                  Download {out.ext.toUpperCase()}
                </a>
              </Button>
            </UseIn>
          ) : (
            <Button className="w-full" disabled>
              <Download />
              Download
            </Button>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Output" />
          <FieldGroup className="gap-3.5">
            <Field className="gap-2">
              <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-2">
                <div className="space-y-1">
                  <FieldLabel htmlFor="width" className="font-mono text-xs font-normal text-muted-foreground uppercase">Width</FieldLabel>
                  <Input id="width" type="number" min={1} max={MAX_SIDE} value={width} aria-invalid={!valid(w)} onChange={(e) => changeWidth(e.target.value)} />
                </div>
                <Times aria-hidden className="mb-2 size-4 text-muted-foreground" />
                <div className="space-y-1">
                  <FieldLabel htmlFor="height" className="font-mono text-xs font-normal text-muted-foreground uppercase">Height</FieldLabel>
                  <Input id="height" type="number" min={1} max={MAX_SIDE} value={height} aria-invalid={!valid(h)} onChange={(e) => changeHeight(e.target.value)} />
                </div>
              </div>
              <div className="flex gap-1.5">
                {SCALES.map((s) => (
                  <Button key={s} variant="outline" size="sm" className="flex-1 px-0 font-mono" onClick={() => (setWidth(side(src.w * s)), setHeight(side(src.h * s)))}>
                    {s * 100}%
                  </Button>
                ))}
              </div>
              {sizeError && (
                <p role="alert" className="text-xs text-destructive">
                  {sizeError}
                </p>
              )}
            </Field>
            <Field className="gap-1.5">
              <FieldLabel>Shape</FieldLabel>
              <ToggleGroup
                type="single"
                variant="outline"
                spacing={0}
                size="sm"
                className="w-full"
                value={shape}
                // Linking the sides again puts the height back in step with the width.
                onValueChange={(v) => v && (setShape(v as Shape), v === 'keep' && setHeight(side(w * ratio)))}
              >
                <ToggleGroupItem value="keep" className="flex-1 px-1">Keep</ToggleGroupItem>
                <ToggleGroupItem value="contain" className="flex-1 px-1">Fit</ToggleGroupItem>
                <ToggleGroupItem value="cover" className="flex-1 px-1">Crop</ToggleGroupItem>
                <ToggleGroupItem value="stretch" className="flex-1 px-1">Stretch</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription className="text-xs">{shapeHint[shape]}</FieldDescription>
            </Field>
            <Field className="gap-1.5">
              <FieldLabel>Save as</FieldLabel>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as typeof format)}>
                <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
                <ToggleGroupItem value="jpeg" className="flex-1">JPEG</ToggleGroupItem>
                <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
                <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
              </ToggleGroup>
              {format === 'jpeg' && <FieldDescription className="text-xs">See-through parts turn white in JPEG.</FieldDescription>}
            </Field>
            {lossy && (
              <Field className="gap-2.5">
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
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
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
          <Button variant="outline" onClick={startOver}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}

type StageProps = { src: string; w: number; h: number; working: boolean; sent: number; error?: string }

/**
 * The image at its real size when it fits (so a small result looks small), else as big as fits,
 * measured like a technical drawing: a ruler along the top for the width and down the side for the height.
 */
function Stage({ src, w, h, working, sent, error }: StageProps) {
  const tick = 'border-foreground'
  const chip = 'bg-(--cat) px-1.5 py-px font-mono text-[0.7rem] whitespace-nowrap text-(--cat-fg) tabular-nums'
  return (
    // 3.5rem: room for the rulers on both sides.
    <div className={cn('relative flex items-center justify-center [container-type:size]', fitPreview)} style={fitHeight(w / h, '3.5rem')}>
      <figure className={cn('relative transition-opacity', working && 'opacity-70')}>
        <FadeImg
          src={src}
          alt="Resized"
          className="block max-h-[calc(100cqh-3.5rem)] max-w-[calc(100cqw-3.5rem)] bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] object-contain"
        />
        <figcaption className="sr-only">
          {w} by {h} pixels
        </figcaption>
        <span aria-hidden className={cn('absolute inset-x-0 bottom-full mb-2.5 flex h-3 items-center border-x-2', tick)}>
          <span className="h-0.5 flex-1 bg-foreground" />
          <span className={chip}>{w} px</span>
          <span className="h-0.5 flex-1 bg-foreground" />
        </span>
        <span aria-hidden className={cn('absolute inset-y-0 left-full ml-2.5 flex w-3 flex-col items-center border-y-2', tick)}>
          <span className="w-0.5 flex-1 bg-foreground" />
          <span className={cn(chip, '[writing-mode:vertical-rl]')}>{h} px</span>
          <span className="w-0.5 flex-1 bg-foreground" />
        </span>
      </figure>
      {working && <UploadProgress sent={sent} working="Resizing…" className="absolute inset-x-3 bottom-3 border bg-background/90 p-2 shadow-sm" />}
      {error && (
        <p role="alert" className="absolute inset-x-3 bottom-3 border border-destructive bg-background/95 p-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
