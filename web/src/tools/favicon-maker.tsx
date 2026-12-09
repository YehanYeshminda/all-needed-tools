import { Check, Copy, Download, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Shape = 'square' | 'rounded' | 'circle'

const SNIPPET = `<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">`
const checkers = 'bg-[repeating-conic-gradient(#8883_0_25%,transparent_0_50%)] bg-size-[10px_10px]'

export default function FaviconMaker() {
  const limits = useLimits()
  const [logo, setLogo] = useState<{ file: File; url: string } | null>(null)
  const [padding, setPadding] = useState(8)
  const [clear, setClear] = useState(true) // see-through behind the logo
  const [background, setBackground] = useState('#ffffff')
  const [shape, setShape] = useState<Shape>('square')
  const [sent, setSent] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useFitScreen(root, !!logo)
  useEffect(() => () => { if (logo) URL.revokeObjectURL(logo.url) }, [logo])

  function open(files: File[]) {
    const file = files.find((f) => accepts(ACCEPT, f))
    if (!file) return toast.error('Open a picture: PNG, JPG, WebP or GIF.')
    if (limits && file.size > limits.image_bytes) return toast.error(`That picture is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    setLogo({ file, url: URL.createObjectURL(file) })
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  if (!logo) return <Dropzone accept={ACCEPT} title="Drop your logo here" hint="A square PNG with a see-through background works best. It becomes every icon size browsers and phones ask for." onFiles={open} />

  const download = contextSafe(async () => {
    setSent(0)
    try {
      const params = new URLSearchParams({ padding: String(padding / 100), background: clear ? '' : background, shape })
      const url = URL.createObjectURL(await upload(`/api/image/favicon?${params}`, logo.file, { onProgress: setSent }))
      Object.assign(document.createElement('a'), { href: url, download: 'favicons.zip' }).click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })
  function copy() {
    copyText(SNIPPET).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  // The icon as it will come out, drawn by the browser: the server makes the real files the same way.
  const icon = (size: number, opts: { shape?: Shape; solid?: boolean } = {}) => {
    const s = opts.shape ?? shape
    const style: CSSProperties = {
      width: size,
      height: size,
      padding: (size * padding) / 100,
      background: clear && !opts.solid ? undefined : clear ? '#ffffff' : background,
      borderRadius: s === 'circle' ? '50%' : s === 'rounded' ? '22%' : 0,
    }
    return (
      <span className="block shrink-0 overflow-hidden" style={style}>
        <img src={logo.url} alt="" className="size-full object-contain" />
      </span>
    )
  }

  return (
    // Exactly a screen tall on wide screens: the icon where people will see it on the left, the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-6 lg:overflow-y-auto">
        <Head label="In a browser tab">
          <span className="min-w-0 truncate" title={logo.file.name}>
            {logo.file.name}
          </span>
        </Head>
        {/* The same tab on a light and a dark browser. */}
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            ['bg-[#dee1e6]', 'bg-white text-[#1f1f1f]'],
            ['bg-[#1f1f1f]', 'bg-[#3c3c3c] text-[#e8e8e8]'],
          ].map(([bar, tab]) => (
            <div key={bar} className={cn('flex items-end gap-1 border-2 border-foreground px-3 pt-3', bar)}>
              <div className={cn('flex w-56 items-center gap-2 rounded-t-lg px-3 py-2 text-sm', tab)}>
                {icon(16)}
                <span className="truncate">Your website</span>
                <span className="ml-auto opacity-60">×</span>
              </div>
            </div>
          ))}
        </div>

        <Head label="On a phone's home screen" />
        <div className="flex flex-wrap items-end gap-8 bg-[linear-gradient(135deg,#2b4eff,#19c37d)] p-6">
          <figure className="flex flex-col items-center gap-1.5 text-xs text-white">
            {icon(60, { shape: 'rounded', solid: true })}
            iPhone
          </figure>
          <figure className="flex flex-col items-center gap-1.5 text-xs text-white">
            {icon(60, { shape: 'circle' })}
            Android
          </figure>
        </div>

        <Head label="Every size" />
        <div className={cn('flex flex-wrap items-end gap-6 p-4', checkers)}>
          {[16, 32, 48, 96, 192].map((size) => (
            <figure key={size} className="flex flex-col items-center gap-1.5 font-mono text-[0.65rem] text-muted-foreground">
              {icon(size)}
              {size}px
            </figure>
          ))}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Icon" />
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel>Space around the logo</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{padding}%</span>
            </div>
            <Slider min={0} max={30} step={1} value={[padding]} onValueChange={([v]) => setPadding(v)} aria-label="Space around the logo" />
          </Field>
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={shape} onValueChange={(v) => v && setShape(v as Shape)} aria-label="Shape">
              <ToggleGroupItem value="square" className="flex-1">Square</ToggleGroupItem>
              <ToggleGroupItem value="rounded" className="flex-1">Rounded</ToggleGroupItem>
              <ToggleGroupItem value="circle" className="flex-1">Circle</ToggleGroupItem>
            </ToggleGroup>
          </Field>
          <Field className="gap-1.5">
            <div className="flex items-center gap-2">
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="flex-1" value={clear ? 'clear' : 'fill'} onValueChange={(v) => v && setClear(v === 'clear')} aria-label="Background">
                <ToggleGroupItem value="clear" className="flex-1">See-through</ToggleGroupItem>
                <ToggleGroupItem value="fill" className="flex-1">Colour</ToggleGroupItem>
              </ToggleGroup>
              <input type="color" aria-label="Background colour" value={background} onChange={(e) => (setBackground(e.target.value), setClear(false))} className="h-8 w-10 cursor-pointer border border-input bg-background p-0.5" />
            </div>
            <FieldDescription className="text-xs">iPhones always get a solid background{clear ? ' (white)' : ''}: they show see-through parts as black.</FieldDescription>
          </Field>
        </section>

        <section className="space-y-3">
          <Button data-anim="download" className="w-full" disabled={sent !== null} onClick={download}>
            <Download />
            {sent !== null ? 'Making the icons…' : 'Download favicons (ZIP)'}
          </Button>
          {sent !== null && <UploadProgress sent={sent} working="Making the icons…" />}
          <p className="text-xs text-muted-foreground">favicon.ico, PNGs at 16, 32, 180, 192 and 512 px, and site.webmanifest. Put them in your site’s root folder, and this in its &lt;head&gt;:</p>
          <div className="relative">
            <pre className="overflow-x-auto border-2 border-foreground bg-muted/40 p-3 pr-10 font-mono text-[0.65rem] leading-relaxed">{SNIPPET}</pre>
            <Button variant="ghost" size="icon-xs" className="absolute top-1.5 right-1.5" aria-label="Copy the HTML" onClick={copy}>
              {copied ? <Check /> : <Copy />}
            </Button>
          </div>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Other logo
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
          <Button variant="outline" onClick={() => setLogo(null)}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
