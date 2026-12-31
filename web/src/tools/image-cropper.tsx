import { Download, FlipHorizontal2, FlipVertical2, Plus, RotateCcw, RotateCcwSquare, RotateCwSquare } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { dropping, fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useLimits } from '@/lib/api'
import { noteMoving } from '@/lib/files'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Source = { file: File; url: string; w: number; h: number }
/** The crop, in pixels of the image as turned and flipped. */
type Box = { x: number; y: number; w: number; h: number }
/** Which part of the crop box is being dragged: the box itself, an edge (n, e, s, w) or a corner (ne, se, sw, nw). */
type Handle = 'move' | 'n' | 'e' | 's' | 'w' | 'ne' | 'se' | 'sw' | 'nw'
type Format = 'same' | 'jpeg' | 'png' | 'webp'

const RATIOS = { free: 0, '1:1': 1, '4:3': 4 / 3, '3:2': 3 / 2, '16:9': 16 / 9 }
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

/** The biggest box of this shape (width ÷ height) in the middle of a W × H image. */
function fit(ratio: number, W: number, H: number): Box {
  const w = Math.min(W, H * ratio)
  const h = w / ratio
  return { x: (W - w) / 2, y: (H - h) / 2, w, h }
}

/** The box after dragging `handle` by (dx, dy) image pixels, kept inside the image, at least `min` across, and in shape if there's a ratio. */
function drag(s: Box, handle: Handle, dx: number, dy: number, W: number, H: number, ratio: number, min: number): Box {
  if (handle === 'move') return { ...s, x: clamp(s.x + dx, 0, W - s.w), y: clamp(s.y + dy, 0, H - s.h) }
  let [l, t, r, b] = [s.x, s.y, s.x + s.w, s.y + s.h]
  if (handle.includes('w')) l = clamp(l + dx, 0, r - min)
  if (handle.includes('e')) r = clamp(r + dx, l + min, W)
  if (handle.includes('n')) t = clamp(t + dy, 0, b - min)
  if (handle.includes('s')) b = clamp(b + dy, t + min, H)
  if (!ratio) return { x: l, y: t, w: r - l, h: b - t }

  // In shape: the side being dragged leads and the other follows, held at the opposite edge (or the middle, for an edge handle).
  let [w, h] = [r - l, b - t]
  if (handle === 'n' || handle === 's') w = h * ratio
  else if (handle === 'e' || handle === 'w') h = w / ratio
  else if (w / h > ratio) w = h * ratio
  else h = w / ratio
  const [cx, cy] = [s.x + s.w / 2, s.y + s.h / 2]
  const ax = handle.includes('w') ? 'r' : handle.includes('e') ? 'l' : 'c'
  const ay = handle.includes('n') ? 'b' : handle.includes('s') ? 't' : 'c'
  const maxW = ax === 'r' ? r : ax === 'l' ? W - l : 2 * Math.min(cx, W - cx)
  const maxH = ay === 'b' ? b : ay === 't' ? H - t : 2 * Math.min(cy, H - cy)
  if (w > maxW) [w, h] = [maxW, maxW / ratio]
  if (h > maxH) [w, h] = [maxH * ratio, maxH]
  return { x: ax === 'r' ? r - w : ax === 'l' ? l : cx - w / 2, y: ay === 'b' ? b - h : ay === 't' ? t : cy - h / 2, w, h }
}

export default function ImageCropper() {
  const limits = useLimits()
  const [src, setSrc] = useState<Source | null>(null)
  const [spin, setSpin] = useState(0) // clockwise turns so far, in degrees, so the picture always turns the short way
  const [flipH, setFlipH] = useState(false)
  const [flipV, setFlipV] = useState(false)
  const [box, setBox] = useState<Box>({ x: 0, y: 0, w: 0, h: 0 })
  const [ratioName, setRatioName] = useState<keyof typeof RATIOS>('free')
  const [tall, setTall] = useState(false) // the ratio stood on its end, e.g. 3:4 instead of 4:3
  const [format, setFormat] = useState<Format>('same')
  const [quality, setQuality] = useState(90)
  const [draft, setDraft] = useState<number>()
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })

  async function open(files: File[]) {
    noteMoving(files)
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
    setSpin(0)
    setFlipH(false)
    setFlipV(false)
    setRatioName('free')
    setBox({ x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight })
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useEffect(() => () => {
    if (src) URL.revokeObjectURL(src.url)
  }, [src])
  useFitScreen(root, !!src)

  if (!src) return <Dropzone accept={ACCEPT} title="Drop an image here" hint="Then crop it, turn it or flip it, and save it in any format." onFiles={open} />

  const rotate = ((spin % 360) + 360) % 360
  const sideways = rotate % 180 !== 0
  const [W, H] = sideways ? [src.h, src.w] : [src.w, src.h] // the image as turned
  const ratio = RATIOS[ratioName] && (tall ? 1 / RATIOS[ratioName] : RATIOS[ratioName])
  const [cx, cy] = [Math.round(box.x), Math.round(box.y)]
  const crop = { x: cx, y: cy, w: clamp(Math.round(box.w), 1, W - cx), h: clamp(Math.round(box.h), 1, H - cy) }
  const cropped = crop.x > 0 || crop.y > 0 || crop.w < W || crop.h < H
  const busy = sent !== null

  function pickRatio(name: keyof typeof RATIOS, standing = tall) {
    setRatioName(name)
    setTall(standing)
    const r = RATIOS[name] && (standing ? 1 / RATIOS[name] : RATIOS[name])
    if (r) setBox(fit(r, W, H))
  }
  // A quarter turn carries the crop round with the picture; so does a flip.
  function turn(by: 90 | -90) {
    // The picture is turned, then mirrored: in a mirror a turn goes the other way, so it's undone here to turn the way asked.
    setSpin((r) => r + (flipH !== flipV ? -by : by))
    setBox((b) => (by === 90 ? { x: H - (b.y + b.h), y: b.x, w: b.h, h: b.w } : { x: b.y, y: W - (b.x + b.w), w: b.h, h: b.w }))
    if (ratioName !== 'free' && ratioName !== '1:1') setTall((t) => !t)
  }
  function flip(axis: 'h' | 'v') {
    if (axis === 'h') {
      setFlipH((f) => !f)
      setBox((b) => ({ ...b, x: W - (b.x + b.w) }))
    } else {
      setFlipV((f) => !f)
      setBox((b) => ({ ...b, y: H - (b.y + b.h) }))
    }
  }

  // Dragging: pointer movement on screen, scaled to image pixels.
  function startDrag(handle: Handle, e: PointerEvent) {
    const rect = frame.current?.getBoundingClientRect()
    if (!rect) return
    e.preventDefault()
    e.stopPropagation()
    const scale = W / rect.width
    const [sx, sy, start] = [e.clientX, e.clientY, box]
    const onMove = (m: globalThis.PointerEvent) => setBox(drag(start, handle, (m.clientX - sx) * scale, (m.clientY - sy) * scale, W, H, ratio, 24 * scale))
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }
  // Arrow keys move the box: 1% of the image, 10% with shift.
  function nudge(e: KeyboardEvent) {
    const step = e.shiftKey ? 0.1 : 0.01
    const d = { ArrowLeft: [-W * step, 0], ArrowRight: [W * step, 0], ArrowUp: [0, -H * step], ArrowDown: [0, H * step] }[e.key]
    if (!d) return
    e.preventDefault()
    setBox((b) => drag(b, 'move', d[0], d[1], W, H, 0, 0))
  }

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    try {
      const params = new URLSearchParams({ rotate: String(rotate), flip_h: String(flipH), flip_v: String(flipV), quality: String(quality) })
      if (cropped) params.set('crop', `${crop.x},${crop.y},${crop.w},${crop.h}`)
      if (format !== 'same') params.set('format', format)
      const blob = await upload(`/api/image/edit?${params}`, src.file, { onProgress: setSent })
      const name = `${src.file.name.replace(/\.[^.]+$/, '')}-edited.${EXT[blob.type] ?? 'png'}`
      await hand(name, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  const pct = (v: number, of: number) => `${(v / of) * 100}%`
  const handles: Handle[] = ['n', 'e', 's', 'w', 'ne', 'se', 'sw', 'nw']
  const lossy = format === 'jpeg' || format === 'webp' || (format === 'same' && /jpe?g|webp/i.test(src.file.type))

  return (
    // Exactly a screen tall on wide screens: the image on the left, everything to set on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="@container flex min-h-0 flex-col gap-3 lg:h-auto">
        <Head label="Image">
          <span className="min-w-0 truncate" title={src.file.name}>
            {src.file.name}
          </span>
          <span className="shrink-0">
            {src.w} × {src.h}
          </span>
        </Head>
        {/* A size container, so the frame is as big as fits, in the turned image's shape. */}
        <div className={cn('flex items-center justify-center p-3 [container-type:size]', fitPreview)} style={fitHeight(W / H, '1.5rem')}>
          <div ref={frame} className="relative touch-none overflow-hidden bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] select-none" style={{ aspectRatio: `${W} / ${H}`, width: `min(100cqw, ${W / H} * 100cqh)` }}>
            {/* The picture as it will come out: turned, then mirrored. */}
            <img
              src={src.url}
              alt={src.file.name}
              draggable={false}
              className="absolute top-1/2 left-1/2 max-w-none transition-transform duration-300 motion-reduce:transition-none"
              style={{ width: pct(src.w, W), height: pct(src.h, H), transform: `translate(-50%, -50%) scale(${flipH ? -1 : 1}, ${flipV ? -1 : 1}) rotate(${spin}deg)` }}
            />
            {/* The crop: everything outside it is dimmed. */}
            <div
              role="group"
              tabIndex={0}
              aria-label={`Crop, ${crop.w} × ${crop.h} pixels at ${crop.x}, ${crop.y}. Arrow keys move it.`}
              onPointerDown={(e) => startDrag('move', e)}
              onKeyDown={nudge}
              className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.55)] outline-none focus-visible:border-ring"
              style={{ left: pct(box.x, W), top: pct(box.y, H), width: pct(box.w, W), height: pct(box.h, H) }}
            >
              {/* Thirds, to line things up. */}
              <span aria-hidden className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33.2%,#fff8_33.3%,#fff8_33.5%,transparent_33.6%,transparent_66.5%,#fff8_66.6%,#fff8_66.8%,transparent_66.9%),linear-gradient(to_bottom,transparent_33.2%,#fff8_33.3%,#fff8_33.5%,transparent_33.6%,transparent_66.5%,#fff8_66.6%,#fff8_66.8%,transparent_66.9%)]" />
              {handles.map((h) => (
                <span
                  key={h}
                  aria-hidden
                  onPointerDown={(e) => startDrag(h, e)}
                  className={cn(
                    'absolute bg-white',
                    h.length === 2 ? 'size-3 border border-primary' : h === 'n' || h === 's' ? 'left-1/2 h-1.5 w-8 -translate-x-1/2' : 'top-1/2 h-8 w-1.5 -translate-y-1/2',
                    h.includes('n') && '-top-1.5',
                    h.includes('s') && '-bottom-1.5',
                    h.includes('w') && '-left-1.5',
                    h.includes('e') && '-right-1.5',
                    { n: 'cursor-ns-resize', s: 'cursor-ns-resize', e: 'cursor-ew-resize', w: 'cursor-ew-resize', ne: 'cursor-nesw-resize', sw: 'cursor-nesw-resize', nw: 'cursor-nwse-resize', se: 'cursor-nwse-resize', move: '' }[h],
                  )}
                />
              ))}
            </div>
          </div>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Crop">
            {crop.w} × {crop.h} px
          </Head>
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={ratioName} onValueChange={(v) => v && pickRatio(v as keyof typeof RATIOS)} aria-label="Shape">
            {Object.keys(RATIOS).map((name) => (
              <ToggleGroupItem key={name} value={name} className="flex-1 px-1 text-xs">
                {name === 'free' ? 'Free' : name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div className="flex items-center justify-between gap-2">
            <Toggle variant="outline" size="sm" pressed={tall} disabled={!ratio || ratioName === '1:1'} onPressedChange={(t) => pickRatio(ratioName, t)}>
              Stand it up
            </Toggle>
            <Button variant="ghost" size="sm" disabled={!cropped} onClick={() => (setRatioName('free'), setBox({ x: 0, y: 0, w: W, h: H }))}>
              Whole image
            </Button>
          </div>
          <FieldDescription className="text-xs">Drag the box or its edges. Arrow keys move it once it's selected.</FieldDescription>
        </section>

        <section className="space-y-3">
          <Head label="Turn & flip">{rotate ? `${rotate}°` : ''}</Head>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => turn(-90)}>
              <RotateCcwSquare />
              Turn left
            </Button>
            <Button variant="outline" size="sm" onClick={() => turn(90)}>
              <RotateCwSquare />
              Turn right
            </Button>
            <Toggle variant="outline" size="sm" pressed={flipH} onPressedChange={() => flip('h')}>
              <FlipHorizontal2 />
              Mirror
            </Toggle>
            <Toggle variant="outline" size="sm" pressed={flipV} onPressedChange={() => flip('v')}>
              <FlipVertical2 />
              Upside down
            </Toggle>
          </div>
        </section>

        <section className="space-y-3">
          <Head label="Save as" />
          <FieldGroup className="gap-3">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as Format)} aria-label="Format">
              <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
              <ToggleGroupItem value="jpeg" className="flex-1">JPG</ToggleGroupItem>
              <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
              <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
            </ToggleGroup>
            {lossy && (
              <Field className="gap-2">
                <div className="flex items-center justify-between">
                  <FieldLabel>Quality</FieldLabel>
                  <span className="text-sm text-muted-foreground tabular-nums">{draft ?? quality}</span>
                </div>
                <Slider min={1} max={100} step={1} value={[draft ?? quality]} onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => (setDraft(undefined), setQuality(v))} aria-label="Quality" />
              </Field>
            )}
          </FieldGroup>
          <UseIn disabled={busy} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={busy} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Saving…' : 'Download image'}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Saving…" />}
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
          <Button variant="outline" onClick={() => setSrc(null)}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
