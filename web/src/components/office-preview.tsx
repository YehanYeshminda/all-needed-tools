import { useEffect, useState, type ReactNode } from 'react'
import { upload } from '@/lib/api'
import { cn } from '@/lib/utils'

/** File extensions /api/document/preview can show. */
const PREVIEWS = ['docx', 'xlsx', 'xlsb']

type Inline = { text: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean } | { picture: string }
type Block = { type: 'p'; heading?: number; marker?: string; level?: number; align?: 'center' | 'right' | 'justify'; inlines: Inline[] } | { type: 'table'; rows: { span?: number; blocks: Block[] }[][] }
type Sheet = { name: string; first_row: number; first_col: number; rows: string[][]; more_rows: boolean; more_cols: boolean }
type Preview = { kind: 'document'; blocks: Block[]; truncated: boolean } | { kind: 'spreadsheet'; sheets: Sheet[]; more_sheets: boolean }

/** A Word document or spreadsheet (by its extension `ext`) drawn from what the server read out of it; `fallback` for other files or if it can't be read. */
export function OfficePreview({ file, ext, fallback }: { file: Blob; ext: string; fallback: ReactNode }) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [failed, setFailed] = useState(false)
  const can = PREVIEWS.includes(ext)
  useEffect(() => {
    if (!can) return
    const ctrl = new AbortController()
    upload('/api/document/preview', file, { signal: ctrl.signal })
      .then(async (res) => setPreview(JSON.parse(await res.text())))
      .catch(() => !ctrl.signal.aborted && setFailed(true))
    return () => ctrl.abort()
  }, [file, can])

  if (failed || !can) return fallback
  if (!preview) return <p className="flex min-h-0 flex-1 items-center justify-center font-mono text-xs text-muted-foreground uppercase">Opening…</p>
  return preview.kind === 'document' ? <Document blocks={preview.blocks} truncated={preview.truncated} /> : <Sheets sheets={preview.sheets} more={preview.more_sheets} />
}

// ---- Documents ----

const headings = ['text-3xl font-bold tracking-tight', 'text-2xl font-bold tracking-tight', 'text-xl font-semibold', 'text-lg font-semibold', 'text-base font-semibold', 'text-sm font-semibold', 'text-sm font-semibold italic']
const aligns = { center: 'text-center', right: 'text-right', justify: 'text-justify' }

/** A document as a page: white whatever the theme, like paper. */
function Document({ blocks, truncated }: { blocks: Block[]; truncated: boolean }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-muted p-3 sm:p-5">
      <article className="mx-auto max-w-[46rem] space-y-2 bg-white px-6 py-8 text-sm leading-relaxed text-[#1a1a1a] shadow-[0_0_0_1px_#0002] sm:px-10 sm:py-12">
        <Blocks blocks={blocks} />
        {truncated && <p className="border-t pt-3 font-mono text-xs text-neutral-500 uppercase">The preview stops here; download the file for the rest.</p>}
      </article>
    </div>
  )
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((block, k) =>
    block.type === 'table' ? (
      <table key={k} className="my-3 w-full border-collapse text-xs">
        <tbody>
          {block.rows.map((row, r) => (
            <tr key={r}>
              {row.map((cell, c) => (
                <td key={c} colSpan={cell.span} className="border border-neutral-400 px-2 py-1 align-top [&_p]:my-0">
                  <Blocks blocks={cell.blocks} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    ) : (
      <Paragraph key={k} block={block} />
    ),
  )
}

function Paragraph({ block }: { block: Extract<Block, { type: 'p' }> }) {
  const Tag = block.heading === undefined ? 'p' : (`h${Math.min(block.heading + 1, 6)}` as 'h1')
  const body = block.inlines.map((inline, k) =>
    'picture' in inline ? (
      <img key={k} src={inline.picture} alt="" className="inline-block max-w-full align-middle" />
    ) : (
      <span key={k} className={cn(inline.b && 'font-bold', inline.i && 'italic', inline.u && 'underline', inline.s && 'line-through')}>
        {inline.text}
      </span>
    ),
  )
  const classes = cn('min-h-[1lh] break-words whitespace-pre-wrap', block.heading !== undefined && cn(headings[block.heading], 'pt-2'), block.align && aligns[block.align])
  if (!block.marker) return <Tag className={classes}>{body}</Tag>
  // A list item: its bullet or number hangs to the left, deeper levels further in.
  return (
    <div className="flex gap-2" style={{ paddingLeft: `${1.25 + (block.level ?? 0) * 1.5}rem` }}>
      <span className="min-w-[1.25rem] shrink-0 text-right tabular-nums">{block.marker}</span>
      <Tag className={cn(classes, 'min-w-0 flex-1')}>{body}</Tag>
    </div>
  )
}

// ---- Spreadsheets ----

/** 0 → A, 25 → Z, 26 → AA */
function column(n: number): string {
  return (n >= 26 ? column(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26))
}
const numeric = /^-?[\d.,]+%?$|^\d{4}-\d\d-\d\d/

/** A workbook: the grid of one sheet, with its row numbers and column letters, and a tab for each sheet. */
function Sheets({ sheets, more }: { sheets: Sheet[]; more: boolean }) {
  const [at, setAt] = useState(0)
  const sheet = sheets[at]
  if (!sheet) return <p className="flex min-h-0 flex-1 items-center justify-center text-sm text-muted-foreground">This workbook has no sheets with cells.</p>
  const cols = Math.max(0, ...sheet.rows.map((r) => r.length))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-auto bg-background">
        {sheet.rows.length ? (
          <table className="border-separate border-spacing-0 font-mono text-xs">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 border-r border-b bg-muted" />
                {Array.from({ length: cols }, (_, c) => (
                  <th key={c} className="sticky top-0 z-10 border-r border-b bg-muted px-2 py-0.5 font-normal text-muted-foreground">
                    {column(sheet.first_col + c)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row, r) => (
                <tr key={r}>
                  <th className="sticky left-0 z-10 border-r border-b bg-muted px-2 py-0.5 text-right font-normal text-muted-foreground tabular-nums">{sheet.first_row + r + 1}</th>
                  {Array.from({ length: cols }, (_, c) => (
                    <td key={c} title={row[c] || undefined} className={cn('max-w-[16rem] truncate border-r border-b px-2 py-0.5 whitespace-nowrap', numeric.test(row[c] ?? '') && 'text-right tabular-nums')}>
                      {row[c]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="p-6 text-center text-sm text-muted-foreground">This sheet is empty.</p>
        )}
        {(sheet.more_rows || sheet.more_cols) && <p className="sticky left-0 p-2 font-mono text-xs text-muted-foreground uppercase">Showing the first 500 rows and 50 columns. Download the file for the rest.</p>}
      </div>
      <div role="tablist" aria-label="Sheets" className="flex shrink-0 overflow-x-auto border-t-2 border-foreground">
        {sheets.map((s, k) => (
          <button
            key={s.name}
            role="tab"
            type="button"
            aria-selected={k === at}
            onClick={() => setAt(k)}
            className={cn('shrink-0 border-r px-3 py-1.5 text-xs outline-none focus-visible:bg-muted', k === at ? 'bg-foreground font-semibold text-background' : 'hover:bg-muted')}
          >
            {s.name}
          </button>
        ))}
        {more && <span className="shrink-0 px-3 py-1.5 text-xs text-muted-foreground">+ more sheets</span>}
      </div>
    </div>
  )
}
