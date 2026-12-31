import { ArrowLeft, ArrowRight, Download, FileStack, GripVertical, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { display, Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription } from '@/components/ui/field'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useLimits } from '@/lib/api'
import { catColor, Flip, gsap, stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { IMAGES as ACCEPT } from '@/lib/formats'

type Item = { id: string; file: File; url: string }
type Paper = 'fit' | 'a4' | 'letter'

const PAPER_HINT: Record<Paper, string> = {
  fit: 'Each page is the size of its picture.',
  a4: 'A4 pages, turned sideways for wide pictures.',
  letter: 'US Letter pages, turned sideways for wide pictures.',
}
const MARGINS = { '0': 'None', '18': 'Small', '36': 'Big' }

export default function ImagesToPdf() {
  const [items, setItems] = useState<Item[]>([])
  const [paper, setPaper] = useState<Paper>('a4')
  const [margin, setMargin] = useState('18')
  const [wide, setWide] = useState<Record<string, boolean>>({}) // pictures wider than tall go on sideways pages
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const limits = useLimits()
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const flipState = useRef<ReturnType<typeof Flip.getState>>(null)
  const { contextSafe } = useGSAP({ scope: root })

  useEffect(() => () => { if (result) URL.revokeObjectURL(result) }, [result])
  // Every picture's preview goes when the page does.
  const urls = useRef(new Set<string>())
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), [])

  // Any change makes an earlier PDF out of date.
  function update(next: Item[] | ((prev: Item[]) => Item[])) {
    if (list.current) flipState.current = Flip.getState(list.current.querySelectorAll('[data-flip-id]'))
    setItems(next)
    setResult(null)
  }
  useGSAP(
    () => {
      const state = flipState.current
      if (!state) return
      flipState.current = null
      Flip.from(state, {
        targets: list.current?.querySelectorAll('[data-flip-id]'),
        duration: 0.3,
        ease: 'power3.inOut',
        onEnter: (added) => gsap.fromTo(added, { backgroundColor: (_: number, el: Element) => catColor(el) }, { backgroundColor: 'transparent', duration: 0.7, ease: 'power2.out', clearProps: 'backgroundColor' }),
      })
    },
    { dependencies: [items], scope: root },
  )
  useGSAP(() => void (result && stamp('[data-anim="download"]')), { dependencies: [result], scope: root })

  const remove = contextSafe((id: string, row: Element | null) => {
    gsap.to(row, { autoAlpha: 0, scale: 0.9, duration: 0.15, ease: 'power2.in', onComplete: () => update((prev) => prev.filter((it) => it.id !== id)) })
  })

  function add(files: File[]) {
    const pictures = files.filter((f) => accepts(ACCEPT, f))
    if (pictures.length < files.length) toast.error('Only JPG, PNG, WebP and GIF pictures can go in. Other files were skipped.')
    const max = limits?.pdf_max_images ?? Infinity // the server checks again either way
    const room = max - items.length
    if (pictures.length > room) toast.error(`A PDF can have up to ${max} pictures.`)
    const added = pictures.slice(0, room).map((file) => {
      const url = URL.createObjectURL(file)
      urls.current.add(url)
      return { id: crypto.randomUUID(), file, url }
    })
    if (added.length) update((prev) => [...prev, ...added])
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)
  useFitScreen(root, items.length > 0)

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    update(next)
  }

  const name = items.length === 1 ? `${items[0].file.name.replace(/\.[^.]+$/, '')}.pdf` : 'pictures.pdf'
  const make = contextSafe(async () => {
    setSent(0)
    const form = new FormData()
    for (const { file } of items) form.append('files', file, file.name)
    try {
      setResult(URL.createObjectURL(await upload(`/api/pdf/from-images?${new URLSearchParams({ paper, margin })}`, form, { onProgress: setSent })))
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  const total = useMemo(() => items.reduce((sum, { file }) => sum + file.size, 0), [items])
  const tooBig = !!limits && total > limits.pdf_total_bytes
  const busy = sent !== null

  if (items.length === 0) return <Dropzone accept={ACCEPT} multiple title="Drop pictures here" hint="Photos, scans or screenshots: JPG, PNG, WebP or GIF. Each becomes a page." onFiles={add} />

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
    // Exactly a screen tall on wide screens: the pages in order on the left (scrolling on their own), the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Pages · ${pad(items.length)}`}>Drag to reorder · one page per picture</Head>
        <ol ref={list} className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-x-5 gap-y-6 overflow-y-auto pt-2 pr-1">
          {items.map(({ id, file, url }, i) => (
            <li
              key={id}
              data-flip-id={id}
              data-file
              draggable
              onDragStart={() => setDragIndex(i)}
              onDragOver={(e) => {
                e.preventDefault()
                setOverIndex(i)
              }}
              onDrop={(e) => {
                e.preventDefault()
                if (dragIndex !== null) move(dragIndex, i)
                setDragIndex(null)
                setOverIndex(null)
              }}
              onDragEnd={() => {
                setDragIndex(null)
                setOverIndex(null)
              }}
              className={cn('group space-y-2 transition-opacity', dragIndex === i && 'opacity-40')}
            >
              {/* A sheet of the chosen paper, with the picture on it as it will print. */}
              <div
                className={cn(
                  'relative flex cursor-grab items-center justify-center overflow-hidden border-2 border-foreground bg-white transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 active:cursor-grabbing',
                  paper === 'fit' ? 'aspect-square bg-muted' : wide[id] ? 'aspect-[1.3/1]' : 'aspect-[1/1.3]',
                  overIndex === i && dragIndex !== null && dragIndex !== i && (dragIndex < i ? 'shadow-[6px_0_0_var(--cat)]' : 'shadow-[-6px_0_0_var(--cat)]'),
                )}
                style={{ padding: paper === 'fit' ? 0 : `${Number(margin) / 6}px` }}
              >
                <img src={url} alt="" draggable={false} className="max-h-full max-w-full object-contain" onLoad={({ currentTarget: { naturalWidth: w, naturalHeight: h } }) => setWide((all) => ({ ...all, [id]: w > h }))} />
                <span className={cn(display, 'absolute top-0 left-0 bg-foreground px-1.5 py-0.5 text-2xl leading-none text-background tabular-nums')}>{pad(i + 1)}</span>
                <GripVertical aria-hidden className="absolute top-1 right-1 size-4 bg-background/80 text-muted-foreground" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold" title={file.name}>
                  {file.name}
                </p>
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-xs text-muted-foreground">{formatBytes(file.size)}</span>
                  <span className="flex">
                    <Button variant="ghost" size="icon-xs" aria-label={`Move ${file.name} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                      <ArrowLeft />
                    </Button>
                    <Button variant="ghost" size="icon-xs" aria-label={`Move ${file.name} later`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                      <ArrowRight />
                    </Button>
                    <Button variant="ghost" size="icon-xs" aria-label={`Remove ${file.name}`} onClick={(e) => remove(id, e.currentTarget.closest('li'))}>
                      <X />
                    </Button>
                  </span>
                </div>
              </div>
            </li>
          ))}
          <li>
            <label className="flex aspect-[1/1.3] cursor-pointer flex-col items-center justify-center gap-1.5 border-2 border-dashed border-foreground/50 text-sm font-semibold transition-colors hover:border-foreground hover:bg-muted focus-within:border-foreground focus-within:bg-muted">
              <Plus className="size-6" />
              Add pictures
              {addInput}
            </label>
          </li>
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Page" />
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={paper} onValueChange={(v) => v && (setPaper(v as Paper), setResult(null))} aria-label="Page size">
              <ToggleGroupItem value="fit" className="flex-1">Fit picture</ToggleGroupItem>
              <ToggleGroupItem value="a4" className="flex-1">A4</ToggleGroupItem>
              <ToggleGroupItem value="letter" className="flex-1">Letter</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription className="text-xs">{PAPER_HINT[paper]}</FieldDescription>
          </Field>
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={margin} onValueChange={(v) => v && (setMargin(v), setResult(null))} aria-label="Margin">
              {Object.entries(MARGINS).map(([v, label]) => (
                <ToggleGroupItem key={v} value={v} className="flex-1">
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <FieldDescription className="text-xs">White space around each picture. Pictures shrink to fit the page; small ones aren’t blown up.</FieldDescription>
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="PDF">{result ? 'Ready' : null}</Head>
          <Figure on value={pad(items.length)} label={items.length === 1 ? 'Page' : 'Pages'} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <dt className="text-muted-foreground uppercase">Pictures</dt>
            <dd className={cn('text-right', tooBig && 'text-destructive')}>
              <CountUp value={total} format={formatBytes} />
              {limits && ` of ${formatBytes(limits.pdf_total_bytes)}`}
            </dd>
          </dl>
          {tooBig && <p className="text-xs text-destructive">That’s over the limit. Remove some pictures to continue.</p>}
          {result ? (
            <UseIn onClick={() => passOn(name, result)}>
              <Button data-anim="download" className="w-full" asChild>
                <a href={result} download={name}>
                  <Download />
                  Download PDF
                </a>
              </Button>
            </UseIn>
          ) : (
            <Button className="w-full" disabled={busy || tooBig} onClick={make}>
              <FileStack />
              {busy ? 'Making the PDF…' : `Make a ${items.length}-page PDF`}
            </Button>
          )}
          {busy && <UploadProgress sent={sent} working="Making the PDF…" />}
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add pictures
              {addInput}
            </label>
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => update([])}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
