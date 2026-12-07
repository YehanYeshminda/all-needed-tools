import { ArrowLeftRight, Check, Copy, Download, Eraser, FileUp, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { FieldDescription } from '@/components/ui/field'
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
const BOX = 'field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm'
const checkers = 'bg-[repeating-conic-gradient(#8882_0_25%,transparent_0_50%)] bg-size-[16px_16px]'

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
  useFitScreen(root, !!text || !!file)

  const max = limits?.text_bytes ?? Infinity // the server checks again either way
  function pick(f: File) {
    if (f.size > max) return toast.error(`That file is ${formatBytes(f.size)}. The limit is ${formatBytes(max)}.`)
    if (mode === 'encode') setFile(f)
    else f.text().then(setText) // a file of Base64 to decode
  }
  const drop = useDropTarget(([f]) => f && pick(f))

  // A picture of an image file being encoded.
  const fileUrl = useMemo(() => (file?.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file])
  useEffect(() => () => {
    if (fileUrl) URL.revokeObjectURL(fileUrl)
  }, [fileUrl])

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
  const inBytes = file && mode === 'encode' ? file.size : new Blob([text]).size
  const outBytes = binary ? binary.size : new Blob([output]).size
  const done = !!(output || binary)
  const fileInput = (
    <input
      type="file"
      className="sr-only"
      onChange={(e) => {
        const f = e.target.files?.[0]
        if (f) pick(f)
        e.target.value = ''
      }}
    />
  )

  return (
    // Exactly a screen tall on wide screens: what goes in and what comes out side by side, the settings on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <div className="grid min-h-0 gap-x-6 gap-y-6 lg:grid-cols-2">
        <section className="flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={mode === 'encode' ? 'Text or file' : 'Base64 or data: URL'}>{inBytes > 0 && formatBytes(inBytes)}</Head>
          {file ? (
            <FileCard file={file} url={fileUrl} onRemove={() => setFile(null)} />
          ) : (
            <Textarea
              aria-label={mode === 'encode' ? 'Text to encode' : 'Base64 to decode'}
              spellCheck={false}
              placeholder={mode === 'encode' ? 'Type or paste text, or drop a file here' : 'Paste Base64, e.g. SGVsbG8sIHdvcmxkIQ== or data:image/png;base64,…'}
              className={BOX}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </section>

        <section className="relative flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={mode === 'encode' ? 'Base64' : binary ? 'File' : 'Text'}>{output && `${output.length.toLocaleString()} chars`}</Head>
          {binary ? (
            <Decoded binary={binary} />
          ) : (
            <Textarea
              aria-label={mode === 'encode' ? 'Base64' : 'Decoded text'}
              readOnly
              spellCheck={false}
              placeholder={mode === 'encode' ? 'Base64 appears here as you type' : 'The decoded text appears here'}
              className={cn(BOX, 'bg-muted/40 break-all')}
              value={output}
            />
          )}
          {busy && <UploadProgress sent={sent} working={mode === 'encode' ? 'Encoding…' : 'Decoding…'} className="absolute inset-x-3 top-12 z-10 border bg-background/90 p-2 shadow-sm" />}
          {error && (
            <p role="alert" className="absolute inset-x-3 bottom-3 border border-destructive bg-background/95 p-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </section>
      </div>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Convert" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={mode} onValueChange={(v) => v && switchMode(v as Mode)}>
            <ToggleGroupItem value="encode" className="flex-1">Encode</ToggleGroupItem>
            <ToggleGroupItem value="decode" className="flex-1">Decode</ToggleGroupItem>
          </ToggleGroup>
          {mode === 'encode' && (
            <div className="grid grid-cols-2 gap-2">
              <Toggle variant="outline" size="sm" pressed={urlSafe && !dataUrl} disabled={dataUrl} onPressedChange={setUrlSafe}>
                URL-safe
              </Toggle>
              <Toggle variant="outline" size="sm" pressed={dataUrl} onPressedChange={setDataUrl}>
                data: URL
              </Toggle>
            </div>
          )}
          <FieldDescription className="text-xs">
            {mode === 'decode'
              ? 'Takes standard or URL-safe Base64, with or without = at the end, or a whole data: URL.'
              : dataUrl
                ? 'Starts with data:<type>;base64, so it can go straight into HTML or CSS.'
                : urlSafe
                  ? 'Uses - and _ instead of + and /, with no = at the end, so it fits in links and file names.'
                  : 'Standard Base64, as used in email, JSON and most APIs.'}
          </FieldDescription>
        </section>

        <section className="space-y-3">
          <Head label="Result">{done && `${formatBytes(inBytes)} → ${formatBytes(outBytes)}`}</Head>
          <Figure
            on={done}
            value={done ? <span style={{ fontSize: `${Math.min(1, 4.5 / formatBytes(outBytes).length)}em` }}>{formatBytes(outBytes)}</span> : '—'}
            label={!done ? (mode === 'encode' ? 'Type or add a file' : 'Paste some Base64') : mode === 'encode' ? 'Of Base64' : binary ? binary.type.split(';')[0] : 'Of text'}
          />
          {binary ? (
            <Button data-anim="download" className="w-full" asChild>
              <a href={binary.url} download={`decoded.${ext}`}>
                <Download />
                Download .{ext}
              </a>
            </Button>
          ) : (
            <Button className="w-full" disabled={!output} onClick={copy}>
              {copied ? <Check data-anim="copied" /> : <Copy />}
              {copied ? 'Copied' : mode === 'encode' ? 'Copy Base64' : 'Copy text'}
            </Button>
          )}
          <Button variant="outline" className="w-full" disabled={!output || busy} onClick={swap} title="Puts the result back in as the input, the other way round">
            <ArrowLeftRight />
            {mode === 'encode' ? 'Decode it back' : 'Encode it back'}
          </Button>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <FileUp />
              {mode === 'encode' ? 'Add file' : 'Open file'}
              {fileInput}
            </label>
          </Button>
          <Button variant="outline" disabled={!text && !file} onClick={() => (setText(''), setFile(null))}>
            <Eraser />
            Clear
          </Button>
        </div>
      </aside>
    </div>
  )
}

/** A file to encode, standing in for the text box: a picture of it if it's an image. */
function FileCard({ file, url, onRemove }: { file: File; url: string | null; onRemove: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col border-2 border-foreground">
      {url ? (
        <div className={cn('flex min-h-0 flex-1 items-center justify-center p-3', checkers)}>
          <img src={url} alt={file.name} className="max-h-full max-w-full object-contain" />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-(--cat) text-(--cat-fg)">
          <FileUp className="size-12" strokeWidth={1.5} />
        </div>
      )}
      <div className="flex items-center gap-3 border-t-2 border-foreground p-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={file.name}>
            {file.name}
          </p>
          <p className="font-mono text-xs text-muted-foreground uppercase">
            {file.type || 'Unknown type'} · {formatBytes(file.size)}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onRemove}>
          <X />
          Remove
        </Button>
      </div>
    </div>
  )
}

/** Decoded bytes: the picture if it's an image, with its type, pixel size and file size. */
function Decoded({ binary }: { binary: Binary }) {
  const [px, setPx] = useState('')
  const image = binary.type.startsWith('image/')
  return (
    <div className="flex min-h-0 flex-1 flex-col border-2 border-foreground">
      {image ? (
        <div className={cn('flex min-h-0 flex-1 items-center justify-center p-3', checkers)}>
          <img src={binary.url} alt="Decoded image" className="max-h-full max-w-full object-contain" onLoad={(e) => setPx(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)} />
        </div>
      ) : (
        <p className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">This isn't text, so it can't be shown here. Download it to open it.</p>
      )}
      <p className="border-t-2 border-foreground p-3 font-mono text-xs uppercase">{[binary.type.split(';')[0], image && px, formatBytes(binary.size)].filter(Boolean).join(' · ')}</p>
    </div>
  )
}

