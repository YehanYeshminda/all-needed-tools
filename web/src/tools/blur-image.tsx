import { Download, Eraser, Plus, RotateCcw, X } from 'lucide-react'
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { dropping, fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { FadeImg } from '@/components/fade-img'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { noteMoving } from '@/lib/files'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Source = { file: File; url: string; w: number; h: number }
/** A part to hide, in pixels of the picture. */
type Box = { id: string; x: number; y: number; w: number; h: number }
type Style = 'pixelate' | 'blur' | 'black'
/** `key` is the boxes and settings it was made with. */
type Result = { url: string; blob: Blob; key: string }

const STYLE_HINT: Record<Style, string> = {
  pixelate: 'Big squares of colour. Pixelated text can sometimes be guessed back: use black for passwords and card numbers.',
  blur: 'Soft and smooth, for faces and backgrounds. Blurred text can sometimes be guessed back: use black for anything secret.',
  black: 'A solid black bar. Nothing under it can be read back.',
}
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi)

export default function BlurImage() {
  const limits = useLimits()
  const [src, setSrc] = useState<Source | null>(null)
  const [boxes, setBoxes] = useState<Box[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [style, setStyle] = useState<Style>('pixelate')
  const [strength, setStrength] = useState(30)
  const [draft, setDraft] = useState<number>() // the slider while it's dragged
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!src)
  useGSAP(() => void (result && stamp('[data-anim="download"]')), { dependencies: [result?.url], scope: root })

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
    setBoxes([])
    setSelected(null)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useEffect(() => () => { if (src) URL.revokeObjectURL(src.url) }, [src])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])

  // The boxes as the server takes them; hidden again a moment after they stop changing (not while one is being dragged).
  const spec = boxes.map((b) => [b.x, b.y, b.w, b.h].map((v) => Math.max(Math.round(v), 0)).join(',')).join(';')
  const key = [spec, style, strength].join('|')
  useEffect(() => {
    if (!src || !spec) return setResult(null)
    if (dragging) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setSent(0)
      try {
        const blob = await upload(`/api/image/blur?${new URLSearchParams({ boxes: spec, style, strength: String(strength) })}`, src.file, { signal: ctrl.signal, onProgress: setSent })
        setResult({ url: URL.createObjectURL(blob), blob, key })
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
  }, [src, spec, style, strength, dragging])

  if (!src) return <Dropzone accept={ACCEPT} title="Drop a picture here" hint="Then drag boxes over faces, names or numbers to pixelate, blur or black them out." onFiles={open} />

  const { w: W, h: H } = src
  const busy = sent !== null

  // Follows the pointer until it's let go; `at` gets the change since it went down, in picture pixels.
  function follow(e: PointerEvent, at: (dx: number, dy: number, scale: number) => void, done?: () => void) {
    const rect = frame.current?.getBoundingClientRect()
    if (!rect) return
    e.preventDefault()
    e.stopPropagation()
    const scale = W / rect.width
    const [sx, sy] = [e.clientX, e.clientY]
    const onMove = (m: globalThis.PointerEvent) => at((m.clientX - sx) * scale, (m.clientY - sy) * scale, scale)
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setDragging(false)
      done?.()
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    setDragging(true)
  }
  // Dragging on the picture draws a new box; one too small to mean anything is dropped when let go.
  function draw(e: PointerEvent) {
    const rect = frame.current?.getBoundingClientRect()
    if (!rect || e.button !== 0) return
    const scale = W / rect.width
    const [x0, y0] = [clamp((e.clientX - rect.left) * scale, 0, W), clamp((e.clientY - rect.top) * scale, 0, H)]
    const id = crypto.randomUUID()
    setBoxes((b) => [...b, { id, x: x0, y: y0, w: 0, h: 0 }])
    setSelected(id)
    let small = 0
    follow(
      e,
      (dx, dy, s) => {
        const [x1, y1] = [clamp(x0 + dx, 0, W), clamp(y0 + dy, 0, H)]
        small = 6 * s
        setBoxes((b) => b.map((o) => (o.id === id ? { id, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) } : o)))
      },
      () => setBoxes((b) => b.filter((o) => o.id !== id || (o.w > small && o.h > small && small > 0))),
    )
  }
  function grab(box: Box, how: 'move' | 'size', e: PointerEvent) {
    if (e.button !== 0) return
    setSelected(box.id)
    follow(e, (dx, dy, s) => {
      const next = how === 'move' ? { x: clamp(box.x + dx, 0, W - box.w), y: clamp(box.y + dy, 0, H - box.h) } : { w: clamp(box.w + dx, 12 * s, W - box.x), h: clamp(box.h + dy, 12 * s, H - box.y) }
      setBoxes((b) => b.map((o) => (o.id === box.id ? { ...o, ...next } : o)))
    })
  }
  const remove = (id: string) => setBoxes((b) => b.filter((o) => o.id !== id))
  // Arrow keys move the chosen box, 1% of the picture at a time (10% with shift); Delete takes it away.
  function keys(box: Box, e: KeyboardEvent) {
    if (e.key === 'Delete' || e.key === 'Backspace') return (e.preventDefault(), remove(box.id))
    const step = e.shiftKey ? 0.1 : 0.01
    const d = { ArrowLeft: [-W * step, 0], ArrowRight: [W * step, 0], ArrowUp: [0, -H * step], ArrowDown: [0, H * step] }[e.key]
    if (!d) return
    e.preventDefault()
    setBoxes((b) => b.map((o) => (o.id === box.id ? { ...o, x: clamp(o.x + d[0], 0, W - o.w), y: clamp(o.y + d[1], 0, H - o.h) } : o)))
  }

  function save(hand: typeof saveAs) {
    if (!result) return
    hand(`${src!.file.name.replace(/\.[^.]+$/, '')}-hidden.${EXT[result.blob.type] ?? 'png'}`, result.blob)
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`

  return (
    // Exactly a screen tall on wide screens: the picture with its boxes on the left, how they're hidden on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label="Picture">
          <span className="min-w-0 truncate" title={src.file.name}>
            {src.file.name}
          </span>
          <span className="shrink-0">
            {W} × {H}
          </span>
        </Head>
        <div className={cn('relative flex items-center justify-center p-3 [container-type:size]', fitPreview)} style={fitHeight(W / H, '1.5rem')}>
          <div ref={frame} onPointerDown={draw} className="relative cursor-crosshair touch-none bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] select-none" style={{ aspectRatio: `${W} / ${H}`, width: `min(100cqw, ${W / H} * 100cqh)` }}>
            {/* The picture as it comes out once there are boxes; the original until then. */}
            <FadeImg src={result?.url ?? src.url} alt={src.file.name} draggable={false} className={cn('absolute inset-0 size-full transition-opacity', busy && 'opacity-80')} />
            {boxes.map((b, i) => (
              <div
                key={b.id}
                role="group"
                tabIndex={0}
                aria-label={`Box ${i + 1}, ${Math.round(b.w)} × ${Math.round(b.h)} pixels. Arrow keys move it, Delete takes it away.`}
                onPointerDown={(e) => grab(b, 'move', e)}
                onFocus={() => setSelected(b.id)}
                onKeyDown={(e) => keys(b, e)}
                className={cn('absolute cursor-move border-2 border-dashed outline-none', selected === b.id ? 'border-ring bg-ring/10' : 'border-white shadow-[0_0_0_1px_rgb(0_0_0/0.6)]')}
                style={{ left: pct(b.x, W), top: pct(b.y, H), width: pct(b.w, W), height: pct(b.h, H) }}
              >
                <button
                  type="button"
                  aria-label={`Remove box ${i + 1}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => remove(b.id)}
                  className="absolute -top-3 -right-3 grid size-6 place-items-center rounded-full bg-foreground text-background hover:bg-destructive [&_svg]:size-3.5"
                >
                  <X />
                </button>
                <span aria-hidden onPointerDown={(e) => grab(b, 'size', e)} className="absolute -right-1.5 -bottom-1.5 size-3 cursor-nwse-resize border border-primary bg-white" />
              </div>
            ))}
          </div>
          {busy && <UploadProgress sent={sent} working="Hiding…" className="absolute inset-x-3 bottom-3 rounded-lg border bg-background p-2.5 shadow-md" />}
          {error && !busy && (
            <p role="alert" className="absolute inset-x-4 bottom-4 bg-background p-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label={`Boxes · ${boxes.length}`}>
            <Button variant="ghost" size="xs" disabled={!boxes.length} onClick={() => setBoxes([])}>
              <Eraser />
              Clear
            </Button>
          </Head>
          {boxes.length ? (
            <p className="text-xs text-muted-foreground">Drag a box to move it, its corner to size it. Draw more anywhere on the picture.</p>
          ) : (
            <p className={"text-sm"}>Drag over what to hide</p>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Hide with" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={style} onValueChange={(v) => v && setStyle(v as Style)} aria-label="Hide with">
            <ToggleGroupItem value="pixelate" className="flex-1">Pixelate</ToggleGroupItem>
            <ToggleGroupItem value="blur" className="flex-1">Blur</ToggleGroupItem>
            <ToggleGroupItem value="black" className="flex-1">Black</ToggleGroupItem>
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">{STYLE_HINT[style]}</p>
          {style !== 'black' && (
            <Field className="gap-2">
              <div className="flex items-center justify-between">
                <FieldLabel>Strength</FieldLabel>
                <span className="text-sm text-muted-foreground tabular-nums">{draft ?? strength}</span>
              </div>
              <Slider min={5} max={100} step={1} value={[draft ?? strength]} onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => (setDraft(undefined), setStrength(v))} aria-label="Strength" />
            </Field>
          )}
        </section>

        <section className="space-y-3">
          {/* Only the picture made from the boxes as they are now: one from before a box moved could leave a face showing. */}
          <UseIn disabled={!result || busy || result.key !== key} onClick={() => save(passOn)}>
            <Button data-anim="download" className="w-full" disabled={!result || busy || result.key !== key} onClick={() => save(saveAs)}>
              <Download />
              Download picture
            </Button>
          </UseIn>
          <p className="text-xs text-muted-foreground">Saved without its camera details and location, in the same format.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="relative cursor-pointer">
              <Plus />
              Other picture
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
