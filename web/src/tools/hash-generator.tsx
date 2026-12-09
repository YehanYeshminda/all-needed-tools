import { Check, Copy, Eraser, FileUp, Type } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { upload, useAnswer, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'

type Hashes = { size: number; md5: string; sha1: string; sha256: string; sha512: string; crc32: string }
const ALGORITHMS = [
  ['sha256', 'SHA-256'],
  ['sha512', 'SHA-512'],
  ['sha1', 'SHA-1'],
  ['md5', 'MD5'],
  ['crc32', 'CRC32'],
] as const

export default function HashGenerator() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [fileHashes, setFileHashes] = useState<Hashes | null>(null)
  const [sent, setSent] = useState<number | null>(null)
  const [upper, setUpper] = useState(false)
  const [expected, setExpected] = useState('')
  const [copied, setCopied] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const job = useRef(0) // only the latest file's answer counts
  useFitScreen(root, !!text || !!file)
  const typed = useAnswer<Hashes>('/api/hash', file || !text ? null : text)
  const hashes = file ? fileHashes : typed.data

  async function open([f]: File[]) {
    if (!f) return
    if (limits && f.size > limits.hash_bytes) return toast.error(`That file is ${formatBytes(f.size)}. The limit is ${formatBytes(limits.hash_bytes)}.`)
    const mine = ++job.current
    setFile(f)
    setFileHashes(null)
    setSent(0)
    try {
      const answer = JSON.parse(await (await upload('/api/hash', f, { onProgress: (s) => mine === job.current && setSent(s) })).text())
      if (mine === job.current) setFileHashes(answer)
    } catch (e) {
      if (mine === job.current) toast.error((e as Error).message)
    } finally {
      if (mine === job.current) setSent(null)
    }
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  function clear() {
    job.current++
    setFile(null)
    setFileHashes(null)
    setSent(null)
    setText('')
  }
  function copy(value: string) {
    copyText(value).then(() => {
      setCopied(value)
      setTimeout(() => setCopied(''), 1500)
    })
  }

  // A pasted checksum line ("hash  file.zip") counts by its first word, in any case.
  const want = expected.trim().split(/\s+/)[0].toLowerCase()
  const match = hashes && want ? ALGORITHMS.find(([key]) => hashes[key] === want) : undefined
  const show = (v: string) => (upper ? v.toUpperCase() : v)

  return (
    // Exactly a screen tall on wide screens: what's hashed and its hashes on the left, checking and options on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={file ? 'File' : 'Text'}>{file ? formatBytes(file.size) : 'Hashed as you type, or drop any file'}</Head>
        {file ? (
          <div className="flex min-h-28 flex-col justify-center gap-3 border-2 border-foreground p-4">
            <p className="truncate font-mono text-sm" title={file.name}>
              {file.name}
            </p>
            {sent !== null ? <UploadProgress sent={sent} working="Hashing…" /> : <p className="text-xs text-muted-foreground">Read straight through, never stored.</p>}
          </div>
        ) : (
          <Textarea aria-label="Text to hash" placeholder="Type or paste text, or drop a file of any kind and size to check a download." className="field-sizing-fixed h-36 shrink-0 resize-none font-mono text-sm lg:h-auto lg:min-h-28 lg:flex-1" value={text} onChange={(e) => setText(e.target.value)} />
        )}
        {typed.error && !file && (
          <p role="alert" className="text-sm text-destructive">
            {typed.error}
          </p>
        )}

        <Head label="Hashes">{hashes && !file && `${hashes.size.toLocaleString()} bytes as UTF-8`}</Head>
        <dl className="divide-y border-b">
          {ALGORITHMS.map(([key, name]) => (
            <div key={key} className={cn('flex items-start gap-3 px-2 py-2', match?.[0] === key && 'bg-(--cat) text-(--cat-fg)')}>
              <dt className="w-16 shrink-0 pt-0.5 font-mono text-xs uppercase">{name}</dt>
              <dd className={cn('min-w-0 flex-1 font-mono text-sm break-all', !hashes && 'text-muted-foreground')}>{hashes ? show(hashes[key]) : '—'}</dd>
              <Button variant="ghost" size="icon-xs" aria-label={`Copy ${name}`} disabled={!hashes} onClick={() => hashes && copy(show(hashes[key]))}>
                {hashes && copied === show(hashes[key]) ? <Check /> : <Copy />}
              </Button>
            </div>
          ))}
        </dl>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Check a download" />
          <Input aria-label="The hash you expect" placeholder="Paste the hash the website gives" className="font-mono text-xs" value={expected} onChange={(e) => setExpected(e.target.value)} />
          {want && hashes && (
            <p role="status" className={cn('px-3 py-2 text-sm', match ? 'bg-(--cat) font-semibold text-(--cat-fg)' : 'border-2 border-destructive text-destructive')}>
              {match ? `It matches the ${match[1]}. The file is the one they published.` : 'No match. The file may be damaged or changed, or the hash was copied only in part.'}
            </p>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Letters" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={upper ? 'upper' : 'lower'} onValueChange={(v) => v && setUpper(v === 'upper')} aria-label="Letters">
            <ToggleGroupItem value="lower" className="flex-1 font-mono">a3f9…</ToggleGroupItem>
            <ToggleGroupItem value="upper" className="flex-1 font-mono">A3F9…</ToggleGroupItem>
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">MD5 and SHA-1 are fine for spotting a broken download, but not for security. Use SHA-256 for that.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <FileUp />
              Open file
              <input
                type="file"
                className="sr-only"
                onChange={(e) => {
                  open([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
          <Button variant="outline" disabled={!text && !file} onClick={clear}>
            {file ? <Type /> : <Eraser />}
            {file ? 'Text instead' : 'Clear'}
          </Button>
        </div>
      </aside>
    </div>
  )
}
