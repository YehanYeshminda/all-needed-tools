import { ArrowDown, ArrowUp, Download, FileText, GripVertical, LoaderCircle, Merge, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { CountUp } from '@/components/count-up'
import { Dropzone } from '@/components/dropzone'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Flip, gsap, useGSAP } from '@/lib/gsap'
import { cn, formatBytes } from '@/lib/utils'

const MAX_TOTAL = 50 * 1024 * 1024 // matches the server's limit
const MAX_FILES = 30
const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

type Item = { id: string; file: File }

export default function PdfMerger() {
  const [items, setItems] = useState<Item[]>([])
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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
        duration: 0.5,
        ease: 'power3.inOut',
        onEnter: (added) => gsap.fromTo(added, { autoAlpha: 0, x: -24 }, { autoAlpha: 1, x: 0, stagger: 0.05, duration: 0.4 }),
      })
    },
    { dependencies: [items], scope: root },
  )
  // First files added: the panels and rows rise in.
  useGSAP(
    () => {
      if (!items.length) return
      gsap
        .timeline()
        .from('[data-anim="panel"]', { y: 24, autoAlpha: 0, stagger: 0.1, duration: 0.55 })
        .from('[data-flip-id]', { x: -20, autoAlpha: 0, stagger: 0.05, duration: 0.4 }, '-=0.35')
    },
    { dependencies: [items.length > 0], scope: root },
  )
  useGSAP(
    () => {
      if (result) gsap.fromTo('[data-anim="download"]', { scale: 0.85, autoAlpha: 0 }, { scale: 1, autoAlpha: 1, duration: 0.5, ease: 'back.out(2.5)' })
    },
    { dependencies: [result], scope: root },
  )

  // Fade the row out first, then drop it; Flip slides the rest up into the gap.
  const remove = contextSafe((id: string, row: Element | null) => {
    gsap.to(row, { autoAlpha: 0, x: 32, duration: 0.2, ease: 'power2.in', onComplete: () => update((prev) => prev.filter((it) => it.id !== id)) })
  })

  function add(files: File[]) {
    const pdfs = files.filter(isPdf)
    if (pdfs.length < files.length) toast.error('Only PDF files can be merged. Other files were skipped.')
    const room = MAX_FILES - items.length
    if (pdfs.length > room) toast.error(`You can merge up to ${MAX_FILES} files at once.`)
    update([...items, ...pdfs.slice(0, room).map((file) => ({ id: crypto.randomUUID(), file }))])
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    update(next)
  }

  async function merge() {
    setBusy(true)
    setError('')
    const form = new FormData()
    for (const { file } of items) form.append('files', file, file.name)
    try {
      const res = await fetch('/api/pdf/merge', { method: 'POST', body: form })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: `Server error ${res.status}` }))
        return setError(err.error)
      }
      setResult(URL.createObjectURL(await res.blob()))
      toast.success('PDFs merged')
    } catch {
      setError("Couldn't reach the server. Try again.")
    } finally {
      setBusy(false)
    }
  }

  if (items.length === 0) {
    return (
      <Dropzone
        accept="application/pdf,.pdf"
        multiple
        title="Drop PDF files here, or click to choose"
        hint="Add two or more files, up to 50 MB in total"
        onFiles={add}
      />
    )
  }

  const total = items.reduce((sum, { file }) => sum + file.size, 0)
  const tooBig = total > MAX_TOTAL

  return (
    <div ref={root} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card data-anim="panel">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle>Files ({items.length})</CardTitle>
            <CardDescription>Drag to reorder. Pages are merged top to bottom.</CardDescription>
          </div>
          <Button variant="outline" size="sm" asChild>
            <label className="cursor-pointer">
              <Plus />
              Add files
              <input
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  add([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
        </CardHeader>
        <CardContent>
          <ol ref={list} className="space-y-2">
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
                  'flex items-center gap-3 rounded-lg border bg-card p-2 pr-1 transition-colors',
                  dragIndex === i && 'opacity-50',
                  overIndex === i && dragIndex !== i && 'border-primary bg-muted',
                )}
              >
                <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
                <span className="w-5 text-right text-sm tabular-nums text-muted-foreground">{i + 1}</span>
                <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-red-500/10 text-red-600 dark:text-red-400">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium" title={file.name}>{file.name}</p>
                  <p className="text-xs text-muted-foreground">{formatBytes(file.size)}</p>
                </div>
                <div className="flex shrink-0">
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
        </CardContent>
      </Card>

      <Card data-anim="panel" className="h-fit">
        <CardHeader>
          <CardTitle>Merge</CardTitle>
          <CardDescription>Each file becomes a bookmark in the merged PDF, so it's easy to jump between them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Files</p>
              <p className="mt-1 text-sm font-medium tabular-nums">
                <CountUp value={items.length} format={(n) => String(Math.round(n))} />
              </p>
            </div>
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Total size</p>
              <p className={cn('mt-1 text-sm font-medium tabular-nums', tooBig && 'text-destructive')}>
                <CountUp value={total} format={formatBytes} />
              </p>
            </div>
          </div>
          {items.length < 2 && <p className="text-sm text-muted-foreground">Add at least one more PDF to merge.</p>}
          {tooBig && <p className="text-sm text-destructive">That's over the 50 MB limit. Remove some files to continue.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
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
                {busy ? <LoaderCircle className="animate-spin" /> : <Merge />}
                {busy ? 'Merging…' : `Merge ${items.length} PDFs`}
              </Button>
            )}
            <Button variant="outline" className="w-full" onClick={() => update([])}>
              <RotateCcw />
              Start over
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
