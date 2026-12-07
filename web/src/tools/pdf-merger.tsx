import { ArrowLeft, ArrowRight, Download, GripVertical, Merge, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { display, Head, pad } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { catColor, Flip, gsap, reducedMotion, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

export const ACCEPT = 'application/pdf,.pdf'
export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

type Item = { id: string; file: File }

export default function PdfMerger() {
  const [items, setItems] = useState<Item[]>([])
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null) // upload progress while merging
  const limits = useLimits()

  useEffect(() => () => { if (result) URL.revokeObjectURL(result) }, [result])

  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const flipState = useRef<ReturnType<typeof Flip.getState>>(null)
  const { contextSafe } = useGSAP({ scope: root })

  // Any change to the list makes an earlier merge out of date.
  function update(next: Item[] | ((prev: Item[]) => Item[])) {
    // Remember where every row is now, so Flip can glide them to their new places after React re-renders.
    if (list.current) flipState.current = Flip.getState(list.current.querySelectorAll('[data-flip-id]'))
    setItems(next)
    setResult(null)
    setError('')
  }

  useGSAP(
    () => {
      const state = flipState.current
      if (!state) return
      flipState.current = null
      Flip.from(state, {
        // The rows now, including new ones, so onEnter sees them (Flip only tracks what's in `state` otherwise).
        targets: list.current?.querySelectorAll('[data-flip-id]'),
        duration: 0.3,
        ease: 'power3.inOut',
        // New rows flash in the tool's colour as they land.
        onEnter: (added) => gsap.fromTo(added, { backgroundColor: (_: number, el: Element) => catColor(el) }, { backgroundColor: 'transparent', duration: 0.7, ease: 'power2.out', clearProps: 'backgroundColor' }),
      })
    },
    { dependencies: [items], scope: root },
  )
  useGSAP(
    () => {
      if (result) stamp('[data-anim="download"]')
    },
    { dependencies: [result], scope: root },
  )

  // Shrink the card away first, then drop it; Flip slides the rest into the gap.
  const remove = contextSafe((id: string, row: Element | null) => {
    gsap.to(row, { autoAlpha: 0, scale: 0.9, duration: 0.15, ease: 'power2.in', onComplete: () => update((prev) => prev.filter((it) => it.id !== id)) })
  })

  function add(files: File[]) {
    const pdfs = files.filter(isPdf)
    if (pdfs.length < files.length) toast.error('Only PDF files can be merged. Other files were skipped.')
    const max = limits?.pdf_max_files ?? Infinity // the server checks again either way
    const room = max - items.length
    if (pdfs.length > room) toast.error(`You can merge up to ${max} files at once.`)
    update([...items, ...pdfs.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file }))])
  }
  useIncomingFiles(add)
  const drop = useDropTarget(add)

  // The first files in: scroll the band away so the whole workbench fits the screen.
  const hadItems = useRef(false)
  useEffect(() => {
    if (items.length && !hadItems.current) root.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    hadItems.current = items.length > 0
  }, [items.length])

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    update(next)
  }

  async function merge() {
    setSent(0)
    setError('')
    const form = new FormData()
    for (const { file } of items) form.append('files', file, file.name)
    try {
      setResult(URL.createObjectURL(await upload('/api/pdf/merge', form, { onProgress: setSent })))
      toast.success('PDFs merged')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSent(null)
    }
  }
  const busy = sent !== null

  if (items.length === 0) {
    return (
      <Dropzone
        accept={ACCEPT}
        multiple
        title="Drop PDF files here"
        hint="Add two or more. You can put them in order next."
        onFiles={add}
      />
    )
  }

  const total = items.reduce((sum, { file }) => sum + file.size, 0)
  const tooBig = !!limits && total > limits.pdf_total_bytes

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
    // Exactly a screen tall on wide screens: the stack of files on the left (scrolling on its own), the merge on the right.
    <div
      ref={root}
      {...drop.props}
      className={cn(
        'grid scroll-mt-24 gap-x-10 gap-y-6 transition-shadow lg:h-[max(34rem,calc(100svh-7rem))] lg:grid-cols-[minmax(0,1fr)_300px]',
        drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background',
      )}
    >
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Files · ${pad(items.length)}`}>Drag to reorder · merged in this order</Head>
        {/* One card per file, shaped like a page and numbered in merge order. */}
        <ol ref={list} className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-x-5 gap-y-6 overflow-y-auto pt-2 pr-1">
          {items.map(({ id, file }, i) => (
            <li
              key={id}
              data-flip-id={id}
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
              <div
                className={cn(
                  'relative flex aspect-[1/1.3] cursor-grab flex-col justify-between border-2 border-foreground bg-background p-2.5 transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 active:cursor-grabbing',
                  // Where the dragged file will land: a bar in the category colour on that side.
                  overIndex === i && dragIndex !== null && dragIndex !== i && (dragIndex < i ? 'shadow-[6px_0_0_var(--cat)]' : 'shadow-[-6px_0_0_var(--cat)]'),
                )}
              >
                <span className="flex items-start justify-between">
                  <span className={cn(display, 'text-4xl leading-none tabular-nums')}>{pad(i + 1)}</span>
                  <GripVertical aria-hidden className="size-4 text-muted-foreground" />
                </span>
                {/* Lines of "text", so it reads as a page. */}
                <span aria-hidden className="space-y-1.5">
                  {['w-full', 'w-11/12', 'w-full', 'w-2/3'].map((width, k) => (
                    <span key={k} className={cn('block h-1 bg-foreground/15', width)} />
                  ))}
                </span>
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
              Add PDFs
              {addInput}
            </label>
          </li>
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Merge">{result ? 'Done' : null}</Head>
          {/* How many files go in, as a poster figure. */}
          <div className={cn('flex items-end justify-between gap-3 px-4 py-3', items.length >= 2 ? 'bg-(--cat) text-(--cat-fg)' : 'border-2 border-dashed border-foreground/30 text-muted-foreground')}>
            <p className={cn(display, 'text-[clamp(2.75rem,8svh,4.5rem)] leading-[0.85] tracking-[-0.03em] tabular-nums')}>{pad(items.length)}</p>
            <p className="max-w-[9rem] pb-0.5 text-right font-mono text-[0.7rem] leading-tight uppercase">{items.length >= 2 ? 'PDFs into one' : 'Add one more PDF'}</p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <dt className="text-muted-foreground uppercase">Total</dt>
            <dd className={cn('text-right', tooBig && 'text-destructive')}>
              <CountUp value={total} format={formatBytes} />
              {limits && ` of ${formatBytes(limits.pdf_total_bytes)}`}
            </dd>
          </dl>
          <p className="text-xs text-muted-foreground">Each file becomes a bookmark in the merged PDF.</p>
          {tooBig && <p className="text-xs text-destructive">That's over the limit. Remove some files to continue.</p>}
          {result ? (
            <Button data-anim="download" className="w-full" asChild>
              <a href={result} download="merged.pdf">
                <Download />
                Download merged PDF
              </a>
            </Button>
          ) : (
            <Button className="w-full" disabled={busy || items.length < 2 || tooBig} onClick={merge}>
              <Merge />
              {busy ? 'Merging…' : `Merge ${items.length} PDFs`}
            </Button>
          )}
          {busy && <UploadProgress sent={sent} working="Merging…" />}
          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add PDFs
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
