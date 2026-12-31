import { Download, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, dropping, Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { limitName, SizeLimit } from '@/components/size-limit'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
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
  const [bySize, setBySize] = useState(false) // aim for a file size instead of a level
  const [max, setMax] = useState(5_000_000)
  const want = bySize ? `max_bytes=${max}` : `level=${level}`
  // What each level or size tried gave (the smaller PDF, or why it failed), so switching back is instant.
  const [results, setResults] = useState<Partial<Record<string, Blob | string>>>({})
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

  // Compressed as soon as a file, level or size is picked.
  const outcome = results[want]
  const done = outcome instanceof Blob ? outcome : undefined
  const error = typeof outcome === 'string' ? outcome : ''
  const busy = !!file && outcome === undefined
  useEffect(() => {
    if (!file || outcome !== undefined) return
    const ctrl = new AbortController()
    const settle = (value: Blob | string) => {
      setResults((r) => ({ ...r, [want]: value }))
      setSent(0)
    }
    upload(`/api/pdf/compress?${want}`, file, { signal: ctrl.signal, onProgress: setSent })
      .then(settle)
      .catch((e) => !isAbort(e) && settle((e as Error).message))
    return () => ctrl.abort()
  }, [file, want, outcome])

  useGSAP(() => void (done && stamp('[data-anim="download"]')), { dependencies: [done], scope: root })

  if (!file) return <Dropzone accept={ACCEPT} title="Drop a PDF here" hint="Pictures inside it are shrunk and the rest is packed tighter. Text stays sharp." onFiles={open} />

  // Anything short of nothing left stays under 100%.
  const saved = done ? Math.min(99, Math.round((1 - done.size / file.size) * 100)) : 0
  const smaller = !!done && done.size < file.size
  const over = bySize && !!done && done.size > max // it can't get that small
  const name = `${file.name.replace(/\.pdf$/i, '')}-compressed.pdf`

  const bar = (label: string, size: number | null, tone: string) => (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums">{size === null ? '…' : formatBytes(size)}</span>
      </div>
      <div className="h-6 overflow-hidden rounded-md bg-muted">
        <div className={cn('h-full transition-[width] duration-500', tone)} style={{ width: size === null ? 0 : `${Math.max(0.5, (size / file.size) * 100)}%` }} />
      </div>
    </div>
  )

  return (
    // Exactly a screen tall on wide screens: before and after on the left, the level and the download on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="flex min-h-0 flex-col gap-6">
        <Head label="Size">
          <span className="min-w-0 truncate" title={file.name}>
            {file.name}
          </span>
        </Head>
        {/* How it went, over the two sizes; as tall whatever it says, so the bars stay put. */}
        <div className="flex min-h-14 flex-col justify-end">
          {busy ? (
            <UploadProgress sent={sent} working={bySize ? 'Finding the sharpest that fits…' : 'Shrinking the pictures…'} />
          ) : error ? (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          ) : done && !smaller ? (
            <p className="text-muted-foreground">
              {!bySize ? 'This PDF is already as small as this level can make it. Try Strong, or it may have no pictures to shrink.' : over ? 'This PDF can’t be made smaller: it has no pictures to shrink.' : `This PDF is already under ${limitName(max)}, so it’s fine as it is.`}
            </p>
          ) : (
            <p className={cn(display, 'text-4xl leading-none tabular-nums')}>{saved}% smaller</p>
          )}
        </div>
        <div className="space-y-5">
          {bar('Before', file.size, 'bg-muted-foreground/60')}
          {bar('After', done?.size ?? null, 'bg-primary dark:bg-ring')}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Aim for" />
          <Field className="gap-2.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={bySize ? 'size' : 'level'} onValueChange={(v) => v && setBySize(v === 'size')} aria-label="Aim for">
              <ToggleGroupItem value="level" className="flex-1">Level</ToggleGroupItem>
              <ToggleGroupItem value="size" className="flex-1">File size</ToggleGroupItem>
            </ToggleGroup>
            {bySize ? (
              <>
                <SizeLimit value={max} onChange={setMax} />
                {over && smaller ? (
                  <p role="status" className="text-sm">
                    It can’t get under {limitName(max)} and stay readable. This is the smallest: {formatBytes(done.size)}.
                  </p>
                ) : (
                  <FieldDescription className="text-xs">It stays under this, with the pictures as sharp as fits.</FieldDescription>
                )}
              </>
            ) : (
              <>
                <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={level} onValueChange={(v) => v && setLevel(v as Level)} aria-label="Compression">
                  <ToggleGroupItem value="light" className="flex-1">Light</ToggleGroupItem>
                  <ToggleGroupItem value="balanced" className="flex-1">Balanced</ToggleGroupItem>
                  <ToggleGroupItem value="strong" className="flex-1">Strong</ToggleGroupItem>
                </ToggleGroup>
                <FieldDescription className="text-xs">{LEVEL_HINT[level]}</FieldDescription>
              </>
            )}
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Result">{done && `${formatBytes(file.size)} → ${formatBytes(done.size)}`}</Head>
          <Figure on={smaller} value={smaller ? `−${saved}%` : '—'} label={!done ? 'Working it out' : smaller ? `Saves ${formatBytes(file.size - done.size)}` : 'No smaller'} />
          <UseIn disabled={!smaller} onClick={() => done && passOn(name, done)}>
            <Button data-anim="download" className="w-full" disabled={!smaller} onClick={() => done && saveAs(name, done)}>
              <Download />
              Download smaller PDF
            </Button>
          </UseIn>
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
