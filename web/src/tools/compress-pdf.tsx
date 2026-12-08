import { Download, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription } from '@/components/ui/field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { PDFS as ACCEPT, isPdf } from '@/lib/formats'

type Level = 'light' | 'balanced' | 'strong'

const LEVEL_HINT: Record<Level, string> = {
  light: 'Pictures stay sharp enough to print. Saves the least.',
  balanced: 'Pictures stay sharp on screens. Good for email and sharing.',
  strong: 'The smallest file. Pictures get soft up close.',
}

export default function CompressPdf() {
  const limits = useLimits()
  const [file, setFile] = useState<File | null>(null)
  const [level, setLevel] = useState<Level>('balanced')
  // What each level tried gave (the smaller PDF, or why it failed), so switching back is instant.
  const [results, setResults] = useState<Partial<Record<Level, Blob | string>>>({})
  const [sent, setSent] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!file)

  function open(files: File[]) {
    const pdf = files.find(isPdf)
    if (!pdf) return toast.error('Only PDF files can be compressed.')
    if (limits && pdf.size > limits.pdf_total_bytes) return toast.error(`That file is ${formatBytes(pdf.size)}. The limit is ${formatBytes(limits.pdf_total_bytes)}.`)
    if (files.length > 1) toast('This works on one PDF at a time, so the first one is open.')
    setFile(pdf)
    setResults({})
    setSent(0)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // Compressed as soon as a file or level is picked.
  const outcome = results[level]
  const done = outcome instanceof Blob ? outcome : undefined
  const error = typeof outcome === 'string' ? outcome : ''
  const busy = !!file && outcome === undefined
  useEffect(() => {
    if (!file || outcome !== undefined) return
    const ctrl = new AbortController()
    const settle = (value: Blob | string) => {
      setResults((r) => ({ ...r, [level]: value }))
      setSent(0)
    }
    upload(`/api/pdf/compress?level=${level}`, file, { signal: ctrl.signal, onProgress: setSent })
      .then(settle)
      .catch((e) => !isAbort(e) && settle((e as Error).message))
    return () => ctrl.abort()
  }, [file, level, outcome])

  const url = useRef<string | null>(null)
  useEffect(() => () => { if (url.current) URL.revokeObjectURL(url.current) }, [done])
  useGSAP(() => void (done && stamp('[data-anim="download"]')), { dependencies: [done], scope: root })

  if (!file) return <Dropzone accept={ACCEPT} title="Drop a PDF here" hint="Pictures inside it are shrunk and the rest is packed tighter. Text stays sharp." onFiles={open} />

  // Anything short of nothing left stays under 100%.
  const saved = done ? Math.min(99, Math.round((1 - done.size / file.size) * 100)) : 0
  const smaller = !!done && done.size < file.size
  const stem = file.name.replace(/\.pdf$/i, '')
  function download() {
    if (!done) return
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = URL.createObjectURL(done)
    Object.assign(document.createElement('a'), { href: url.current, download: `${stem}-compressed.pdf` }).click()
  }

  const bar = (label: string, size: number | null, tone: string) => (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 font-mono text-xs uppercase">
        <span>{label}</span>
        <span className="tabular-nums">{size === null ? '…' : formatBytes(size)}</span>
      </div>
      <div className="h-10 border-2 border-foreground">
        <div className={cn('h-full transition-[width] duration-500', tone)} style={{ width: size === null ? 0 : `${Math.max(0.5, (size / file.size) * 100)}%` }} />
      </div>
    </div>
  )

  return (
    // Exactly a screen tall on wide screens: before and after on the left, the level and the download on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-6">
        <Head label="Size">
          <span className="min-w-0 truncate" title={file.name}>
            {file.name}
          </span>
        </Head>
        <div className="space-y-5">
          {bar('Before', file.size, 'bg-foreground')}
          {bar('After', done?.size ?? null, 'bg-(--cat)')}
        </div>
        <div className="@container relative flex min-h-40 flex-1 items-center justify-center border-2 border-dashed border-foreground/30 p-6 text-center">
          {busy ? (
            <UploadProgress sent={sent} working="Shrinking the pictures…" className="w-full max-w-sm" />
          ) : error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : done && !smaller ? (
            <p className="max-w-sm text-sm text-muted-foreground">This PDF is already as small as this level can make it. Try Strong, or it may have no pictures to shrink.</p>
          ) : (
            // Never wider than the box: "smaller" alone is about 6.2 of these.
            <p className={cn(display, 'text-[min(clamp(3rem,12svh,7rem),15cqi)] leading-none tabular-nums')}>{saved}% smaller</p>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Compression" />
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={level} onValueChange={(v) => v && setLevel(v as Level)} aria-label="Compression">
              <ToggleGroupItem value="light" className="flex-1">Light</ToggleGroupItem>
              <ToggleGroupItem value="balanced" className="flex-1">Balanced</ToggleGroupItem>
              <ToggleGroupItem value="strong" className="flex-1">Strong</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription className="text-xs">{LEVEL_HINT[level]}</FieldDescription>
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Result">{done && `${formatBytes(file.size)} → ${formatBytes(done.size)}`}</Head>
          <Figure on={smaller} value={smaller ? `−${saved}%` : '—'} label={!done ? 'Working it out' : smaller ? `Saves ${formatBytes(file.size - done.size)}` : 'No smaller'} />
          <Button data-anim="download" className="w-full" disabled={!smaller} onClick={download}>
            <Download />
            Download smaller PDF
          </Button>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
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
          <Button variant="outline" onClick={() => setFile(null)}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
