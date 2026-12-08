import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { pad } from '@/components/editorial'
import { upload } from '@/lib/api'
import { cn } from '@/lib/utils'

/** File extensions /api/document/preview can show. */
const PREVIEWS = ['docx', 'xlsx', 'xlsb', 'xls', 'pptx']

type Inline = { text: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean } | { picture: string }
type Block = { type: 'p'; heading?: number; marker?: string; level?: number; align?: 'center' | 'right' | 'justify'; inlines: Inline[] } | { type: 'table'; rows: { span?: number; blocks: Block[] }[][] }
type Sheet = { name: string; first_row: number; first_col: number; rows: string[][]; more_rows: boolean; more_cols: boolean }
/** Slides: positions and sizes are percentages of the slide's width (x, w) and height (y, h); text sizes of its height. */
type Para = { align?: 'center' | 'right' | 'justify'; bullet?: string; level?: number; size: number; runs: { text: string; size: number; color?: string; b?: boolean; i?: boolean; u?: boolean; s?: boolean }[] }
type Shape = {
  x: number
  y: number
  w: number
  h: number
  rot?: number
  fill?: string
  round?: 'ellipse' | 'round'
  picture?: string
  anchor?: 'top' | 'middle' | 'bottom'
  paragraphs?: Para[]
  table?: { span?: number; rows?: number; merged?: boolean; fill?: string; paragraphs: Para[] }[][]
}
type Slide = { background?: string; picture?: string; hidden?: boolean; shapes: Shape[] }
type Preview = { kind: 'document'; blocks: Block[]; truncated: boolean } | { kind: 'spreadsheet'; sheets: Sheet[]; more_sheets: boolean } | { kind: 'slides'; ratio: number; slides: Slide[]; more_slides: boolean }

/** A Word document, spreadsheet or slide deck (by its extension `ext`) drawn from what the server read out of it; `fallback` for other files or if it can't be read. */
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
  if (preview.kind === 'slides') return <Slides ratio={preview.ratio} slides={preview.slides} more={preview.more_slides} />
  return preview.kind === 'document' ? <Document blocks={preview.blocks} truncated={preview.truncated} /> : <Sheets sheets={preview.sheets} more={preview.more_sheets} />
}

// ---- Slides ----

/** A deck as its slides, one under another. Each slide is a size container, so everything on it scales with it (cqw, cqh). */
function Slides({ ratio, slides, more }: { ratio: number; slides: Slide[]; more: boolean }) {
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-muted p-3 sm:p-5">
      {slides.map((slide, k) => (
        <figure key={k} className="space-y-1.5">
          <figcaption className="font-mono text-xs text-muted-foreground uppercase">
            {pad(k + 1)}
            {slide.hidden && ' · Hidden in the show'}
          </figcaption>
          <div
            className={cn("relative overflow-hidden bg-cover bg-center font-['Calibri','Carlito',Arial,sans-serif] text-black shadow-[0_0_0_1px_#0002] [container-type:size]", slide.hidden && 'opacity-60')}
            style={{ aspectRatio: ratio, backgroundColor: slide.background ?? '#fff', backgroundImage: slide.picture ? `url(${slide.picture})` : undefined }}
          >
            {slide.shapes.map((shape, s) => (
              <SlideShape key={s} shape={shape} />
            ))}
          </div>
        </figure>
      ))}
      {more && <p className="font-mono text-xs text-muted-foreground uppercase">The preview stops at 100 slides. Download the file for the rest.</p>}
    </div>
  )
}

function SlideShape({ shape }: { shape: Shape }) {
  const box: CSSProperties = {
    left: `${shape.x}%`,
    top: `${shape.y}%`,
    width: `${shape.w}%`,
    height: `${shape.h}%`,
    rotate: shape.rot ? `${shape.rot}deg` : undefined,
    backgroundColor: shape.fill,
    borderRadius: shape.round === 'ellipse' ? '50%' : shape.round === 'round' ? '0.8cqh' : undefined,
  }
  return (
    <div className="absolute" style={box}>
      {shape.picture && <img src={shape.picture} alt="" className="absolute inset-0 size-full" />}
      {shape.table ? (
        <table className="absolute inset-0 size-full border-collapse">
          <tbody>
            {shape.table.map((row, r) => (
              <tr key={r}>
                {row.map((cell, c) =>
                  cell.merged ? null : (
                    <td key={c} colSpan={cell.span} rowSpan={cell.rows} className="border border-black/25 px-[0.6cqw] py-[0.4cqh] align-top" style={{ backgroundColor: cell.fill }}>
                      {cell.paragraphs.map((p, k) => (
                        <SlideParagraph key={k} p={p} />
                      ))}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !!shape.paragraphs?.length && (
          <div className={cn('absolute inset-0 flex flex-col px-[0.75cqw] py-[0.65cqh]', shape.anchor === 'middle' && 'justify-center', shape.anchor === 'bottom' && 'justify-end')}>
            {shape.paragraphs.map((p, k) => (
              <SlideParagraph key={k} p={p} />
            ))}
          </div>
        )
      )}
    </div>
  )
}

function SlideParagraph({ p }: { p: Para }) {
  const first = p.runs[0]
  const text = p.runs.map((r, k) => (
    <span key={k} className={cn(r.b && 'font-bold', r.i && 'italic', r.u && 'underline', r.s && 'line-through')} style={{ fontSize: `${r.size}cqh`, color: r.color }}>
      {r.text}
    </span>
  ))
  return (
    <div className={cn('flex min-h-[1lh] leading-[1.15]', p.align === 'center' && 'justify-center', p.align === 'right' && 'justify-end')} style={{ fontSize: `${p.size}cqh`, paddingLeft: p.level ? `${p.level * 3.5}cqw` : undefined }}>
      {/* The bullet hangs, so wrapped lines line up with the text. */}
      {p.bullet && (
        <span className="shrink-0 pr-[0.6em]" style={{ fontSize: `${first?.size ?? p.size}cqh`, color: first?.color }}>
          {p.bullet}
        </span>
      )}
      <p className={cn('min-w-0 break-words whitespace-pre-wrap', p.align && aligns[p.align], !p.bullet && !p.align && 'flex-1')}>{text}</p>
    </div>
  )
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
      <div role="tablist" aria-label="Sheets" className="scrollbar-ink flex shrink-0 overflow-x-auto border-t-2 border-foreground">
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
