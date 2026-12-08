import { Check, Copy, Download, FileUp, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

export const ACCEPT = '.csv,.tsv,.txt,.json,.xlsx,.xls,text/csv,text/tab-separated-values,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel'

type Cell = string | number | boolean | null
type Preview = { kind: 'CSV' | 'TSV' | 'JSON' | 'Excel'; sheets: string[]; delimiter: string | null; columns: number; total_rows: number; rows: Cell[][] }
type Target = 'json' | 'csv' | 'xlsx'

const EXT: Record<Target, string> = { json: 'json', csv: 'csv', xlsx: 'xlsx' }
const SEPARATORS: [string, string][] = [
  [',', 'Comma'],
  [';', 'Semicolon'],
  ['\t', 'Tab'],
]
/** Columns drawn in the preview; the files get them all. */
const MAX_COLUMNS = 50

export default function TableConverter() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [sheet, setSheet] = useState(0)
  const [header, setHeader] = useState(true)
  const [to, setTo] = useState<Target | null>(null) // null: picked from what came in
  const [delimiter, setDelimiter] = useState(',')
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  const body = useMemo(() => file ?? (text.trim() ? new Blob([text], { type: 'text/plain' }) : null), [file, text])
  useFitScreen(root, !!body)
  const target: Target = to ?? (preview?.kind === 'CSV' || preview?.kind === 'TSV' ? 'xlsx' : 'csv')

  function open(files: File[]) {
    const f = files.find((x) => accepts(ACCEPT, x))
    if (!f) return toast.error('Open a CSV, TSV, JSON or Excel (.xlsx, .xls) file.')
    if (limits && f.size > limits.table_bytes) return toast.error(`That file is ${formatBytes(f.size)}. The limit is ${formatBytes(limits.table_bytes)}.`)
    setFile(f)
    setSheet(0)
    setTo(null)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // Read on the server: a file straight away, typed text a moment after typing stops.
  useEffect(() => {
    const ctrl = new AbortController()
    const timer = setTimeout(
      async () => {
        if (!body) return (setPreview(null), setError(''))
        if (limits && body.size > limits.table_bytes) return setError(`That's ${formatBytes(body.size)}. The limit is ${formatBytes(limits.table_bytes)}.`)
        if (file) setSent(0)
        try {
          const res = await upload(`/api/table?to=preview&sheet=${sheet}`, body, { signal: ctrl.signal, onProgress: file ? setSent : undefined })
          setPreview(JSON.parse(await res.text()))
          setError('')
        } catch (e) {
          if (isAbort(e)) return
          setPreview(null)
          setError((e as Error).message)
        } finally {
          if (!ctrl.signal.aborted) setSent(null)
        }
      },
      file ? 0 : 250,
    )
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [body, sheet, file, limits])

  async function convert() {
    if (!body) return null
    const params = new URLSearchParams({ to: target, sheet: String(sheet), header: String(header), delimiter })
    setBusy(true)
    try {
      return await upload(`/api/table?${params}`, body)
    } catch (e) {
      toast.error((e as Error).message)
      return null
    } finally {
      setBusy(false)
    }
  }
  const download = contextSafe(async () => {
    const blob = await convert()
    if (!blob) return
    const name = `${file?.name.replace(/\.[^.]+$/, '') || 'table'}${preview && preview.sheets.length > 1 ? `-${preview.sheets[sheet]}` : ''}.${EXT[target]}`
    const url = URL.createObjectURL(blob)
    Object.assign(document.createElement('a'), { href: url, download: name }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
    stamp('[data-anim="download"]')
  })
  async function copy() {
    const blob = await convert()
    if (!blob) return
    await navigator.clipboard.writeText(await blob.text())
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const rows = preview?.rows ?? []
  const [head, ...rest] = header ? rows : [null, ...rows]
  const dataRows = preview ? preview.total_rows - (header ? 1 : 0) : 0
  const columns = Math.min(preview?.columns ?? 0, MAX_COLUMNS)
  const cell = (v: Cell) => (v === null ? '' : String(v))
  const readAs = preview && (preview.kind === 'Excel' ? 'Excel workbook' : preview.kind === 'JSON' ? 'JSON' : `${preview.kind}, separated by ${SEPARATORS.find(([d]) => d === preview.delimiter)?.[1].toLowerCase() ?? `“${preview.delimiter}”`}`)

  return (
    // Exactly a screen tall on wide screens: what came in and the table it makes on the left, what to turn it into on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={file ? 'File' : 'Paste or drop'}>{file ? formatBytes(file.size) : 'CSV, TSV or JSON text, or a CSV, JSON or Excel file'}</Head>
        {file ? (
          <div className="flex items-center gap-3 border-2 border-foreground px-3 py-2.5">
            <p className="min-w-0 flex-1 truncate font-mono text-sm" title={file.name}>
              {file.name}
            </p>
            <Button variant="ghost" size="icon-xs" aria-label="Remove the file" onClick={() => (setFile(null), setTo(null))}>
              <X />
            </Button>
          </div>
        ) : (
          <Textarea aria-label="Table as text" spellCheck={false} placeholder={'name,email,joined\nAnn,ann@example.com,2024-03-01\n\nor [{"name": "Ann"}, …]'} className="field-sizing-fixed h-28 shrink-0 resize-none font-mono text-xs" value={text} onChange={(e) => (setText(e.target.value), setSheet(0))} />
        )}
        {sent !== null && <UploadProgress sent={sent} working="Reading the table…" />}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}

        <Head label="Table">{preview && `${dataRows.toLocaleString()} ${dataRows === 1 ? 'row' : 'rows'} × ${preview.columns.toLocaleString()} ${preview.columns === 1 ? 'column' : 'columns'}`}</Head>
        <div className="max-h-[65svh] min-h-64 flex-1 overflow-auto border-2 border-foreground lg:max-h-none lg:min-h-0">
          {preview && preview.columns > 0 ? (
            <table className="w-max min-w-full border-collapse font-mono text-xs">
              <thead className="sticky top-0 bg-(--cat) text-(--cat-fg)">
                <tr>
                  <th className="w-10 px-2 py-1.5 text-right font-normal opacity-60">#</th>
                  {Array.from({ length: columns }, (_, c) => (
                    <th key={c} className="max-w-60 truncate px-2 py-1.5 text-left font-semibold">
                      {head ? cell(head[c]) || `column_${c + 1}` : `Column ${c + 1}`}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rest.map((row, r) => (
                  <tr key={r} className="border-b border-foreground/10 even:bg-muted/40">
                    <td className="px-2 py-1 text-right text-muted-foreground tabular-nums">{r + 1}</td>
                    {Array.from({ length: columns }, (_, c) => (
                      <td key={c} className={cn('max-w-60 truncate px-2 py-1', typeof row?.[c] === 'number' && 'text-right tabular-nums')} title={cell(row?.[c] ?? null)}>
                        {cell(row?.[c] ?? null)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="p-4 text-sm text-muted-foreground">{body ? (sent === null && !error ? 'This has no rows.' : '') : 'The table shows here, so you can check it was read right before converting.'}</p>
          )}
        </div>
        {preview && (dataRows > rest.length || preview.columns > MAX_COLUMNS) && <p className="text-xs text-muted-foreground">Showing the first {rest.length} rows{preview.columns > MAX_COLUMNS ? ` and ${MAX_COLUMNS} columns` : ''}. The converted file has them all.</p>}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Read as">{readAs}</Head>
          {preview && preview.sheets.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sheet">
              {preview.sheets.map((name, i) => (
                <button key={i} type="button" aria-pressed={sheet === i} onClick={() => setSheet(i)} className={cn('max-w-full truncate border-2 px-2 py-1 text-xs', sheet === i ? 'border-foreground bg-(--cat) font-semibold text-(--cat-fg)' : 'border-foreground/15 hover:border-foreground')}>
                  {name}
                </button>
              ))}
            </div>
          )}
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={header ? 'names' : 'data'} onValueChange={(v) => v && setHeader(v === 'names')} aria-label="First row">
            <ToggleGroupItem value="names" className="flex-1">First row is names</ToggleGroupItem>
            <ToggleGroupItem value="data" className="flex-1">All data</ToggleGroupItem>
          </ToggleGroup>
        </section>

        <section className="space-y-3">
          <Head label="Convert to" />
          <ToggleGroup type="single" variant="outline" spacing={0} className="w-full" value={target} onValueChange={(v) => v && setTo(v as Target)} aria-label="Convert to">
            <ToggleGroupItem value="json" className="flex-1">JSON</ToggleGroupItem>
            <ToggleGroupItem value="csv" className="flex-1">CSV</ToggleGroupItem>
            <ToggleGroupItem value="xlsx" className="flex-1">Excel</ToggleGroupItem>
          </ToggleGroup>
          {target === 'csv' && (
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={delimiter} onValueChange={(v) => v && setDelimiter(v)} aria-label="Separate with">
              {SEPARATORS.map(([d, name]) => (
                <ToggleGroupItem key={name} value={d} className="flex-1">
                  {name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}
          <p className="text-xs text-muted-foreground">
            {target === 'json' ? (header ? 'A list of objects, one per row, named by the first row. Numbers and true/false stay typed.' : 'A list of lists, one per row.') : target === 'csv' ? 'Excel in much of Europe expects semicolons.' : 'One sheet, the first row in bold and kept in view while scrolling. Numbers stay numbers.'}
          </p>
          <Button data-anim="download" className="w-full" disabled={!preview || busy} onClick={download}>
            <Download />
            {busy ? 'Converting…' : `Download .${EXT[target]}`}
          </Button>
          {target !== 'xlsx' && (
            <Button variant="outline" className="w-full" disabled={!preview || busy} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : `Copy the ${target.toUpperCase()}`}
            </Button>
          )}
        </section>

        <Button variant="outline" asChild className="mt-auto">
          <label className="cursor-pointer">
            <FileUp />
            Open file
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
      </aside>
    </div>
  )
}
