import { ChevronLeft, ChevronRight, Download, Eraser, ImageUp, Plus, RotateCcw } from 'lucide-react'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { PageStrip, PdfStart, useOpenPdf } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES, PDFS as ACCEPT } from '@/lib/formats'

/** The signature as it goes on the page: trimmed to its ink by the server, paper taken away. */
type Signature = { blob: Blob; url: string; ratio: number }
/** Where it goes: its top-left corner and width, as shares of the page as it shows. */
type Spot = { x: number; y: number; w: number }
type Mode = 'draw' | 'picture'

const INKS = { '#111111': 'Black', '#1f3fbf': 'Blue' }
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi))

export default function SignPdf() {
  const limits = useLimits()
  const { doc, setDoc, reading, error, open } = useOpenPdf('signed')
  const [shown, setShown] = useState(0) // the page in view, from 0
  const [sharp, setSharp] = useState<{ file: File; page: number; url: string } | null>(null) // that page drawn large enough to read
  const [mode, setMode] = useState<Mode>('draw')
  const [ink, setInk] = useState<keyof typeof INKS>('#111111')
  const [drawn, setDrawn] = useState(false)
  const [sig, setSig] = useState<Signature | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [spot, setSpot] = useState<Spot>({ x: 0.55, y: 0.78, w: 0.3 })
  const [every, setEvery] = useState(false)
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const pad = useRef<HTMLCanvasElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useFitScreen(root, !!doc)
  useEffect(() => () => { if (sig) URL.revokeObjectURL(sig.url) }, [sig])
  useEffect(() => () => { if (sharp) URL.revokeObjectURL(sharp.url) }, [sharp])

  const count = doc?.pages.length ?? 0
  const page = Math.min(shown, Math.max(count - 1, 0))
  // The page in view, drawn sharp enough to see where the signature goes; the small picture shows until it's here.
  useEffect(() => {
    if (!doc) return
    const ctrl = new AbortController()
    upload(`/api/pdf/images?${new URLSearchParams({ pages: String(page + 1), format: 'webp', dpi: '110', quality: '80' })}`, doc.file, { signal: ctrl.signal })
      .then((blob) => setSharp({ file: doc.file, page, url: URL.createObjectURL(blob) }))
      .catch(() => {}) // the small picture stays
    return () => ctrl.abort()
  }, [doc, page])

  // The pad draws at the screen's sharpness.
  useEffect(() => {
    const c = pad.current
    if (!c || mode !== 'draw') return
    const scale = window.devicePixelRatio || 1
    c.width = c.clientWidth * scale
    c.height = c.clientHeight * scale
    setDrawn(false)
  }, [mode, doc])

  /** Sends a signature picture to be trimmed and freed of its paper, then shows it on the page. */
  async function prepare(file: Blob) {
    setPreparing(true)
    try {
      const blob = await upload('/api/pdf/signature', file)
      const url = URL.createObjectURL(blob)
      const img = new Image()
      img.src = url
      await img.decode()
      setSig({ blob, url, ratio: img.naturalHeight / img.naturalWidth })
    } catch (e) {
      if (!isAbort(e)) toast.error((e as Error).message)
    } finally {
      setPreparing(false)
    }
  }

  function stroke(e: PointerEvent<HTMLCanvasElement>) {
    const c = pad.current
    const ctx = c?.getContext('2d')
    if (!c || !ctx || e.button !== 0) return
    e.preventDefault()
    const rect = c.getBoundingClientRect()
    const scale = c.width / rect.width
    const at = (m: { clientX: number; clientY: number }) => [(m.clientX - rect.left) * scale, (m.clientY - rect.top) * scale] as const
    Object.assign(ctx, { strokeStyle: ink, lineWidth: 2.5 * scale, lineCap: 'round', lineJoin: 'round' })
    let [px, py] = at(e)
    ctx.beginPath()
    ctx.arc(px, py, 1.25 * scale, 0, Math.PI * 2)
    ctx.fillStyle = ink
    ctx.fill()
    const move = (m: globalThis.PointerEvent) => {
      const [x, y] = at(m)
      ctx.beginPath()
      ctx.moveTo(px, py)
      ctx.lineTo(x, y)
      ctx.stroke()
      ;[px, py] = [x, y]
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDrawn(true)
      c.toBlob((b) => b && prepare(b), 'image/png')
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  function wipe() {
    const c = pad.current
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    setDrawn(false)
    setSig(null)
  }
  function pick(files: File[]) {
    const file = files.find((f) => accepts(IMAGES, f))
    if (!file) return toast.error('Choose a JPG, PNG, WebP or GIF picture of your signature.')
    if (limits && file.size > limits.image_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    prepare(file)
  }

  if (!doc) return <PdfStart reading={reading} error={error} hint="Then draw your signature, or add a picture of it, and put it where it goes." onFiles={open} />

  const [pw, ph] = doc.pages[page]
  const h = sig ? (spot.w * sig.ratio * pw) / ph : 0 // the signature's height, as a share of the page's
  const where = { x: clamp(spot.x, 0, 1 - spot.w), y: clamp(spot.y, 0, 1 - h) }
  const busy = sent !== null
  // Only this PDF's page: another PDF opened since keeps its small picture until its own is drawn.
  const picture = sharp?.file === doc.file && sharp.page === page ? sharp.url : doc.thumbs[page]

  // Dragging the signature moves it; its corner sizes it. Both stay on the page.
  function grab(how: 'move' | 'size', e: PointerEvent) {
    const rect = sheet.current?.getBoundingClientRect()
    if (!rect || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const [sx, sy, start] = [e.clientX, e.clientY, { ...spot, ...where }]
    const move = (m: globalThis.PointerEvent) => {
      const [dx, dy] = [(m.clientX - sx) / rect.width, (m.clientY - sy) / rect.height]
      setSpot(how === 'move' ? { ...start, x: start.x + dx, y: start.y + dy } : { ...start, w: clamp(start.w + dx, 0.05, 1 - start.x) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const run = contextSafe(async (hand: typeof saveAs) => {
    if (!sig) return
    setSent(0)
    try {
      const form = new FormData()
      form.append('pdf', doc.file, doc.file.name)
      form.append('signature', sig.blob, 'signature.png')
      const params = new URLSearchParams({ pages: every ? '1-' : String(page + 1), x: String(where.x), y: String(where.y), width: String(spot.w) })
      const blob = await upload(`/api/pdf/sign?${params}`, form, { onProgress: setSent })
      await hand(`${doc.file.name.replace(/\.pdf$/i, '')}-signed.pdf`, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  const pct = (v: number) => `${v * 100}%`

  return (
    // Exactly a screen tall on wide screens: the page with the signature on it on the left, the signature itself on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="@container flex min-h-0 flex-col gap-3">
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
        <div className="flex min-h-0 flex-1 gap-5">
          <PageStrip doc={doc} page={page} onPick={setShown} />
          {/* A size container, so the page is as big as fits, in its own shape. */}
          <div className={cn('flex w-full min-w-0 items-center justify-center [container-type:size]', fitPreview)} style={fitHeight(pw / ph)}>
            <div ref={sheet} className="relative bg-white shadow-md select-none" style={{ aspectRatio: `${pw} / ${ph}`, width: `min(100cqw, ${pw / ph} * 100cqh)` }}>
              {picture && <img src={picture} alt={`Page ${page + 1}`} draggable={false} className="absolute inset-0 size-full" />}
              {sig && (
                <div
                  role="group"
                  tabIndex={0}
                  aria-label="Your signature. Drag it to move it, its corner to size it."
                  onPointerDown={(e) => grab('move', e)}
                  className="absolute cursor-move touch-none outline-2 outline-offset-2 outline-primary"
                  style={{ left: pct(where.x), top: pct(where.y), width: pct(spot.w), height: pct(h) }}
                >
                  <img src={sig.url} alt="" draggable={false} className="size-full" />
                  <span aria-hidden onPointerDown={(e) => grab('size', e)} className="absolute -right-2 -bottom-2 size-3 cursor-nwse-resize border-2 border-primary bg-white" />
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Signature">{preparing ? 'Getting it ready…' : sig ? 'Drag it into place' : ''}</Head>
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={mode} onValueChange={(v) => v && (setMode(v as Mode), setSig(null))} aria-label="How to add it">
            <ToggleGroupItem value="draw" className="flex-1">Draw it</ToggleGroupItem>
            <ToggleGroupItem value="picture" className="flex-1">Picture of it</ToggleGroupItem>
          </ToggleGroup>
          {mode === 'draw' ? (
            <>
              <div className="relative">
                <canvas ref={pad} onPointerDown={stroke} aria-label="Draw your signature here" className="block h-32 w-full cursor-crosshair touch-none rounded-lg border border-input bg-white" />
                {!drawn && <p className={"pointer-events-none absolute inset-0 grid place-items-center text-lg text-black/45"}>Sign here</p>}
                <span aria-hidden className="pointer-events-none absolute inset-x-4 bottom-7 border-b border-dashed border-black/30" />
              </div>
              <div className="flex items-center gap-1.5">
                {Object.entries(INKS).map(([value, name]) => (
                  <button key={value} type="button" aria-pressed={ink === value} aria-label={`${name} ink`} title={name} onClick={() => setInk(value as keyof typeof INKS)} className={cn('size-6 rounded-full border border-input', ink === value && 'ring-2 ring-foreground ring-offset-2 ring-offset-background')} style={{ background: value }} />
                ))}
                <Button variant="ghost" size="sm" className="ml-auto" disabled={!drawn} onClick={wipe}>
                  <Eraser />
                  Clear
                </Button>
              </div>
            </>
          ) : (
            <>
              <Button variant="outline" className="w-full" asChild>
                <label className="relative cursor-pointer">
                  <ImageUp />
                  {sig ? 'Another picture' : 'Choose a picture'}
                  <input
                    type="file"
                    accept={IMAGES}
                    className="sr-only"
                    onChange={(e) => {
                      pick([...(e.target.files ?? [])])
                      e.target.value = ''
                    }}
                  />
                </label>
              </Button>
              <p className="text-xs text-muted-foreground">A photo or scan of it on white paper works: the paper is taken away and only the ink goes on the page.</p>
            </>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Put it on" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={every ? 'every' : 'this'} onValueChange={(v) => v && setEvery(v === 'every')} aria-label="Which pages">
            <ToggleGroupItem value="this" className="flex-1">Page {page + 1}</ToggleGroupItem>
            <ToggleGroupItem value="every" className="flex-1">Every page</ToggleGroupItem>
          </ToggleGroup>
          <UseIn disabled={!sig || busy || preparing} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={!sig || busy || preparing} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Signing…' : 'Download signed PDF'}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Signing…" />}
          <p className="text-xs text-muted-foreground">This puts a picture of your signature on the page, like signing a printout. It isn’t a certified digital signature.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="relative cursor-pointer">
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
          <Button variant="outline" onClick={() => (setDoc(null), setShown(0), setSig(null))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
