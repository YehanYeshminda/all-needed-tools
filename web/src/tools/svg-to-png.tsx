import { Download, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { FadeImg } from '@/components/fade-img'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { SVGS as ACCEPT } from '@/lib/formats'

type Format = 'png' | 'jpeg' | 'webp'
type Result = { url: string; blob: Blob; w: number; h: number }

const WIDTHS = ['', '512', '1024', '2048', '4096'] // '' is the SVG's own size
const BACKGROUNDS = { '': 'See-through', '#ffffff': 'White', '#000000': 'Black' }
const EXT: Record<Format, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' }
const checkers = 'bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px]'

export default function SvgToPng() {
  const limits = useLimits()
  const [file, setFile] = useState<File | null>(null)
  const [width, setWidth] = useState('1024')
  const [background, setBackground] = useState<keyof typeof BACKGROUNDS>('')
  const [format, setFormat] = useState<Format>('png')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!file)
  useGSAP(() => void (result && stamp('[data-anim="download"]')), { dependencies: [result?.url], scope: root })
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])

  function open(files: File[]) {
    const svg = files.find((f) => accepts(ACCEPT, f))
    if (!svg) return toast.error('Choose an .svg file.')
    if (limits && svg.size > limits.image_bytes) return toast.error(`That file is ${formatBytes(svg.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    setFile(svg)
    setResult(null) // the last SVG's picture isn't this one's
    setError('')
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // Drawn again a moment after anything changes; a width being typed waits until it's a sensible number.
  const px = Number(width)
  const ok = !width || (Number.isInteger(px) && px >= 1 && px <= 16383)
  useEffect(() => {
    if (!file || !ok) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setSent(0)
      try {
        const params = new URLSearchParams({ background: format === 'jpeg' && !background ? '#ffffff' : background, format, ...(width ? { width } : {}) })
        const blob = await upload(`/api/image/svg?${params}`, file, { signal: ctrl.signal, onProgress: setSent })
        const url = URL.createObjectURL(blob)
        const img = new Image()
        img.src = url
        await img.decode()
        if (ctrl.signal.aborted) return URL.revokeObjectURL(url) // the settings changed meanwhile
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
  }, [file, width, background, format, ok])

  if (!file) return <Dropzone accept={ACCEPT} title="Drop an SVG here" hint="It comes back as a PNG, JPG or WebP picture, at any size, sharp at every one." onFiles={open} />

  const busy = sent !== null
  function save(hand: typeof saveAs) {
    if (!result) return
    hand(`${file!.name.replace(/\.svg$/i, '')}-${result.w}px.${EXT[format]}`, result.blob)
  }

  return (
    // Exactly a screen tall on wide screens: the picture on the left, its size and format on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label="Picture">
          <span className="min-w-0 truncate" title={file.name}>
            {file.name}
          </span>
          {result && <span className="shrink-0">{`${result.w} × ${result.h} · ${formatBytes(result.blob.size)}`}</span>}
        </Head>
        <div className={cn('relative flex items-center justify-center border-2 border-foreground p-3 [container-type:size]', fitPreview)} style={fitHeight(result ? result.w / result.h : 0, '1.75rem')}>
          {result && <FadeImg key={file.name} src={result.url} alt={`${file.name} as a picture`} className={cn('block max-h-full max-w-full object-contain transition-opacity', checkers, busy && 'opacity-70')} />}
          {busy && <UploadProgress sent={sent} working="Drawing…" className="absolute inset-x-4 bottom-4 bg-background p-3" />}
          {error && !busy && (
            <p role="alert" className="absolute inset-x-4 bottom-4 bg-background p-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Width">{width ? `${width} px` : 'Its own size'}</Head>
          <div className="grid grid-cols-5 gap-1">
            {WIDTHS.map((w) => (
              <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)} className={cn('border-2 px-1 py-1.5 font-mono text-xs', width === w ? 'border-foreground bg-(--cat) font-semibold text-(--cat-fg)' : 'border-foreground/15 hover:border-foreground')}>
                {w || 'Own'}
              </button>
            ))}
          </div>
          <Field className="gap-1.5">
            <FieldLabel htmlFor="width">Or type a width, in pixels</FieldLabel>
            <Input id="width" inputMode="numeric" placeholder="e.g. 1600" value={width} aria-invalid={!ok} onChange={(e) => setWidth(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <p className="text-xs text-muted-foreground">The height follows the SVG’s shape. An SVG is sharp at any size, so pick the one you need.</p>
        </section>

        <section className="space-y-3">
          <Head label="Background" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={background || 'none'} onValueChange={(v) => v && setBackground(v === 'none' ? '' : (v as keyof typeof BACKGROUNDS))} aria-label="Background">
            {Object.entries(BACKGROUNDS).map(([value, name]) => (
              <ToggleGroupItem key={name} value={value || 'none'} className="flex-1">
                {name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Head label="Save as" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as Format)} aria-label="Format">
            <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
            <ToggleGroupItem value="jpeg" className="flex-1">JPG</ToggleGroupItem>
            <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
          </ToggleGroup>
          {format === 'jpeg' && !background && <p className="text-xs text-muted-foreground">JPG can’t be see-through, so it goes on white.</p>}
          <UseIn disabled={!result || busy} onClick={() => save(passOn)}>
            <Button data-anim="download" className="w-full" disabled={!result || busy} onClick={() => save(saveAs)}>
              <Download />
              Download {EXT[format].toUpperCase()}
            </Button>
          </UseIn>
        </section>
        <p className="text-xs text-muted-foreground">Pictures linked from the SVG to other files or websites are left out; ones built into it are drawn. Text uses the server’s fonts, so convert text to paths for an exact match.</p>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="relative cursor-pointer">
              <Plus />
              Other SVG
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
          <Button variant="outline" onClick={() => (setFile(null), setResult(null))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
