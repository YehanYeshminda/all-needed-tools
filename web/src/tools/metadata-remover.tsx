import { zipSync } from 'fflate'
import { Download, MapPin, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { PHOTOS as ACCEPT } from '@/lib/formats'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

const MAX_PHOTOS = 50

/** What /api/image/metadata found in a photo. */
type Report = { found: string[]; fields: { label: string; value: string }[]; location: [number, number] | null; exif_fields: number; size: number; cleaned_size: number }
type Item = { id: string; file: File; url: string; report?: Report; error?: string }

/** "IMG_1234.jpg" → "IMG_1234-clean.jpg" */
const cleanName = (name: string) => name.replace(/(\.[^.]+)?$/, '-clean$1')

export default function MetadataRemover() {
  const limits = useLimits()
  const [items, setItems] = useState<Item[]>([])
  const [working, setWorking] = useState<{ done: number; of: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useFitScreen(root, items.length > 0)

  // Object URLs for the thumbnails live as long as their photo is in the list.
  const urls = useRef(new Set<string>())
  useEffect(() => {
    const now = new Set(items.map((it) => it.url))
    for (const url of urls.current) if (!now.has(url)) URL.revokeObjectURL(url)
    urls.current = now
  })
  useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), [])

  function add(files: File[]) {
    const photos = files.filter((f) => accepts(ACCEPT, f))
    if (photos.length < files.length) toast.error('Only JPEG, PNG and WebP photos can be cleaned. Other files were skipped.')
    const max = limits?.image_bytes ?? Infinity
    const fit = photos.filter((f) => f.size <= max)
    if (fit.length < photos.length) toast.error(`Photos over ${formatBytes(max)} were skipped.`)
    const room = MAX_PHOTOS - items.length
    if (fit.length > room) toast.error(`You can clean up to ${MAX_PHOTOS} photos at once.`)
    const added = fit.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))
    setItems((prev) => [...prev, ...added])
    // Read what each one carries.
    for (const { id, file } of added) {
      upload('/api/image/metadata', file)
        .then(async (blob) => {
          const report = JSON.parse(await blob.text()) as Report
          setItems((prev) => prev.map((it) => (it.id === id ? { ...it, report } : it)))
        })
        .catch((e) => setItems((prev) => prev.map((it) => (it.id === id ? { ...it, error: (e as Error).message } : it))))
    }
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)

  const run = contextSafe(async (hand: typeof saveAs) => {
    const ready = items.filter((it) => it.report)
    setWorking({ done: 0, of: ready.length })
    try {
      const files: Record<string, Uint8Array> = {}
      let single: Blob | null = null
      for (const it of ready) {
        const blob = await upload('/api/image/strip', it.file)
        single = blob
        const name = cleanName(it.file.name)
        let unique = name
        for (let k = 2; unique in files; k++) unique = name.replace(/(\.[^.]+)?$/, ` (${k})$1`)
        files[unique] = new Uint8Array(await blob.arrayBuffer())
        setWorking((w) => w && { ...w, done: w.done + 1 })
      }
      // One photo comes as itself; several in a ZIP that just stores them (they're already compressed).
      const [name, blob] = ready.length === 1 && single ? [cleanName(ready[0].file.name), single] : ['photos-clean.zip', new Blob([zipSync(files, { level: 0 }) as Uint8Array<ArrayBuffer>], { type: 'application/zip' })]
      await hand(name, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setWorking(null)
    }
  })

  if (!items.length) return <Dropzone accept={ACCEPT} multiple title="Drop photos here" hint="See what they give away (where, when, which camera), then download clean copies." onFiles={add} />

  const reports = items.flatMap((it) => (it.report ? [it.report] : []))
  const carrying = reports.filter((r) => r.found.length).length
  const located = reports.filter((r) => r.location).length
  const saved = reports.reduce((sum, r) => sum + r.size - r.cleaned_size, 0)
  const reading = items.length - reports.length - items.filter((it) => it.error).length
  const addInput = (
    <input
      type="file"
      accept={ACCEPT}
      multiple
      className="sr-only"
      onChange={(e) => {
        add([...(e.target.files ?? [])])
        e.target.value = ''
      }}
    />
  )

  return (
    // Exactly a screen tall on wide screens: the photos and what they carry on the left, the clean-up on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Photos · ${pad(items.length)}`}>{reading > 0 ? `Reading ${reading}…` : 'What each one gives away'}</Head>
        <ul className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pr-1 xl:grid-cols-2">
          {items.map((it) => (
            <Card key={it.id} item={it} onRemove={() => setItems((prev) => prev.filter((p) => p.id !== it.id))} />
          ))}
        </ul>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Found">{reports.length < items.length ? `${reports.length} of ${items.length} read` : null}</Head>
          <Figure on={carrying > 0} value={pad(carrying)} label={carrying === 1 ? 'Photo carries hidden details' : 'Photos carry hidden details'} />
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <dt className="text-muted-foreground uppercase">With location</dt>
            <dd className={cn('text-right', located > 0 && 'font-bold text-destructive')}>{located}</dd>
            <dt className="text-muted-foreground uppercase">Smaller by</dt>
            <dd className="text-right">{formatBytes(saved)}</dd>
          </dl>
        </section>

        <section className="space-y-3">
          <Head label="Clean" />
          <UseIn disabled={!!working || !reports.length} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={!!working || !reports.length} onClick={() => run(saveAs)}>
              <Download />
              {working ? `Cleaning ${Math.min(working.done + 1, working.of)} of ${working.of}…` : reports.length > 1 ? 'Remove & download ZIP' : 'Remove & download'}
            </Button>
          </UseIn>
          <p className="text-xs text-muted-foreground">Only the hidden details go. The picture itself isn't touched or compressed again, and photos keep their rotation so they stay upright.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add photos
              {addInput}
            </label>
          </Button>
          <Button variant="outline" disabled={!!working} onClick={() => setItems([])}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}

/** One photo: its picture, and what it gives away. */
function Card({ item, onRemove }: { item: Item; onRemove: () => void }) {
  const { file, url, report, error } = item
  const clean = report && !report.found.length
  return (
    <li data-file className={cn('grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 border-2 p-2', report?.location ? 'border-destructive' : 'border-foreground')}>
      <div className="flex aspect-square items-center justify-center bg-muted">
        <img src={url} alt="" className="max-h-full max-w-full object-contain" />
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex items-start gap-1">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={file.name}>
              {file.name}
            </p>
            <p className="font-mono text-xs text-muted-foreground">
              {formatBytes(file.size)}
              {report && report.cleaned_size < report.size && ` → ${formatBytes(report.cleaned_size)}`}
            </p>
          </div>
          <Button variant="ghost" size="icon-xs" aria-label={`Remove ${file.name} from the list`} onClick={onRemove}>
            <X />
          </Button>
        </div>
        {error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : !report ? (
          <p className="font-mono text-xs text-muted-foreground uppercase">Reading…</p>
        ) : clean ? (
          <p className="inline-block bg-[#19c37d] px-1.5 py-0.5 font-mono text-[0.65rem] text-[#111] uppercase">Nothing hidden</p>
        ) : (
          <>
            {report.location && (
              <a
                href={`https://www.openstreetmap.org/?mlat=${report.location[0]}&mlon=${report.location[1]}#map=16/${report.location[0]}/${report.location[1]}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-xs font-semibold text-destructive underline-offset-4 hover:underline"
                title="Where it was taken, on OpenStreetMap"
              >
                <MapPin className="size-3.5 shrink-0" />
                Taken at {report.location[0]}, {report.location[1]}
              </a>
            )}
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 text-xs">
              {report.fields.slice(0, 4).map((f) => (
                <div key={f.label} className="contents">
                  <dt className="text-muted-foreground">{f.label}</dt>
                  <dd className="truncate" title={f.value}>
                    {f.value}
                  </dd>
                </div>
              ))}
            </dl>
            <p className="flex flex-wrap gap-1">
              {report.found.map((kind) => (
                <span key={kind} className="bg-foreground px-1 font-mono text-[0.6rem] text-background uppercase">
                  {kind}
                </span>
              ))}
              {report.exif_fields > 0 && <span className="font-mono text-[0.6rem] text-muted-foreground uppercase">{report.exif_fields} fields</span>}
            </p>
          </>
        )}
      </div>
    </li>
  )
}
