import { ChevronLeft, ChevronRight, Download, ImagePlus, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Photo = { file: File; url: string; w: number; h: number }
type Logo = { file: File; url: string; w: number; h: number }
const PLACES = ['top-left', 'top-center', 'top-right', 'center-left', 'center', 'center-right', 'bottom-left', 'bottom-center', 'bottom-right'] as const
const INKS = { '#ffffff': 'White', '#111111': 'Black', '#d03030': 'Red', '#ffd23f': 'Yellow' }

/** A picture file with its size in pixels, once the browser has read it. */
function measure(file: File): Promise<Photo> {
  const url = URL.createObjectURL(file)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve({ file, url, w: img.naturalWidth, h: img.naturalHeight })
    img.onerror = () => (URL.revokeObjectURL(url), reject(new Error(`${file.name} can't be read as a picture.`)))
    img.src = url
  })
}

/** How wide text is in Helvetica (Arial has the same widths), as a multiple of the font size. */
function textWidth(text: string) {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return text.length * 0.6
  ctx.font = '100px Helvetica, Arial, sans-serif'
  return ctx.measureText(text).width / 100
}

// Placed the same way the server places them, so the preview matches the download.
function spot(place: string, w: number, h: number, mw: number, mh: number) {
  const margin = Math.min(w, h) * 0.03
  const x = place.endsWith('left') ? margin : place.endsWith('right') ? w - margin - mw : (w - mw) / 2
  const y = place.startsWith('top') ? margin : place.startsWith('bottom') ? h - margin - mh : (h - mh) / 2
  return [x, y]
}
function tiles(w: number, h: number, stepX: number, stepY: number) {
  const reach = Math.hypot(w, h) / 2
  const cols = Math.ceil(reach / stepX) + 1
  const rows = Math.ceil(reach / stepY) + 1
  const out: [number, number][] = []
  for (let row = -rows; row <= rows; row++) for (let col = -cols; col <= cols; col++) out.push([(col + (row % 2 ? 0.5 : 0)) * stepX, row * stepY])
  return out.slice(0, 5000)
}

export default function WatermarkImage() {
  const limits = useLimits()
  const [photos, setPhotos] = useState<Photo[]>([])
  const [shown, setShown] = useState(0)
  const [mode, setMode] = useState<'text' | 'logo'>('text')
  const [text, setText] = useState('© Your name')
  const [logo, setLogo] = useState<Logo | null>(null)
  const [place, setPlace] = useState<string>('bottom-right')
  const [tile, setTile] = useState(false)
  const [size, setSize] = useState(30)
  const [opacity, setOpacity] = useState(60)
  const [ink, setInk] = useState<keyof typeof INKS>('#ffffff')
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useFitScreen(root, photos.length > 0)
  const em = useMemo(() => textWidth(text.trim()), [text])
  // Previews go when the page does.
  const urls = useRef(new Set<string>())
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  async function add(files: File[]) {
    const pictures = files.filter((f) => accepts(ACCEPT, f))
    if (pictures.length < files.length) toast.error('Only JPG, PNG, WebP and GIF photos can be watermarked. Other files were skipped.')
    const max = limits?.watermark_max_photos ?? Infinity
    if (photos.length + pictures.length > max) toast.error(`You can watermark up to ${max} photos at once.`)
    const read = await Promise.allSettled(pictures.slice(0, max - photos.length).map(measure))
    read.forEach((r) => (r.status === 'fulfilled' ? urls.current.add(r.value.url) : toast.error((r.reason as Error).message)))
    setPhotos((prev) => [...prev, ...read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))])
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)

  async function pickLogo(file?: File) {
    if (!file) return
    if (!accepts(ACCEPT, file)) return toast.error('The logo has to be a PNG, JPG, WebP or GIF.')
    const l = await measure(file).catch((e: Error) => void toast.error(e.message))
    if (!l) return
    urls.current.add(l.url)
    setLogo(l)
    setMode('logo')
  }

  if (!photos.length) return <Dropzone accept={ACCEPT} multiple title="Drop photos here" hint="One or many. Put your name, a © line or your logo on them before you share them." onFiles={add} />

  const photo = photos[Math.min(shown, photos.length - 1)]
  const total = photos.reduce((s, p) => s + p.file.size, 0)
  const tooBig = !!limits && total > limits.pdf_total_bytes
  const words = text.trim()
  // The server draws text in Helvetica, which has Latin letters and common symbols only: say so before the upload, not after.
  const odd = mode === 'text' ? [...words].find((c) => !/[\x20-\x7e\xa0-\xff€…‘’“”•–—]/.test(c)) : undefined
  const ready = mode === 'logo' ? !!logo : !!words && !odd
  const where = tile ? 'tile' : place

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    const form = new FormData()
    for (const p of photos) form.append('files', p.file, p.file.name)
    if (mode === 'logo' && logo) form.append('logo', logo.file, logo.file.name)
    try {
      const params = new URLSearchParams({ text: mode === 'text' ? words : '', place: where, size: String(size / 100), opacity: String(opacity / 100), color: ink })
      const blob = await upload(`/api/image/watermark?${params}`, form, { onProgress: setSent })
      const one = photos.length === 1 && blob instanceof File ? blob.name : null
      const stem = photos[0].file.name.replace(/\.[^.]+$/, '')
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[blob.type] ?? 'jpg'
      await hand(one ?? (photos.length === 1 ? `${stem}-watermarked.${ext}` : 'watermarked.zip'), blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  // The mark over the photo, in the photo's own pixels.
  const { w, h } = photo
  let mark = null
  if (mode === 'text' && words) {
    const fontSize = Math.min((w * size) / 100 / (em || 1), h * 0.5)
    const tw = em * fontSize
    const cap = fontSize * 0.72
    const outline = parseInt(ink.slice(1, 3), 16) * 0.299 + parseInt(ink.slice(3, 5), 16) * 0.587 + parseInt(ink.slice(5, 7), 16) * 0.114 > 127 ? '#000' : '#fff'
    const style = { fontFamily: 'Helvetica, Arial, sans-serif', fontSize, fill: ink, stroke: outline, strokeWidth: fontSize * 0.035, paintOrder: 'normal' } as const
    if (tile) {
      mark = (
        <g transform={`rotate(-30 ${w / 2} ${h / 2})`}>
          {tiles(w, h, tw * 1.5 + fontSize * 2, fontSize * 4).map(([x, y], i) => (
            <text key={i} x={w / 2 + x} y={h / 2 + y + cap / 2} textAnchor="middle" style={style}>
              {words}
            </text>
          ))}
        </g>
      )
    } else {
      const [x, top] = spot(place, w, h, tw, fontSize * 0.93)
      mark = (
        <text x={x} y={top + cap} style={style}>
          {words}
        </text>
      )
    }
  } else if (mode === 'logo' && logo) {
    const s = Math.min(((w * size) / 100) / logo.w, (h * 0.9) / logo.h)
    const [mw, mh] = [logo.w * s, logo.h * s]
    const at = tile ? tiles(w, h, mw * 1.6, mh * 2.2).map(([x, y]) => [w / 2 + x - mw / 2, h / 2 + y - mh / 2]) : [spot(place, w, h, mw, mh)]
    mark = at.map(([x, y], i) => <image key={i} href={logo.url} x={x} y={y} width={mw} height={mh} />)
  }

  return (
    // Exactly a screen tall on wide screens: a photo with the mark on it on the left, the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label={photos.length > 1 ? `Photo ${photos.indexOf(photo) + 1} of ${photos.length}` : 'Photo'}>
          <span className="min-w-0 truncate" title={photo.file.name}>
            {photo.file.name} · {w} × {h}
          </span>
          {photos.length > 1 && (
            <span className="flex">
              <Button variant="ghost" size="icon-xs" aria-label="Previous photo" disabled={shown === 0} onClick={() => setShown(shown - 1)}>
                <ChevronLeft />
              </Button>
              <Button variant="ghost" size="icon-xs" aria-label="Next photo" disabled={shown >= photos.length - 1} onClick={() => setShown(shown + 1)}>
                <ChevronRight />
              </Button>
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Remove ${photo.file.name}`}
            onClick={() => {
              setPhotos((prev) => prev.filter((p) => p !== photo))
              setShown((s) => Math.max(0, Math.min(s, photos.length - 2)))
            }}
          >
            <X />
          </Button>
        </Head>
        <div className={cn('flex items-center justify-center bg-muted/50 p-4', fitPreview)} style={fitHeight(w / h, '2rem')}>
          <svg viewBox={`0 0 ${w} ${h}`} className="max-h-full max-w-full border-2 border-foreground" style={{ aspectRatio: `${w} / ${h}` }} role="img" aria-label="Preview of the watermarked photo">
            <defs>
              <clipPath id="photo">
                <rect width={w} height={h} />
              </clipPath>
            </defs>
            <image href={photo.url} width={w} height={h} />
            <g clipPath="url(#photo)" opacity={opacity / 100}>
              {mark}
            </g>
          </svg>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Mark" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={mode} onValueChange={(v) => v && setMode(v as 'text' | 'logo')} aria-label="Mark">
            <ToggleGroupItem value="text" className="flex-1">Text</ToggleGroupItem>
            <ToggleGroupItem value="logo" className="flex-1">Logo</ToggleGroupItem>
          </ToggleGroup>
          {mode === 'text' ? (
            <div className="space-y-2">
              <Input aria-label="Watermark text" value={text} maxLength={80} aria-invalid={!!odd} onChange={(e) => setText(e.target.value)} placeholder="© Your name" />
              {odd && <p role="alert" className="text-xs text-destructive">“{odd}” can’t be used: Latin letters, numbers and common symbols only. For other writing, use a logo.</p>}
              <div className="flex items-center gap-1.5" role="radiogroup" aria-label="Colour">
                {Object.entries(INKS).map(([value, name]) => (
                  <button key={value} type="button" role="radio" aria-checked={ink === value} aria-label={name} title={name} onClick={() => setInk(value as keyof typeof INKS)} className={cn('size-7 border-2 border-foreground/30', ink === value && 'border-foreground ring-2 ring-foreground ring-offset-2 ring-offset-background')} style={{ background: value }} />
                ))}
              </div>
            </div>
          ) : (
            <Button variant="outline" className="w-full justify-start" asChild>
              <label className="cursor-pointer">
                {logo ? <img src={logo.url} alt="" className="size-5 object-contain" /> : <ImagePlus />}
                <span className="truncate">{logo ? logo.file.name : 'Choose a logo (PNG)'}</span>
                <input type="file" accept={ACCEPT} className="sr-only" onChange={(e) => (pickLogo(e.target.files?.[0]), (e.target.value = ''))} />
              </label>
            </Button>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Where">
            <Toggle variant="outline" size="sm" pressed={tile} onPressedChange={setTile} className="h-6 px-2 text-xs">
              Repeat all over
            </Toggle>
          </Head>
          {!tile && (
            <div role="radiogroup" aria-label="Position" className="grid aspect-[3/2] w-28 grid-cols-3 gap-1 border-2 border-foreground p-1">
              {PLACES.map((p) => (
                <button key={p} type="button" role="radio" aria-checked={place === p} aria-label={p.replace('-', ' ')} onClick={() => setPlace(p)} className={cn('border border-foreground/40 transition-colors hover:bg-foreground/20', place === p && 'border-foreground bg-(--cat)')} />
              ))}
            </div>
          )}
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Size</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{size}% of the width</span>
            </div>
            <Slider min={5} max={90} step={1} value={[size]} onValueChange={([v]) => setSize(v)} aria-label="Size" />
          </Field>
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Opacity</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{opacity}%</span>
            </div>
            <Slider min={10} max={100} step={5} value={[opacity]} onValueChange={([v]) => setOpacity(v)} aria-label="Opacity" />
          </Field>
        </section>

        <section className="space-y-3">
          <UseIn disabled={!ready || tooBig || sent !== null} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={!ready || tooBig || sent !== null} onClick={() => run(saveAs)}>
              <Download />
              {sent !== null ? 'Watermarking…' : photos.length > 1 ? `Download all (${photos.length}) as ZIP` : 'Download photo'}
            </Button>
          </UseIn>
          {sent !== null && <UploadProgress sent={sent} working="Watermarking…" />}
          {tooBig ? <p className="text-xs text-destructive">The photos are over {formatBytes(limits!.pdf_total_bytes)} together. Remove some to continue.</p> : <FieldDescription className="text-xs">Each photo keeps its format and size. The location and camera details are left out.</FieldDescription>}
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add photos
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
          <Button variant="outline" onClick={() => (setPhotos([]), setShown(0))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
