import { ArrowLeftRight, Check, Copy, Download, Eraser, FileUp, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { display, Figure, Head, useFitScreen, workbench } from '@/components/editorial'
import { OfficePreview } from '@/components/office-preview'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { FieldDescription } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, upload, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { gsap, stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

type Mode = 'encode' | 'decode'
/** Decoded bytes that aren't text: a file to download, shown here too when the browser can show it. */
type Binary = { blob: Blob; url: string; type: string; size: number; name: string }

/** Text that can go in the text box (HTML and XML as their source, never run). */
const isText = (type: string) => type.startsWith('text/') || /^application\/(json|xml|javascript)\b/.test(type)
const extOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : 'bin')

/** What a file that can't be previewed here is, in words. */
const KINDS: [RegExp, string][] = [
  [/^(docx?|odt|rtf)$/, 'A word-processor document'],
  [/^(xlsx?|ods)$/, 'A spreadsheet'],
  [/^(pptx?|odp)$/, 'A slide presentation'],
  [/^(zip|rar|7z|gz|tar|bz2|xz|zst|cab)$/, 'A compressed archive'],
  [/^(exe|dll|msi|elf|dmg|deb|rpm|apk|wasm)$/, 'A program'],
  [/^(ttf|otf|woff2?)$/, 'A font'],
  [/^(epub|mobi)$/, 'An e-book'],
  [/^(sqlite|db)$/, 'A database'],
]
const BOX = 'field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm'
/** Past this many characters a text box makes the page hang (one unbroken line of Base64 is the worst), so the text is shown as a card instead. */
const LONG = 100_000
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
  const [textName, setTextName] = useState('') // decoded text's file name, e.g. decoded.csv
  const [error, setError] = useState('')
  const [sent, setSent] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  // What Base64 typed in to encode turns out to hold, when it's a file (the text it was found in, so a change hides it).
  const [inside, setInside] = useState<{ of: string; ext: string; bytes: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text || !!file)

  const max = limits?.base64_bytes ?? Infinity // the server checks again either way
  function pick(f: File) {
    if (f.size > max) return toast.error(`That file is ${formatBytes(f.size)}. The limit is ${formatBytes(max)}.`)
    if (mode === 'encode') setFile(f)
    else f.text().then(setText) // a file of Base64 to decode
  }
  useIncomingFiles(([f]) => f && pick(f))
  const drop = useDropTarget(([f]) => f && pick(f))

  // The file being encoded, to show it.
  const added = useMemo<Binary | null>(() => file && { blob: file, url: URL.createObjectURL(file), type: file.type, size: file.size, name: file.name }, [file])
  useEffect(() => () => {
    if (added) URL.revokeObjectURL(added.url)
  }, [added])

  // Base64 pasted in to encode may already be a file, like a PDF: the start of it is enough to tell.
  useEffect(() => {
    const t = text.trim()
    const head = /^data:[^,]*;base64,/i.exec(t)?.[0] ?? ''
    const b64 = t.slice(head.length).replace(/\s/g, '')
    if (mode !== 'encode' || file || b64.length < 32 || !/^[\w+/-]+=*$/.test(b64)) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      const res = await fetch('/api/base64/decode', { method: 'POST', body: head + b64.slice(0, 8192), signal: ctrl.signal }).catch(() => null)
      const ext = extOf(/filename="?([^";]+)/.exec(res?.headers.get('Content-Disposition') ?? '')?.[1] ?? '')
      if (res?.ok && ext !== 'bin' && !isText(res.headers.get('Content-Type') ?? '')) setInside({ of: text, ext, bytes: Math.floor((b64.replace(/=+$/, '').length * 3) / 4) })
    }, 300)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [mode, file, text])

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
        const name = res instanceof File ? res.name : 'decoded.bin'
        if (mode === 'encode' || isText(res.type)) {
          setOutput(await res.text())
          setBinary(null)
          setTextName(mode === 'decode' ? name : file ? `${file.name}.base64.txt` : 'base64.txt')
        } else {
          setOutput('')
          setBinary({ blob: res, url: URL.createObjectURL(res), type: res.type, size: res.size, name })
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
  function saveText() {
    const url = URL.createObjectURL(new Blob([output], { type: 'text/plain' }))
    Object.assign(document.createElement('a'), { href: url, download: textName }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  function copy() {
    copyText(output).then(() => {
      toast.success('Copied to clipboard')
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  const busy = sent !== null
  const ext = binary ? extOf(binary.name) : ''
  const saveTextToo = !!output && !!textName
  // Measured only when they change: each of these copies the whole text.
  const textBytes = useMemo(() => new Blob([text]).size, [text])
  const outputBytes = useMemo(() => new Blob([output]).size, [output])
  const inBytes = file && mode === 'encode' ? file.size : textBytes
  const outBytes = binary ? binary.size : outputBytes
  const done = !!(output || binary)
  const found = mode === 'encode' && !file && inside?.of === text ? inside : null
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
      {/* A decoded file gets the wider half, to be read. */}
      <div className={cn('grid min-h-0 grid-cols-1 gap-x-6 gap-y-6 lg:grid-cols-2', binary && 'lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]')}>
        <section className="flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={mode === 'encode' ? 'Text or file' : 'Base64 or data: URL'}>{inBytes > 0 && formatBytes(inBytes)}</Head>
          {file ? (
            added && <FileView key={added.url} binary={added} onRemove={() => setFile(null)} />
          ) : text.length > LONG ? (
            <LongText text={text} note="Too long to edit here." onRemove={() => setText('')} />
          ) : (
            <Textarea
              aria-label={mode === 'encode' ? 'Text to encode' : 'Base64 to decode'}
              spellCheck={false}
              placeholder={mode === 'encode' ? 'Type or paste text, or drop a file here' : 'Paste the Base64 of anything (text, a picture, a PDF, any attachment) or a whole data: URL'}
              className={BOX}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => {
                // Long text skips the text box: it would hang the page before onChange even fires.
                const pasted = e.clipboardData.getData('text')
                if (text.length + pasted.length <= LONG) return
                e.preventDefault()
                const { selectionStart: from, selectionEnd: to } = e.currentTarget
                setText(text.slice(0, from) + pasted + text.slice(to))
              }}
            />
          )}
        </section>

        <section className="relative flex h-[min(50svh,24rem)] min-h-0 flex-col gap-3 lg:h-auto">
          <Head label={mode === 'encode' ? 'Base64' : binary ? 'File' : 'Text'}>{output ? `${output.length.toLocaleString()} chars` : binary?.name}</Head>
          {found && (
            <div className="flex items-center gap-3 border-2 border-foreground bg-(--cat) p-3 text-(--cat-fg)">
              <p className="min-w-0 flex-1 text-sm">
                That’s already Base64, of a <b>.{found.ext}</b> file ({formatBytes(found.bytes)}). Decode it to see it.
              </p>
              <Button size="sm" onClick={() => switchMode('decode')}>
                Show it
              </Button>
            </div>
          )}
          {binary ? (
            <FileView key={binary.url} binary={binary} />
          ) : output.length > LONG ? (
            <LongText text={output} note="Showing the start. Copy or download it to get all of it." />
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
              ? 'Takes standard or URL-safe Base64, with or without = at the end, or a whole data: URL. Pictures, PDFs, Word documents, spreadsheets, slide decks, audio and video show here; any other file is named by what it is, ready to download.'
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
            value={done ? formatBytes(outBytes) : '—'}
            label={!done ? (mode === 'encode' ? 'Type or add a file' : 'Paste some Base64') : mode === 'encode' ? 'Of Base64' : binary ? `${ext.toUpperCase()} file` : 'Of text'}
          />
          {binary ? (
            <UseIn onClick={() => passOn(binary.name, binary.blob)}>
              <Button data-anim="download" className="w-full" asChild>
                <a href={binary.url} download={binary.name}>
                  <Download />
                  Download .{ext}
                </a>
              </Button>
            </UseIn>
          ) : (
            <Button className="w-full" disabled={!output} onClick={copy}>
              {copied ? <Check data-anim="copied" /> : <Copy />}
              {copied ? 'Copied' : mode === 'encode' ? 'Copy Base64' : 'Copy text'}
            </Button>
          )}
          <div className={cn('grid gap-2', saveTextToo && 'grid-cols-2')}>
            {saveTextToo && (
              <Button variant="outline" onClick={saveText} title={`Download it as ${textName}`}>
                <Download />.{extOf(textName)}
              </Button>
            )}
            <Button variant="outline" disabled={!output || busy} onClick={swap} title="Puts the result back in as the input, the other way round">
              <ArrowLeftRight />
              {mode === 'encode' ? 'Decode it back' : 'Encode it back'}
            </Button>
          </div>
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

/** Text too long for a text box: the start of it, and how long it is. */
function LongText({ text, note, onRemove }: { text: string; note: string; onRemove?: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col border-2 border-foreground">
      <pre className="min-h-0 flex-1 overflow-hidden bg-muted/40 p-3 font-mono text-sm break-all whitespace-pre-wrap [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]">{text.slice(0, 4000)}</pre>
      <div className="flex items-center gap-3 border-t-2 border-foreground p-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{text.length.toLocaleString()} characters</p>
          <p className="text-xs text-muted-foreground">{note}</p>
        </div>
        {onRemove && (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <X />
            Remove
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * A file as what it is: shown in place when the browser can show that kind of file, named by it either way.
 * Either decoded bytes, or a file added to encode (which can be removed).
 */
function FileView({ binary, onRemove }: { binary: Binary; onRemove?: () => void }) {
  const [px, setPx] = useState('')
  const [unplayable, setUnplayable] = useState(false) // a format this browser can't show after all, like TIFF or HEIC
  const type = binary.type.split(';')[0]
  const ext = extOf(binary.name)
  const kind = unplayable ? 'other' : type === 'application/pdf' ? 'pdf' : ((['image', 'audio', 'video'] as const).find((k) => type.startsWith(`${k}/`)) ?? 'other')
  const failed = () => setUnplayable(true)
  const what = KINDS.find(([re]) => re.test(ext))?.[1] ?? `A .${ext} file`
  const poster = (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 bg-(--cat) p-6 text-center text-(--cat-fg)">
      <p className={cn(display, 'text-[clamp(2.5rem,7svh,4.5rem)] leading-none')}>.{ext}</p>
      <p className="max-w-[24rem] text-sm">
        {onRemove
          ? `${ext === 'bin' ? 'A file' : what}. It can't be shown here, but it's encoded all the same.`
          : ext === 'bin'
            ? "These bytes don't start like any file type this knows. If you know what it is, download it and give it the right extension."
            : `${what}. Browsers can't show this kind of file, so download it and open it in the app it's for.`}
      </p>
    </div>
  )
  const facts = [type || 'Unknown type', kind === 'image' && px, formatBytes(binary.size)].filter(Boolean).join(' · ')
  return (
    <div className="flex min-h-0 flex-1 flex-col border-2 border-foreground">
      {kind === 'image' && (
        <div className={cn('flex min-h-0 flex-1 items-center justify-center p-3', checkers)}>
          <img src={binary.url} alt={binary.name} className="max-h-full max-w-full object-contain" onError={failed} onLoad={(e) => setPx(`${e.currentTarget.naturalWidth} × ${e.currentTarget.naturalHeight} px`)} />
        </div>
      )}
      {/* The browser's own PDF viewer: pages, zoom, search and print. */}
      {kind === 'pdf' && <iframe src={binary.url} title={binary.name} className="min-h-0 w-full flex-1 bg-muted" />}
      {kind === 'audio' && (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-(--cat) p-6">
          <audio controls src={binary.url} className="w-full" onError={failed} />
        </div>
      )}
      {kind === 'video' && (
        <div className="flex min-h-0 flex-1 items-center justify-center bg-black">
          <video controls src={binary.url} className="max-h-full max-w-full" onError={failed} />
        </div>
      )}
      {/* Word documents and spreadsheets are read on the server and drawn here. */}
      {kind === 'other' && <OfficePreview file={binary.blob} ext={ext} fallback={poster} />}
      {onRemove ? (
        <div className="flex items-center gap-3 border-t-2 border-foreground p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={binary.name}>
              {binary.name}
            </p>
            <p className="truncate font-mono text-xs text-muted-foreground uppercase">{facts}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={onRemove}>
            <X />
            Remove
          </Button>
        </div>
      ) : (
        <p className="truncate border-t-2 border-foreground p-3 font-mono text-xs uppercase" title={type}>
          {facts}
        </p>
      )}
    </div>
  )
}
