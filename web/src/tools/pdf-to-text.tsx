import { Check, Copy, Download, Plus, RotateCcw } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { eyebrow, Figure, Head, Panel, Spec, useFitScreen, workbench } from '@/components/editorial'
import { compact } from '@/components/pdf-pages'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Toggle } from '@/components/ui/toggle'
import { upload, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { gsap, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { PDFS as ACCEPT, isPdf } from '@/lib/formats'

/** Lines broken only to fit the page, joined back into paragraphs; blank lines stay. A hyphen at a line's end joins the word. */
const unwrap = (text: string) => text.replace(/([^\n])\n(?=[^\n])/g, (_, c: string) => (c === '-' ? '' : `${c} `))

export default function PdfToText() {
  const limits = useLimits()
  const [file, setFile] = useState<File | null>(null)
  const [pages, setPages] = useState<string[] | null>(null)
  const [reading, setReading] = useState<number | null>(null)
  const [error, setError] = useState('')
  const [join, setJoin] = useState(false)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!pages)

  const reads = useRef(0) // only the latest PDF's text counts, if two are opened quickly
  async function open(files: File[]) {
    const pdf = files.find(isPdf)
    if (!pdf) return toast.error('Only PDF files can be read.')
    if (limits && pdf.size > limits.pdf_total_bytes) return toast.error(`That file is ${formatBytes(pdf.size)}. The limit is ${formatBytes(limits.pdf_total_bytes)}.`)
    setFile(pdf)
    setPages(null) // the last PDF's text isn't this one's
    setReading(0)
    setError('')
    const n = ++reads.current
    try {
      const blob = await upload('/api/pdf/text', pdf, { onProgress: (s) => n === reads.current && setReading(s) })
      const text = (JSON.parse(await blob.text()) as { pages: string[] }).pages
      if (n === reads.current) setPages(text)
    } catch (e) {
      if (n === reads.current) setError((e as Error).message)
    } finally {
      if (n === reads.current) setReading(null)
    }
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  useGSAP(() => void (copied && gsap.fromTo('[data-anim="copied"]', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })), { dependencies: [copied], scope: root })

  const shown = useMemo(() => (pages ?? []).map((p) => (join ? unwrap(p) : p)), [pages, join])
  const all = useMemo(() => shown.map((p, i) => (shown.length > 1 ? `--- Page ${i + 1} ---\n\n${p}` : p)).join('\n\n'), [shown])
  // Counted in the pages' own text, not the page headings added for copying.
  const body = useMemo(() => shown.join('\n\n'), [shown])
  const words = useMemo(() => body.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0, [body])
  const empty = shown.flatMap((p, i) => (p.trim() ? [] : [i + 1]))

  if (!pages || !file) {
    return reading !== null && file ? (
      <Panel label="Reading" aside={<span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{file.name}</span>}>
        <UploadProgress sent={reading} working="Reading the text…" />
      </Panel>
    ) : (
      <div className="space-y-4">
        <Dropzone accept={ACCEPT} title="Drop a PDF here" hint="Its text comes out page by page, ready to copy or save. Scanned pages have no text to read." onFiles={open} />
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
    )
  }

  const stem = file.name.replace(/\.pdf$/i, '')
  function copy() {
    copyText(all).then(() => {
      toast.success('Copied to clipboard')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  const save = (hand: typeof saveAs) => hand(`${stem}.txt`, new Blob([all], { type: 'text/plain;charset=utf-8' }))

  return (
    // Exactly a screen tall on wide screens: the text, page by page, on the left (scrolling on its own); counts and saving on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label="Text">
          <span className="min-w-0 truncate" title={file.name}>
            {file.name}
          </span>
        </Head>
        <div className="max-h-[65svh] min-h-80 flex-1 overflow-y-auto border-2 border-foreground lg:max-h-none lg:min-h-0">
          {shown.map((text, i) => (
            <article key={i} className="border-b border-dashed border-foreground/30 px-5 py-4 last:border-b-0">
              <h3 className={cn(eyebrow, 'mb-2 text-muted-foreground')}>Page {i + 1}</h3>
              {text.trim() ? <p className="text-[0.95rem] leading-relaxed break-words whitespace-pre-wrap">{text}</p> : <p className="text-sm text-muted-foreground italic">No text on this page. It may be a scanned picture.</p>}
            </article>
          ))}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Found" />
          <Figure on={words > 0} value={words.toLocaleString()} label={words === 1 ? 'Word' : 'Words'} />
          <dl className="divide-y border-b text-sm">
            <Spec label="Pages" className="px-0 py-1.5">{pages.length}</Spec>
            <Spec label="Characters" className="px-0 py-1.5">{shown.reduce((n, p) => n + p.length, 0).toLocaleString()}</Spec>
            <Spec label="Without text" className="px-0 py-1.5" valueClassName={cn(empty.length > 0 && 'text-destructive')}>
              {empty.length ? compact(empty).replaceAll(',', ', ') : 'None'}
            </Spec>
          </dl>
          {empty.length === pages.length && <p className="text-xs text-muted-foreground">This PDF is pictures of pages, with no text in it. A scan needs text recognition (OCR) first.</p>}
        </section>

        <section className="space-y-3">
          <Head label="Lines" />
          <Toggle variant="outline" size="sm" pressed={join} onPressedChange={setJoin} className="w-full">
            Join lines into paragraphs
          </Toggle>
          <p className="text-xs text-muted-foreground">PDFs break lines to fit the page. Joining them makes the text easier to paste into a document.</p>
        </section>

        <section className="space-y-2">
          <Button className="w-full" disabled={!words} onClick={copy}>
            {copied ? <Check data-anim="copied" /> : <Copy />}
            {copied ? 'Copied' : 'Copy all text'}
          </Button>
          <UseIn disabled={!words} onClick={() => save(passOn)}>
            <Button variant="outline" className="w-full" disabled={!words} onClick={() => save(saveAs)}>
              <Download />
              Download .txt
            </Button>
          </UseIn>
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
          <Button variant="outline" onClick={() => (setPages(null), setFile(null))}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
