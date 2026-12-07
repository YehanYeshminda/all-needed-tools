import { Download, ImagePlus, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { gsap, useGSAP } from '@/lib/gsap'
import { formatBytes } from '@/lib/utils'

const MAX_UPLOAD = 25 * 1024 * 1024 // matches the server's limit
const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const WIDTHS = ['3840', '2560', '1920', '1280', '800']

type Result = { url: string; size: number; ext: string }

export default function ImageCompressor() {
  const [file, setFile] = useState<File | null>(null)
  const [originalUrl, setOriginalUrl] = useState('')
  const [format, setFormat] = useState('same')
  const [quality, setQuality] = useState(75)
  const [qualityDraft, setQualityDraft] = useState(75)
  const [maxWidth, setMaxWidth] = useState('original')
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  function pick(f: File) {
    if (f.size > MAX_UPLOAD) return toast.error(`That file is ${formatBytes(f.size)}. The limit is 25 MB.`)
    setFile(f)
    setOriginalUrl(URL.createObjectURL(f))
    setResult(null)
    setError('')
  }

  // Re-compress whenever the file or a setting changes; abort requests that went stale.
  useEffect(() => {
    if (!file) return
    const ctrl = new AbortController()
    const params = new URLSearchParams({ quality: String(quality) })
    if (format !== 'same') params.set('format', format)
    if (maxWidth !== 'original') params.set('max_width', maxWidth)
    setBusy(true)
    fetch(`/api/image/compress?${params}`, { method: 'POST', body: file, signal: ctrl.signal })
      .then(async (res) => {
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: `Server error ${res.status}` }))
          setError(err.error)
          setResult(null)
          return
        }
        const blob = await res.blob()
        setResult({ url: URL.createObjectURL(blob), size: blob.size, ext: EXT[blob.type] ?? 'img' })
        setError('')
      })
      .catch(() => { if (!ctrl.signal.aborted) setError("Couldn't reach the server. Try again.") })
      .finally(() => { if (!ctrl.signal.aborted) setBusy(false) })
    return () => ctrl.abort()
  }, [file, format, quality, maxWidth])

  useEffect(() => () => { if (originalUrl) URL.revokeObjectURL(originalUrl) }, [originalUrl])
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url) }, [result])

  const root = useRef<HTMLDivElement>(null)
  // Settings and preview slide in once a file is picked.
  useGSAP(
    () => {
      if (file) gsap.from('[data-anim="panel"]', { y: 24, autoAlpha: 0, stagger: 0.1, duration: 0.55 })
    },
    { dependencies: [!!file], scope: root },
  )
  // Each new result: the savings badge and download button pop.
  useGSAP(
    () => {
      if (!result) return
      gsap.fromTo('[data-anim="saved"]', { scale: 0.5, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.5)' })
      gsap.fromTo('[data-anim="download"]', { scale: 0.92 }, { scale: 1, duration: 0.5, ease: 'back.out(3)' })
    },
    { dependencies: [result?.url], scope: root },
  )

  if (!file) {
    return (
      <Dropzone
        accept="image/jpeg,image/png,image/webp,image/gif"
        title="Drop an image here, or click to choose"
        hint="JPEG, PNG, WebP or GIF, up to 25 MB"
        onFiles={([f]) => pick(f)}
      />
    )
  }

  const outIsPng = format === 'png' || (format === 'same' && /png|gif/.test(file.type))
  const saved = result ? Math.round((1 - result.size / file.size) * 100) : 0
  const downloadName = result ? `${file.name.replace(/\.[^.]+$/, '')}-compressed.${result.ext}` : ''

  return (
    <div ref={root} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card data-anim="panel">
        <CardContent className="space-y-4">
          <div className="relative">
            {result ? <Compare before={originalUrl} after={result.url} /> : <img src={originalUrl} alt="Original" className="w-full rounded-lg" />}
            {busy && (
              <div className="absolute inset-0 flex animate-in items-center justify-center rounded-lg bg-background/50 fade-in duration-200">
                <span className="flex items-center gap-2 rounded-full bg-background px-3 py-1.5 text-sm shadow">
                  <LoaderCircle className="size-4 animate-spin" />
                  Compressing…
                </span>
              </div>
            )}
          </div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="grid grid-cols-3 gap-3">
            <Stat label="Original" value={<CountUp value={file.size} format={formatBytes} />} />
            <Stat label="Compressed" value={result ? <CountUp value={result.size} format={formatBytes} /> : '—'} />
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Saved</p>
              {result && saved > 0 ? (
                <Badge data-anim="saved" className="mt-1 bg-emerald-600 text-white">
                  <CountUp value={saved} format={(n) => `${Math.round(n)}% smaller`} />
                </Badge>
              ) : (
                <p className="mt-1 text-sm">{result ? 'Already optimized' : '—'}</p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card data-anim="panel" className="h-fit">
        <CardHeader>
          <CardTitle>Settings</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <FieldGroup>
            <Field>
              <FieldLabel>Output format</FieldLabel>
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v)}>
                <ToggleGroupItem value="same" className="flex-1">Same</ToggleGroupItem>
                <ToggleGroupItem value="jpeg" className="flex-1">JPEG</ToggleGroupItem>
                <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
                <ToggleGroupItem value="webp" className="flex-1">WebP</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription>WebP is usually the smallest. PNG is lossless.</FieldDescription>
            </Field>
            {!outIsPng && (
              <Field>
                <div className="flex items-center justify-between">
                  <FieldLabel>Quality</FieldLabel>
                  <span className="text-sm tabular-nums text-muted-foreground">{qualityDraft}</span>
                </div>
                <Slider
                  min={1}
                  max={100}
                  step={1}
                  value={[qualityDraft]}
                  onValueChange={([v]) => setQualityDraft(v)}
                  onValueCommit={([v]) => setQuality(v)}
                  aria-label="Quality"
                />
                <FieldDescription>70–80 looks the same as the original for most photos.</FieldDescription>
              </Field>
            )}
            <Field>
              <FieldLabel htmlFor="max-width">Max width</FieldLabel>
              <Select value={maxWidth} onValueChange={setMaxWidth}>
                <SelectTrigger id="max-width" className="w-full">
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
          <div className="space-y-2">
            {result ? (
              <Button data-anim="download" className="w-full" asChild>
                <a href={result.url} download={downloadName}>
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
            <Button variant="outline" className="w-full" onClick={() => setFile(null)}>
              <ImagePlus />
              Choose another image
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/50 p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-sm font-medium tabular-nums">{value}</p>
    </div>
  )
}

/** Drag the divider to compare: original on the left, compressed on the right. */
function Compare({ before, after }: { before: string; after: string }) {
  const [pos, setPos] = useState(50)
  const hint = useRef<ReturnType<typeof gsap.timeline>>(null)
  useGSAP(() => {
    const p = { v: 50 }
    hint.current = gsap
      .timeline({ delay: 0.5, defaults: { ease: 'power2.inOut' }, onUpdate: () => setPos(Math.round(p.v * 10) / 10) })
      .to(p, { v: 28, duration: 0.6 })
      .to(p, { v: 72, duration: 0.9 })
      .to(p, { v: 50, duration: 0.6 })
  })
  const tag = 'pointer-events-none absolute top-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white'
  return (
    <div className="relative overflow-hidden rounded-lg bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px] select-none">
      <img src={after} alt="Compressed" className="block w-full" draggable={false} />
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
