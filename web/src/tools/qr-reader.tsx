import { Check, ClipboardPaste, Copy, ExternalLink, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, Figure, fitHeight, fitPreview, Head, pad, Panel, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Code = { text: string; corners: [number, number][] }
type Found = { width: number; height: number; codes: Code[] }

/** What a code holds, in words, with what can be done with it. */
function describe(text: string): { kind: string; href?: string; fields?: [string, string][] } {
  if (/^https?:\/\/\S+$/i.test(text)) return { kind: 'Link', href: text }
  if (/^WIFI:/i.test(text)) {
    // WIFI:T:WPA;S:name;P:password;; with \ escaping ; , : and \
    const f = Object.fromEntries([...text.slice(5).matchAll(/([A-Z]):((?:\\.|[^;])*);/g)].map(([, k, v]) => [k, v.replace(/\\(.)/g, '$1')]))
    return { kind: 'Wi-Fi network', fields: [['Network', f.S ?? ''], ['Password', f.P ?? ''], ['Security', f.T || 'None']] }
  }
  if (/^mailto:/i.test(text)) return { kind: 'Email address', href: text }
  if (/^tel:/i.test(text)) return { kind: 'Phone number', href: text }
  if (/^BEGIN:VCARD/i.test(text)) return { kind: 'Contact card' }
  if (/^BEGIN:VEVENT/i.test(text)) return { kind: 'Calendar event' }
  return { kind: 'Text' }
}

export default function QrReader() {
  const limits = useLimits()
  const [picture, setPicture] = useState<{ file: File; url: string } | null>(null)
  const [found, setFound] = useState<Found | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState('')
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!found)
  useEffect(() => () => { if (picture) URL.revokeObjectURL(picture.url) }, [picture])

  const reads = useRef(0) // only the latest picture's answer counts, if two are opened quickly
  async function open(files: File[]) {
    const file = files.find((f) => accepts(ACCEPT, f))
    if (!file) return toast.error('Open a picture: JPG, PNG, WebP or GIF.')
    if (limits && file.size > limits.image_bytes) return toast.error(`That picture is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.image_bytes)}.`)
    setPicture({ file, url: URL.createObjectURL(file) })
    setFound(null)
    setError('')
    setSent(0)
    const n = ++reads.current
    try {
      const answer = JSON.parse(await (await upload('/api/image/qr-read', file, { onProgress: (s) => n === reads.current && setSent(s) })).text())
      if (n === reads.current) setFound(answer)
    } catch (e) {
      if (n === reads.current) setError((e as Error).message)
    } finally {
      if (n === reads.current) setSent(null)
    }
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // A screenshot on the clipboard opens with Ctrl+V.
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'))
      if (files.length) open(files)
    }
    addEventListener('paste', paste)
    return () => removeEventListener('paste', paste)
  })

  function copy(text: string) {
    copyText(text).then(() => {
      toast.success('Copied to clipboard')
      setCopied(text)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  if (!picture || (!found && !error)) {
    return sent !== null && picture ? (
      <Panel label="Reading" aside={<span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{picture.file.name}</span>}>
        <UploadProgress sent={sent} working="Looking for QR codes…" />
      </Panel>
    ) : (
      <Dropzone accept={ACCEPT} title="Drop a picture of a QR code" hint={<>A photo or a screenshot. Or copy a screenshot and press <kbd className="font-mono">Ctrl V</kbd> here.</>} onFiles={open} />
    )
  }

  const codes = found?.codes ?? []
  const copyButton = (text: string, label: string) => (
    <Button variant="outline" size="sm" onClick={() => copy(text)}>
      {copied === text ? <Check /> : <Copy />}
      {copied === text ? 'Copied' : label}
    </Button>
  )

  return (
    // Exactly a screen tall on wide screens: the picture with each code outlined on the left, what they say on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="@container flex min-h-0 flex-col gap-3">
        <Head label="Picture">
          <span className="min-w-0 truncate" title={picture.file.name}>
            {picture.file.name}
          </span>
        </Head>
        <div className={cn('flex items-center justify-center bg-muted/50 p-4', fitPreview)} style={fitHeight(found ? found.width / found.height : 0, '2rem')}>
          {found ? (
            <svg viewBox={`0 0 ${found.width} ${found.height}`} className="max-h-full max-w-full" style={{ aspectRatio: `${found.width} / ${found.height}` }} role="img" aria-label={`The picture, with ${codes.length} QR codes outlined`}>
              <image href={picture.url} width={found.width} height={found.height} />
              {codes.map((c, i) => {
                const [x, y] = c.corners.reduce(([ax, ay], [cx, cy]) => [Math.min(ax, cx), Math.min(ay, cy)], [Infinity, Infinity])
                const unit = Math.max(found.width, found.height) / 60
                return (
                  <g key={i}>
                    <polygon points={c.corners.map((p) => p.join(',')).join(' ')} fill="none" stroke="var(--cat)" strokeWidth={unit / 2.5} strokeLinejoin="round" />
                    <rect x={x - unit / 5} y={y - unit * 1.4} width={unit * 1.6} height={unit * 1.4} fill="var(--cat)" />
                    <text x={x + unit * 0.6} y={y - unit * 0.3} fontSize={unit} fontWeight={900} fill="var(--cat-fg)" textAnchor="middle">
                      {i + 1}
                    </text>
                  </g>
                )
              })}
            </svg>
          ) : (
            <img src={picture.url} alt="" className="max-h-full max-w-full object-contain" />
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Found" />
          <Figure on={codes.length > 0} value={pad(codes.length)} label={codes.length === 1 ? 'QR code' : 'QR codes'} />
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {found && !codes.length && <p className="text-sm text-muted-foreground">No QR code found. Try a sharper or closer picture with the whole code in view, including the white border around it.</p>}
        </section>

        {codes.map((c, i) => {
          const d = describe(c.text)
          return (
            <section key={i} className="space-y-2 border-2 border-foreground p-3">
              <p className="flex items-center gap-2 font-mono text-xs uppercase">
                <span className={cn(display, 'bg-(--cat) px-1.5 text-base leading-tight text-(--cat-fg)')}>{i + 1}</span>
                {d.kind}
              </p>
              {d.fields ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                  {d.fields.map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="font-mono break-all">{v || '—'}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="max-h-40 overflow-y-auto font-mono text-sm break-all whitespace-pre-wrap">{c.text}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {d.href && (
                  <Button size="sm" asChild>
                    <a href={d.href} target="_blank" rel="noopener noreferrer">
                      <ExternalLink />
                      Open
                    </a>
                  </Button>
                )}
                {d.fields?.[1]?.[1] ? copyButton(d.fields[1][1], 'Copy password') : copyButton(c.text, 'Copy')}
              </div>
            </section>
          )
        })}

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
          <Button variant="outline" onClick={() => (setPicture(null), setFound(null), setError(''))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ClipboardPaste className="size-3.5" />
          Paste a screenshot any time to read it.
        </p>
      </aside>
    </div>
  )
}
