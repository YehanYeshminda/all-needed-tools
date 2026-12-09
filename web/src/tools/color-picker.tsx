import { Check, Copy, Pipette, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, fitHeight, fitPreview, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Swatch = { hex: string; share: number }
// Chrome and Edge can pick a colour from anywhere on the screen.
type EyeDropperApi = { open: () => Promise<{ sRGBHex: string }> }
const EyeDropper = (window as unknown as { EyeDropper?: new () => EyeDropperApi }).EyeDropper

const rgbOf = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const hexOf = (rgb: number[]) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`

function hsl([r, g, b]: number[]) {
  const [rr, gg, bb] = [r / 255, g / 255, b / 255]
  const max = Math.max(rr, gg, bb)
  const min = Math.min(rr, gg, bb)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0, Math.round(l * 100)]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === rr ? ((gg - bb) / d) % 6 : max === gg ? (bb - rr) / d + 2 : (rr - gg) / d + 4
  return [Math.round((h * 60 + 360) % 360), Math.round(s * 100), Math.round(l * 100)]
}
function cmyk([r, g, b]: number[]) {
  const k = 1 - Math.max(r, g, b) / 255
  if (k === 1) return [0, 0, 0, 100]
  return [r, g, b].map((v) => Math.round(((1 - v / 255 - k) / (1 - k)) * 100)).concat(Math.round(k * 100))
}
/** WCAG contrast ratio between two colours, 1–21. */
function contrast(a: number[], b: number[]) {
  const lum = (rgb: number[]) => {
    const [r, g, bl] = rgb.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

export default function ColorPicker() {
  const limits = useLimits()
  const [color, setColor] = useState('#2b4eff')
  const [hover, setHover] = useState<string | null>(null)
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null)
  const [ratio, setRatio] = useState(0) // the picture's width over height, once it's loaded
  const [palette, setPalette] = useState<Swatch[] | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const [copied, setCopied] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const img = useRef<HTMLImageElement>(null)
  const sampler = useRef<CanvasRenderingContext2D | null>(null)
  useFitScreen(root, !!picture)
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url) }, [picture])

  const reads = useRef(0) // only the latest picture's colours count, if two are opened quickly
  async function open(files: File[]) {
    const file = files.find((f) => accepts(ACCEPT, f))
    if (!file) return toast.error('Open a picture: JPG, PNG, WebP or GIF.')
    if (limits && file.size > limits.image_bytes) return toast.error(`That picture is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    setPicture({ file, url: URL.createObjectURL(file) })
    setPalette(null)
    setSent(0)
    const n = ++reads.current
    try {
      const { colors } = JSON.parse(await (await upload('/api/image/palette?count=8', file, { onProgress: (s) => n === reads.current && setSent(s) })).text()) as { colors: Swatch[] }
      if (n !== reads.current) return
      setPalette(colors)
      if (colors[0]) setColor(colors[0].hex)
    } catch (e) {
      if (n === reads.current) toast.error((e as Error).message)
    } finally {
      if (n === reads.current) setSent(null)
    }
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  /** The colour of the picture's pixel under the pointer, read from a one-pixel copy. */
  function pixel(e: React.MouseEvent<HTMLImageElement>) {
    const el = img.current
    if (!el) return null
    const box = el.getBoundingClientRect()
    const x = Math.floor(((e.clientX - box.left) / box.width) * el.naturalWidth)
    const y = Math.floor(((e.clientY - box.top) / box.height) * el.naturalHeight)
    sampler.current ??= Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
    const ctx = sampler.current
    if (!ctx) return null
    ctx.clearRect(0, 0, 1, 1)
    ctx.drawImage(el, x, y, 1, 1, 0, 0, 1, 1)
    return hexOf([...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)])
  }

  function copy(text: string) {
    copyText(text).then(() => {
      setCopied(text)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  const rgb = rgbOf(color)
  const [h, s, l] = hsl(rgb)
  const [c, m, y, k] = cmyk(rgb)
  const onWhite = contrast(rgb, [255, 255, 255])
  const onBlack = contrast(rgb, [0, 0, 0])
  const ink = onWhite > onBlack ? '#ffffff' : '#000000'
  const formats: [string, string][] = [
    ['HEX', color.toUpperCase()],
    ['RGB', `rgb(${rgb.join(', ')})`],
    ['HSL', `hsl(${h}, ${s}%, ${l}%)`],
    ['CMYK', `${c}, ${m}, ${y}, ${k}`],
  ]

  return (
    // Exactly a screen tall on wide screens: a picture to pick from on the left, the colour in every format on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label={picture ? 'Click to pick' : 'Picture'}>
          {picture && (
            <>
              {hover && <span className="size-3.5 border border-foreground" style={{ background: hover }} />}
              <span className="tabular-nums">{hover?.toUpperCase() ?? 'Point at a colour'}</span>
            </>
          )}
        </Head>
        {picture ? (
          <div className={cn('flex items-center justify-center bg-muted/50 p-4', fitPreview)} style={fitHeight(ratio, '2rem')}>
            <img
              ref={img}
              src={picture.url}
              alt={picture.file.name}
              draggable={false}
              className="max-h-full max-w-full cursor-crosshair object-contain"
              onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
              onMouseMove={(e) => setHover(pixel(e))}
              onMouseLeave={() => setHover(null)}
              onClick={(e) => {
                const hex = pixel(e)
                if (hex) setColor(hex)
              }}
            />
          </div>
        ) : (
          <Dropzone accept={ACCEPT} title="Drop a picture to pick from" hint="Click anywhere on it to take that colour. Its main colours are found for you." onFiles={open} />
        )}
        {sent !== null && <UploadProgress sent={sent} working="Finding its main colours…" />}
        {palette && (
          <div className="space-y-1.5">
            <p className="font-mono text-xs text-muted-foreground uppercase">Main colours</p>
            {/* As wide as each colour is common in the picture. */}
            <div className="flex h-12 border-2 border-foreground">
              {palette.map((p) => (
                <button key={p.hex} type="button" title={`${p.hex.toUpperCase()} · ${Math.round(p.share * 100)}%`} aria-label={`Use ${p.hex}`} onClick={() => setColor(p.hex)} className={cn('h-full min-w-6 outline-offset-[-4px] transition-[flex-grow]', color === p.hex && 'outline-3 outline-foreground')} style={{ background: p.hex, flexGrow: p.share }} />
              ))}
            </div>
          </div>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Colour" />
          <label className="relative flex h-36 cursor-pointer items-end justify-between border-2 border-foreground p-3" style={{ background: color, color: ink }}>
            <span className={cn(display, 'text-4xl leading-none')}>{color.toUpperCase()}</span>
            <span className="font-mono text-[0.65rem] uppercase">Change</span>
            <input type="color" aria-label="Choose a colour" value={color} onChange={(e) => setColor(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
          </label>
          {EyeDropper && (
            <Button variant="outline" className="w-full" onClick={() => new EyeDropper().open().then((r) => setColor(r.sRGBHex.length === 7 ? r.sRGBHex : hexOf((r.sRGBHex.match(/\d+/g) ?? []).slice(0, 3).map(Number)))).catch(() => {})}>
              <Pipette />
              Pick from the screen
            </Button>
          )}
        </section>

        <section className="space-y-1">
          <Head label="Formats" />
          <dl className="divide-y">
            {formats.map(([name, value]) => (
              <div key={name} className="flex items-center gap-3 py-1.5">
                <dt className="w-12 font-mono text-xs text-muted-foreground">{name}</dt>
                <dd className="min-w-0 flex-1 truncate font-mono text-sm">{value}</dd>
                <Button variant="ghost" size="icon-xs" aria-label={`Copy ${name}`} onClick={() => copy(value)}>
                  {copied === value ? <Check /> : <Copy />}
                </Button>
              </div>
            ))}
          </dl>
        </section>

        <section className="space-y-2">
          <Head label="Text on it" />
          {[
            ['White text', '#ffffff', onWhite],
            ['Black text', '#000000', onBlack],
          ].map(([label, fg, ratio]) => (
            <div key={label as string} className="flex items-center justify-between gap-3 px-3 py-2 text-sm" style={{ background: color, color: fg as string }}>
              <span>{label}</span>
              <span className="font-mono text-xs">
                {(ratio as number).toFixed(1)}:1 {(ratio as number) >= 4.5 ? '· readable' : (ratio as number) >= 3 ? '· big text only' : '· hard to read'}
              </span>
            </div>
          ))}
        </section>

        {picture && (
          <div className="mt-auto grid grid-cols-2 gap-2">
            <Button variant="outline" asChild>
              <label className="cursor-pointer">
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
            <Button variant="outline" onClick={() => (setPicture(null), setPalette(null))}>
              <RotateCcw />
              Start over
            </Button>
          </div>
        )}
      </aside>
    </div>
  )
}
