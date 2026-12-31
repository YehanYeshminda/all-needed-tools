import { zipSync } from 'fflate'
import { Send, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { Head, workbench } from '@/components/editorial'
import { ShareLink } from '@/components/share-link'
import { UploadProgress } from '@/components/upload-progress'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { isAbort, useLimits } from '@/lib/api'
import { useIncomingFiles } from '@/lib/incoming-files'
import { EXPIRIES, share, type Expiry } from '@/lib/share'
import { formatBytes } from '@/lib/utils'

const OPENINGS = [1, 5, 20, 100]

export default function SendFiles() {
  const limits = useLimits()
  const [files, setFiles] = useState<File[]>([])
  const [hours, setHours] = useState<Expiry>(24)
  const [views, setViews] = useState(5)
  const [sent, setSent] = useState<number | null>(null)
  const [result, setResult] = useState<{ link: string; expires: Date; views: number } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const total = files.reduce((n, f) => n + f.size, 0)
  const tooBig = !!limits && total > limits.share_bytes

  function add(more: File[]) {
    setResult(null)
    setFiles((now) => [...now, ...more.filter((f) => !now.some((n) => n.name === f.name && n.size === f.size))])
  }

  useIncomingFiles(add)

  async function send() {
    const ctrl = (abort.current = new AbortController())
    setSent(0)
    try {
      // Several files go as one ZIP. Stored, not compressed: it's quick, and most files people send are compressed already.
      const [name, content] =
        files.length === 1
          ? [files[0].name, new Uint8Array(await files[0].arrayBuffer())]
          : ['files.zip', zipSync(Object.fromEntries(await Promise.all(files.map(async (f) => [f.name, new Uint8Array(await f.arrayBuffer())]))), { level: 0 })]
      const made = await share('file', name, content, { views, hours, limit: limits?.share_bytes, onProgress: setSent, signal: ctrl.signal })
      setResult({ ...made, views })
      setFiles([])
    } catch (e) {
      if (!isAbort(e)) toast.error((e as Error).message)
    } finally {
      setSent(null)
    }
  }

  return (
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        {files.length === 0 ? (
          result ? (
            <ShareLink {...result} />
          ) : (
            <Dropzone accept="" multiple title="Drop files to send" hint={`Any kind, up to ${limits ? formatBytes(limits.share_bytes) : '…'} in all. Several go as one ZIP.`} onFiles={add} />
          )
        ) : (
          <>
            <Head label={files.length === 1 ? '1 file' : `${files.length} files, sent as a ZIP`}>
              <span className={tooBig ? 'text-destructive' : undefined}>{formatBytes(total)}{tooBig && limits && ` · over ${formatBytes(limits.share_bytes)}`}</span>
            </Head>
            <ul className="min-h-0 divide-y overflow-y-auto border-b">
              {files.map((f) => (
                <li key={f.name + f.size} data-file className="flex items-center gap-3 px-2 py-2">
                  <span className="min-w-0 flex-1 truncate font-mono text-sm" title={f.name}>
                    {f.name}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground">{formatBytes(f.size)}</span>
                  <Button variant="ghost" size="icon-xs" aria-label={`Remove ${f.name}`} disabled={sent !== null} onClick={() => setFiles(files.filter((x) => x !== f))}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
            {sent !== null && <UploadProgress sent={sent} working="Saving…" />}
          </>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Link works for" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={String(hours)} onValueChange={(v) => v && setHours(Number(v) as Expiry)} aria-label="Link works for">
            {EXPIRIES.map(([h, label]) => (
              <ToggleGroupItem key={h} value={String(h)} className="flex-1">
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </section>
        <section className="space-y-3">
          <Head label="Downloads" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={String(views)} onValueChange={(v) => v && setViews(Number(v))} aria-label="Downloads">
            {OPENINGS.map((n) => (
              <ToggleGroupItem key={n} value={String(n)} className="flex-1 font-mono">
                {n}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">After the last download, or when time runs out, the files are deleted.</p>
        </section>

        <div className="mt-auto grid gap-2">
          {files.length > 0 && (
            <Button variant="outline" asChild>
              <label className="cursor-pointer">
                Add more
                <input type="file" multiple className="sr-only" onChange={(e) => {
                    add([...(e.target.files ?? [])])
                    e.target.value = ''
                  }}
                />
              </label>
            </Button>
          )}
          {sent !== null ? (
            <Button variant="outline" onClick={() => abort.current?.abort()}>
              Cancel
            </Button>
          ) : (
            <Button disabled={!files.length || tooBig} onClick={send}>
              <Send />
              Get a link
            </Button>
          )}
          {result && !files.length && (
            <Button variant="outline" onClick={() => setResult(null)}>
              Send something else
            </Button>
          )}
        </div>
      </aside>
    </div>
  )
}
