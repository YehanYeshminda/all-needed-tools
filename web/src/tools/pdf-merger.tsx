import { ArrowDown, ArrowUp, Download, GripVertical, Merge, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { pad, Panel, Spec } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { upload, useLimits } from '@/lib/api'
import { catColor, Flip, gsap, stamp, useGSAP } from '@/lib/gsap'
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

  // Fade the row out first, then drop it; Flip slides the rest up into the gap.
  const remove = contextSafe((id: string, row: Element | null) => {
    gsap.to(row, { autoAlpha: 0, x: 24, duration: 0.15, ease: 'power2.in', onComplete: () => update((prev) => prev.filter((it) => it.id !== id)) })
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

  return (
    <div ref={root} className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel
        label={`Files · ${pad(items.length)}`}
        aside={
          <Button variant="outline" size="sm" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add files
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
            </label>
          </Button>
        }
        {...drop.props}
        className={cn('rounded-sm transition-shadow', drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}
      >
        <p className="-mt-2 text-sm text-muted-foreground">Drag to reorder. Pages are merged top to bottom.</p>
        <ol ref={list}>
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
              className={cn(
                'grid grid-cols-[1rem_1.75rem_minmax(0,1fr)_auto] items-center gap-3 border-b bg-background py-3 transition-colors',
                dragIndex === i && 'opacity-50',
                overIndex === i && dragIndex !== i && 'border-b-primary bg-muted/60',
              )}
            >
              <GripVertical className="size-4 cursor-grab text-muted-foreground" aria-hidden />
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{pad(i + 1)}</span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium" title={file.name}>
                  {file.name}
                </p>
                <p className="font-mono text-xs text-muted-foreground">{formatBytes(file.size)}</p>
              </div>
              <div className="flex">
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${file.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                  <ArrowUp />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${file.name} down`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowDown />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={(e) => remove(id, e.currentTarget.closest('li'))}>
                  <X />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      </Panel>

      {/* Stays in view while a long list scrolls. */}
      <aside className="space-y-8 lg:sticky lg:top-20 lg:self-start">
        <Panel label="Merge">
          <p className="text-sm text-muted-foreground">Each file becomes a bookmark in the merged PDF, so it's easy to jump between them.</p>
          <dl className="divide-y border-y text-sm">
            <Spec label="Files" className="px-0">
              <CountUp value={items.length} format={(n) => String(Math.round(n))} />
            </Spec>
            <Spec label="Total size" className="px-0" valueClassName={tooBig ? 'text-destructive' : undefined}>
              <CountUp value={total} format={formatBytes} />
            </Spec>
          </dl>
          {items.length < 2 && <p className="text-sm text-muted-foreground">Add at least one more PDF to merge.</p>}
          {tooBig && <p className="text-sm text-destructive">That's over the {formatBytes(limits.pdf_total_bytes)} limit. Remove some files to continue.</p>}
          {busy && <UploadProgress sent={sent} working="Merging…" />}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </Panel>
        <div className="space-y-2">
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
          <Button variant="outline" className="w-full" disabled={busy} onClick={() => update([])}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
