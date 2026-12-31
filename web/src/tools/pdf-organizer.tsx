import { ArrowLeft, ArrowLeftRight, ArrowRight, Download, Plus, RotateCcw, RotateCcwSquare, RotateCwSquare, Undo2, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { type Doc, Page, pageGrid, PdfStart, useOpenPdf } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { upload } from '@/lib/api'
import { Flip, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { PDFS as ACCEPT } from '@/lib/formats'

/** A page of the original (numbered from 1), where it now sits, turned clockwise by `turn` degrees, or taken out. */
type Item = { n: number; turn: number; removed: boolean }

const fresh = (doc: Doc): Item[] => doc.pages.map((_, i) => ({ n: i + 1, turn: 0, removed: false }))
// Kept as turned so far (−90 after one turn left), so a page always spins the short way; `norm` gives 0, 90, 180 or 270.
const turned = (turn: number, by: number) => turn + by
const norm = (turn: number) => ((turn % 360) + 360) % 360

export default function PdfOrganizer() {
  const [items, setItems] = useState<Item[]>([])
  const { doc, setDoc, reading, error, open } = useOpenPdf('organized', (d) => setItems(fresh(d)))
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  const [overIndex, setOverIndex] = useState<number | null>(null)
  const [sent, setSent] = useState<number | null>(null) // upload progress while saving
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const flipState = useRef<ReturnType<typeof Flip.getState>>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useIncomingFiles(open)
  const drop = useDropTarget(open)
  useFitScreen(root, !!doc)

  // Pages that change places glide there: remember where every tile is before React moves them.
  function reorder(next: (prev: Item[]) => Item[]) {
    if (list.current) flipState.current = Flip.getState(list.current.querySelectorAll('[data-flip-id]'))
    setItems(next)
  }
  useGSAP(
    () => {
      const state = flipState.current
      if (!state) return
      flipState.current = null
      Flip.from(state, { targets: list.current?.querySelectorAll('[data-flip-id]'), duration: 0.3, ease: 'power3.inOut' })
    },
    { dependencies: [items], scope: root },
  )

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length || from === to) return
    reorder((prev) => {
      const next = [...prev]
      next.splice(to, 0, ...next.splice(from, 1))
      return next
    })
  }
  const change = (i: number, patch: (it: Item) => Partial<Item>) => setItems((prev) => prev.map((it, k) => (k === i ? { ...it, ...patch(it) } : it)))

  const run = contextSafe(async (hand: typeof saveAs) => {
    if (!doc) return
    setSent(0)
    try {
      const order = items.filter((it) => !it.removed).map((it) => (norm(it.turn) ? `${it.n}:${norm(it.turn)}` : `${it.n}`))
      const blob = await upload(`/api/pdf/organize?${new URLSearchParams({ order: order.join(',') })}`, doc.file, { onProgress: setSent })
      await hand(`${doc.file.name.replace(/\.pdf$/i, '')}-organized.pdf`, blob)
      stamp('[data-anim="download"]')
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  if (!doc) return <PdfStart reading={reading} error={error} hint="Then turn, remove and drag pages into a new order." onFiles={open} />

  const kept = items.filter((it) => !it.removed)
  const removed = items.length - kept.length
  const turnedCount = kept.filter((it) => norm(it.turn)).length
  const changed = items.some((it, i) => it.n !== i + 1 || norm(it.turn) || it.removed)
  const busy = sent !== null

  return (
    // Exactly a screen tall on wide screens: the pages on the left (scrolling on their own), the changes on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`Pages · ${pad(items.length)}`}>Drag to reorder · numbers are the original pages</Head>
        {reading && <UploadProgress sent={reading.sent} working="Drawing the pages…" />}
        <ol ref={list} className={pageGrid}>
          {items.map((it, i) => (
            <li
              key={it.n}
              data-flip-id={it.n}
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
              className={cn('cursor-grab transition-[opacity,box-shadow] active:cursor-grabbing', dragIndex === i && 'opacity-40', overIndex === i && dragIndex !== null && dragIndex !== i && (dragIndex < i ? 'shadow-[6px_0_0_var(--cat)]' : 'shadow-[-6px_0_0_var(--cat)]'))}
            >
              <Page n={it.n} size={doc.pages[it.n - 1]} thumb={doc.thumbs[it.n - 1]} fill={it.removed ? 'off' : 'none'} turn={it.turn} note={it.removed ? 'Removed' : norm(it.turn) ? `Turned ${norm(it.turn)}°` : undefined} />
              <div className="mt-1 flex justify-center">
                <Button variant="ghost" size="icon-xs" aria-label={`Move page ${it.n} earlier`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                  <ArrowLeft />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={`Turn page ${it.n} clockwise`} disabled={it.removed} onClick={() => change(i, (p) => ({ turn: turned(p.turn, 90) }))}>
                  <RotateCwSquare />
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={it.removed ? `Put page ${it.n} back` : `Remove page ${it.n}`} onClick={() => change(i, (p) => ({ removed: !p.removed }))}>
                  {it.removed ? <Undo2 /> : <X />}
                </Button>
                <Button variant="ghost" size="icon-xs" aria-label={`Move page ${it.n} later`} disabled={i === items.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowRight />
                </Button>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="New PDF">{changed && `${removed} removed · ${turnedCount} turned`}</Head>
          <Figure on={kept.length > 0} value={pad(kept.length)} label={kept.length ? `${kept.length === 1 ? 'Page' : 'Pages'} in the new PDF` : 'Put a page back to save'} />
          <UseIn disabled={busy || !kept.length || !changed} onClick={() => run(passOn)}>
            <Button data-anim="download" className="w-full" disabled={busy || !kept.length || !changed} onClick={() => run(saveAs)}>
              <Download />
              {busy ? 'Saving…' : changed ? 'Save PDF' : 'Change something first'}
            </Button>
          </UseIn>
          {busy && <UploadProgress sent={sent} working="Saving…" />}
        </section>

        <section className="space-y-3">
          <Head label="All pages" />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" size="sm" onClick={() => setItems((prev) => prev.map((it) => ({ ...it, turn: turned(it.turn, -90) })))}>
              <RotateCcwSquare />
              Turn left
            </Button>
            <Button variant="outline" size="sm" onClick={() => setItems((prev) => prev.map((it) => ({ ...it, turn: turned(it.turn, 90) })))}>
              <RotateCwSquare />
              Turn right
            </Button>
            <Button variant="outline" size="sm" onClick={() => reorder((prev) => [...prev].reverse())}>
              <ArrowLeftRight />
              Reverse
            </Button>
            <Button variant="outline" size="sm" disabled={!changed} onClick={() => reorder(() => fresh(doc))}>
              <Undo2 />
              Undo all
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Drag pages, or use the arrows under them, to put them in a new order. Removed pages stay faded until you save, so you can put them back.</p>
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
          <Button variant="outline" onClick={() => setDoc(null)}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
