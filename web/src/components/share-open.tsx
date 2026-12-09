import { Check, Copy, Download, Eye } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Head } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Link } from '@/lib/router'
import { formatWhen, openShare, shareInfo, type ShareInfo } from '@/lib/share'
import { formatBytes } from '@/lib/utils'

/** /s/{id}#{key}: what someone sees when they open a link from Send files or One-time secret. */
export function ShareOpen({ id }: { id: string }) {
  // Read once: after opening, the key is taken out of the address bar so it doesn't linger in history.
  const [key] = useState(() => location.hash.slice(1))
  const [info, setInfo] = useState<ShareInfo | null>(null)
  const [error, setError] = useState(key ? '' : 'This link is missing its key, the part after #. Ask for the whole link again.')
  const [busy, setBusy] = useState(false)
  const [secret, setSecret] = useState<string | null>(null)
  const [left, setLeft] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (key) shareInfo(id).then(setInfo, (e) => setError((e as Error).message))
  }, [id, key])

  async function open() {
    setBusy(true)
    try {
      const got = await openShare(id, key)
      history.replaceState(null, '', location.pathname)
      setLeft(got.left)
      if (info?.kind === 'secret') return setSecret(new TextDecoder().decode(got.content))
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([got.content as Uint8Array<ArrayBuffer>]))
      a.download = got.name || 'download'
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (error)
    return (
      <div className="max-w-xl space-y-4">
        <p role="alert" className="border-2 border-destructive px-3 py-2 text-sm text-destructive">
          {error}
        </p>
        <Link href="/send-files" className="font-semibold underline decoration-2 underline-offset-4">
          Send something yourself
        </Link>
      </div>
    )
  if (!info) return null

  const isSecret = info.kind === 'secret'
  return (
    <div data-cat="Share" className="max-w-xl space-y-4">
      <Head label={isSecret ? 'A secret for you' : 'A file for you'}>{!isSecret && formatBytes(info.size)}</Head>
      {secret !== null ? (
        <>
          <pre className="max-h-[50svh] overflow-auto border-2 border-foreground p-3 font-mono text-sm break-all whitespace-pre-wrap">{secret}</pre>
          <Button
            onClick={() =>
              navigator.clipboard.writeText(secret).then(() => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              })
            }
          >
            {copied ? <Check /> : <Copy />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <p className="bg-(--cat) px-3 py-2 text-sm text-(--cat-fg)">It's been deleted from our server. Copy it now: this page is the only place it's left.</p>
        </>
      ) : (
        <>
          <p className="text-sm">
            {isSecret ? 'It can be shown once. After that it is deleted, so be ready to copy it.' : `It can be downloaded ${info.views_left === 1 ? 'once' : `${info.views_left} times`}`}
            {!isSecret && `, until ${formatWhen(new Date(info.expires_at))}.`}
          </p>
          <Button disabled={busy || left === 0} onClick={open}>
            {isSecret ? <Eye /> : <Download />}
            {busy ? 'Opening…' : isSecret ? 'Show the secret' : 'Download'}
          </Button>
          {left !== null && <p className="text-sm text-muted-foreground">{left > 0 ? `Downloaded. ${left} more allowed.` : 'Downloaded. That was the last one, so it’s been deleted.'}</p>}
        </>
      )}
      <p className="text-xs text-muted-foreground">Decrypted here in your browser with the key in the link; our server only ever had it locked.</p>
    </div>
  )
}
