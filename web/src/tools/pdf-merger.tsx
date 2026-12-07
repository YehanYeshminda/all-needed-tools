import { ArrowDown, ArrowUp, Download, FileText, GripVertical, LoaderCircle, Merge, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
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

  // Any change to the list makes an earlier merge out of date.
  function update(next: Item[]) {
    setItems(next)
    setResult(null)
    setError('')
  }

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
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <Card>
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
          <ol className="space-y-2">
            {items.map(({ id, file }, i) => (
              <li
                key={id}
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
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove ${file.name}`} onClick={() => update(items.filter((it) => it.id !== id))}>
                    <X />
                  </Button>
                </div>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card className="h-fit">
        <CardHeader>
          <CardTitle>Merge</CardTitle>
          <CardDescription>Each file becomes a bookmark in the merged PDF, so it's easy to jump between them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Files</p>
              <p className="mt-1 text-sm font-medium tabular-nums">{items.length}</p>
            </div>
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">Total size</p>
              <p className={cn('mt-1 text-sm font-medium tabular-nums', tooBig && 'text-destructive')}>{formatBytes(total)}</p>
            </div>
          </div>
          {items.length < 2 && <p className="text-sm text-muted-foreground">Add at least one more PDF to merge.</p>}
          {tooBig && <p className="text-sm text-destructive">That's over the 50 MB limit. Remove some files to continue.</p>}
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="space-y-2">
            {result ? (
              <Button className="w-full" asChild>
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
