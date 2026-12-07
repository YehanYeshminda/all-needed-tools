import { ArrowLeftRight, Check, Copy, Download, Eraser, FileUp, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { eyebrow } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { gsap, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

type Mode = 'encode' | 'decode'
/** Decoded bytes that aren't text: shown as a file to download (and previewed if they're an image). */
type Binary = { url: string; type: string; size: number }

const EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'application/pdf': 'pdf',
  'application/json': 'json',
}
const BOX = 'field-sizing-fixed h-[max(13rem,calc(100svh-27rem))] resize-none font-mono text-sm'

export default function Base64() {
  const limits = useLimits()
  const [mode, setMode] = useState<Mode>('encode')
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null) // encoding a file instead of the text
  const [urlSafe, setUrlSafe] = useState(false)
  const [dataUrl, setDataUrl] = useState(false)
  const [output, setOutput] = useState('')
  const [binary, setBinary] = useState<Binary | null>(null)
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)

  const max = limits?.text_bytes ?? Infinity // the server checks again either way
  function pick(f: File) {
    if (f.size > max) return toast.error(`That file is ${formatBytes(f.size)}. The limit is ${formatBytes(max)}.`)
    if (mode === 'encode') setFile(f)
    else f.text().then(setText) // a file of Base64 to decode
  }
  const drop = useDropTarget(([f]) => f && pick(f))

  // Convert a moment after the input stops changing.
  const binaryUrl = binary?.url
  useEffect(() => () => {
    if (binaryUrl) URL.revokeObjectURL(binaryUrl)
  }, [binaryUrl])
  useEffect(() => {
    const body = mode === 'encode' && file ? file : new Blob([text])
    const empty = !file && !text.trim()
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      if (empty) return (setOutput(''), setBinary(null), setError(''))
      if (body.size > max) return setError(`That's ${formatBytes(body.size)}. The limit is ${formatBytes(max)}.`)
      const params = new URLSearchParams()
      if (dataUrl) params.set('mime', (file?.type || 'text/plain') + (file ? '' : ';charset=utf-8'))
      else if (urlSafe) params.set('url_safe', 'true')
      setSent(0)
      try {
        const res = await upload(mode === 'encode' ? `/api/base64/encode?${params}` : '/api/base64/decode', body, { signal: ctrl.signal, onProgress: setSent })
        if (mode === 'encode' || res.type.startsWith('text/plain')) {
          setOutput(await res.text())
          setBinary(null)
        } else {
          setOutput('')
          setBinary({ url: URL.createObjectURL(res), type: res.type, size: res.size })
        }
        setError('')
      } catch (e) {
        if (isAbort(e)) return
        setError((e as Error).message)
        setOutput('')
        setBinary(null)
      } finally {
        if (!ctrl.signal.aborted) setSent(null)
      }
    }, file || empty ? 0 : 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [mode, text, file, urlSafe, dataUrl, max])

  useGSAP(
    () => {
      if (copied) gsap.fromTo('[data-anim="copied"]', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })
    },
    { dependencies: [copied], scope: root },
  )
  useGSAP(
    () => {
      if (binaryUrl) stamp('[data-anim="download"]')
    },
    { dependencies: [binaryUrl], scope: root },
  )

  function switchMode(next: Mode) {
    setMode(next)
    setFile(null)
  }
  // The output becomes the input, the other way round, e.g. to check a round trip.
  function swap() {
    setText(output)
    switchMode(mode === 'encode' ? 'decode' : 'encode')
  }
  function copy() {
    navigator.clipboard.writeText(output).then(() => {
      toast.success('Copied to clipboard')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  const busy = sent !== null
  const ext = binary ? (EXT[binary.type] ?? 'bin') : ''

  return (
    <div ref={root} className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" variant="outline" spacing={0} value={mode} onValueChange={(v) => v && switchMode(v as Mode)}>
          <ToggleGroupItem value="encode" className="px-4">Encode</ToggleGroupItem>
          <ToggleGroupItem value="decode" className="px-4">Decode</ToggleGroupItem>
        </ToggleGroup>
        {mode === 'encode' && (
          <>
            <Toggle variant="outline" pressed={urlSafe && !dataUrl} disabled={dataUrl} onPressedChange={setUrlSafe} title="Uses - and _ instead of + and /, with no = at the end, so it can go in links and file names.">
              URL-safe
            </Toggle>
            <Toggle variant="outline" pressed={dataUrl} onPressedChange={setDataUrl} title="Starts it with data:<type>;base64, so it can go straight into HTML or CSS.">
              data: URL
            </Toggle>
          </>
        )}
        <Button variant="ghost" onClick={swap} disabled={!output || busy} className="ml-auto">
          <ArrowLeftRight />
          Swap
        </Button>
      </div>

      {error && (
        <div role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-2">
        <div className="space-y-4">
          <div className="flex min-h-9 items-center justify-between gap-2 border-b pb-2">
            <Label htmlFor="b64-input" className={cn(eyebrow, 'font-normal')}>
              {mode === 'encode' ? 'Text or file' : 'Base64 or data: URL'}
            </Label>
            <div className="flex">
              <Button variant="ghost" size="sm" asChild>
                <label className="cursor-pointer">
                  <FileUp />
                  {mode === 'encode' ? 'Choose file' : 'Open file'}
                  <input
                    type="file"
                    className="sr-only"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) pick(f)
                      e.target.value = ''
                    }}
                  />
                </label>
              </Button>
              <Button variant="ghost" size="sm" onClick={() => (setText(''), setFile(null))} disabled={!text && !file}>
                <Eraser />
                Clear
              </Button>
            </div>
          </div>
          {file ? (
            // A file to encode stands in for the text box until it's removed.
            <div {...drop.props} className={cn(BOX, 'flex flex-col items-start justify-end gap-4 border-2 border-foreground bg-(--cat) p-6 font-sans text-(--cat-fg)', drop.over && 'ring-2 ring-primary')}>
              <FileUp className="size-10" strokeWidth={1.75} />
              <p className="w-full truncate text-2xl font-extrabold" title={file.name}>
                {file.name}
              </p>
              <p className="font-mono text-xs uppercase">
                {file.type || 'Unknown type'} · {formatBytes(file.size)}
              </p>
              <Button variant="outline" size="sm" onClick={() => setFile(null)} className="border-current bg-transparent text-current hover:bg-transparent hover:underline">
                <X />
                Remove file
              </Button>
            </div>
          ) : (
            <Textarea
              id="b64-input"
              {...drop.props}
              spellCheck={false}
              placeholder={mode === 'encode' ? 'Type or paste text, or drop a file here' : 'Paste Base64, e.g. SGVsbG8sIHdvcmxkIQ== or data:image/png;base64,…'}
              className={cn(BOX, drop.over && 'ring-2 ring-primary')}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </div>

        <div className="relative space-y-4">
          {busy && <UploadProgress sent={sent} working={mode === 'encode' ? 'Encoding…' : 'Decoding…'} className="absolute inset-x-3 top-16 z-10 border bg-background/90 p-2 shadow-sm" />}
          <div className="flex min-h-9 items-center justify-between border-b pb-2">
            <Label htmlFor="b64-output" className={cn(eyebrow, 'font-normal')}>
              {mode === 'encode' ? 'Base64' : binary ? 'File' : 'Text'}
              {output && <span className="ml-2 text-muted-foreground">{output.length.toLocaleString()} chars</span>}
            </Label>
            {!binary && (
              <Button variant="ghost" size="sm" disabled={!output} onClick={copy}>
                {copied ? <Check data-anim="copied" className="text-emerald-600 dark:text-emerald-400" /> : <Copy />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
          </div>
          {binary ? (
            <div className={cn(BOX, 'flex flex-col gap-4 border-2 border-foreground p-4 font-sans')}>
              {binary.type.startsWith('image/') ? (
                <div className="flex min-h-0 flex-1 items-center justify-center bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px]">
                  <img src={binary.url} alt="Decoded image" className="max-h-full max-w-full object-contain" />
                </div>
              ) : (
                <p className="flex flex-1 items-center justify-center text-center text-sm text-muted-foreground">This isn't text, so it can't be shown here. Download it to open it.</p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono text-xs uppercase">
                  {binary.type.split(';')[0]} · {formatBytes(binary.size)}
                </span>
                <Button data-anim="download" asChild>
                  <a href={binary.url} download={`decoded.${ext}`}>
                    <Download />
                    Download .{ext}
                  </a>
                </Button>
              </div>
            </div>
          ) : (
            <Textarea
              id="b64-output"
              readOnly
              spellCheck={false}
              placeholder={mode === 'encode' ? 'Base64 appears here as you type' : 'The decoded text appears here'}
              className={cn(BOX, 'bg-muted/40 break-all')}
              value={output}
            />
          )}
        </div>
      </div>
    </div>
  )
}
