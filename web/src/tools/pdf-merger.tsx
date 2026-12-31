import { ArrowLeft, ArrowRight, Download, GripVertical, Merge, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { display, Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { PDFS as ACCEPT, isPdf } from '@/lib/formats'
import { catColor, Flip, gsap, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

type Item = { id: string; file: File }
/** What /api/pdf/info says about a file: its page count and a picture of its first page, or why it can't be read. */
type Info = { pages: number; cover: string | null } | { error: string }

export default function PdfMerger() {
  const [items, setItems] = useState<Item[]>([])
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null) // upload progress while merging
  const [info, setInfo] = useState<Record<string, Info>>({})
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
    const added = pdfs.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file }))
    update([...items, ...added])
    // Each file's first page and page count, so the cards show what's in them (and which files won't merge).
    for (const { id, file } of added) {
      upload('/api/pdf/info?thumbs=1', file)
        .then(async (blob) => {
          const { pages, thumbs } = JSON.parse(await blob.text()) as { pages: unknown[]; thumbs: (string | null)[] }
          setInfo((all) => ({ ...all, [id]: { pages: pages.length, cover: thumbs[0] ?? null } }))
        })
        .catch((e) => setInfo((all) => ({ ...all, [id]: { error: (e as Error).message } })))
    }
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
  const read = items.map(({ id }) => info[id])
  const unreadable = read.filter((it) => it && 'error' in it).length
  const pages = read.every(Boolean) ? read.reduce((sum, it) => sum + (it && 'pages' in it ? it.pages : 0), 0) : null // null while any is still being read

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
        workbench,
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
              <div
                className={cn(
                  'relative flex aspect-[1/1.3] cursor-grab items-center justify-center overflow-hidden border-2 border-foreground bg-muted transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 active:cursor-grabbing',
                  info[id] && 'error' in info[id] && 'border-destructive',
                  // Where the dragged file will land: a bar in the category colour on that side.
                  overIndex === i && dragIndex !== null && dragIndex !== i && (dragIndex < i ? 'shadow-[6px_0_0_var(--cat)]' : 'shadow-[-6px_0_0_var(--cat)]'),
                )}
              >
                {info[id] && 'error' in info[id] ? (
                  <span role="alert" className="px-2.5 text-center text-xs text-destructive">
                    {info[id].error}
                  </span>
                ) : cover(info[id]) ? (
                  // The first page, whole and in its own shape.
                  <img src={cover(info[id])!} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
                ) : (
                  // Until it's drawn (or if it can't be): lines of "text", so it still reads as a page.
                  <span aria-hidden className="absolute inset-x-2.5 bottom-2.5 space-y-1.5">
                    {['w-full', 'w-11/12', 'w-full', 'w-2/3'].map((width, k) => (
                      <span key={k} className={cn('block h-1 bg-foreground/15', width)} />
                    ))}
                  </span>
                )}
                <span className={cn(display, 'absolute top-0 left-0 bg-foreground px-1.5 py-0.5 text-2xl leading-none text-background tabular-nums')}>{pad(i + 1)}</span>
                <GripVertical aria-hidden className="absolute top-1 right-1 size-4 bg-background/80 text-muted-foreground" />
                {info[id] && 'pages' in info[id] && (
                  <span className="absolute right-0 bottom-0 bg-foreground px-1 py-px font-mono text-[0.65rem] text-background tabular-nums">
                    {info[id].pages} {info[id].pages === 1 ? 'page' : 'pages'}
                  </span>
                )}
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
          <Figure on={items.length >= 2} value={pad(items.length)} label={items.length >= 2 ? 'PDFs into one' : 'Add one more PDF'} />
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
            <dt className="text-muted-foreground uppercase">Pages</dt>
            <dd className="text-right">{pages ?? '…'}</dd>
            <dt className="text-muted-foreground uppercase">Total</dt>
            <dd className={cn('text-right', tooBig && 'text-destructive')}>
              <CountUp value={total} format={formatBytes} />
              {limits && ` of ${formatBytes(limits.pdf_total_bytes)}`}
            </dd>
          </dl>
          <p className="text-xs text-muted-foreground">Each file becomes a bookmark in the merged PDF.</p>
          {tooBig && <p className="text-xs text-destructive">That's over the limit. Remove some files to continue.</p>}
          {unreadable > 0 && <p className="text-xs text-destructive">{unreadable === 1 ? "One file can't be read" : `${unreadable} files can't be read`}. Remove {unreadable === 1 ? 'it' : 'them'} to merge.</p>}
          {result ? (
            <UseIn onClick={() => passOn('merged.pdf', result)}>
              <Button data-anim="download" className="w-full" asChild>
                <a href={result} download="merged.pdf">
                  <Download />
                  Download merged PDF
                </a>
              </Button>
            </UseIn>
          ) : (
            <Button className="w-full" disabled={busy || items.length < 2 || tooBig || unreadable > 0} onClick={merge}>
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

const cover = (info?: Info) => (info && 'cover' in info ? info.cover : null)
