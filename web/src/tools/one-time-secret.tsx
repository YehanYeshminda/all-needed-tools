import { Lock } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Head, workbench } from '@/components/editorial'
import { ShareLink } from '@/components/share-link'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { EXPIRIES, share, type Expiry } from '@/lib/share'

export default function OneTimeSecret() {
  const [text, setText] = useState('')
  const [hours, setHours] = useState<Expiry>(24)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ link: string; expires: Date } | null>(null)

  async function make() {
    setBusy(true)
    try {
      setResult(await share('secret', '', new TextEncoder().encode(text), { views: 1, hours }))
      setText('') // it's in the link now; nothing left on screen to shoulder-surf
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        {result ? (
          <ShareLink {...result} views={1} />
        ) : (
          <>
            <Head label="Secret">{text && `${text.length.toLocaleString()} characters`}</Head>
            <Textarea
              aria-label="Secret"
              placeholder="A password, an API key, a door code… The link you get shows it once, then it's deleted."
              className="field-sizing-fixed h-48 shrink-0 resize-none font-mono text-sm lg:h-auto lg:min-h-28 lg:flex-1"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={100_000}
            />
          </>
        )}
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="If nobody opens it" />
          <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={String(hours)} onValueChange={(v) => v && setHours(Number(v) as Expiry)} aria-label="Deleted after">
            {EXPIRIES.map(([h, label]) => (
              <ToggleGroupItem key={h} value={String(h)} className="flex-1">
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="text-xs text-muted-foreground">It's deleted the moment it's read, or after this long unread. Send it over a different app than the one you use to say what it's for.</p>
        </section>

        <div className="mt-auto grid gap-2">
          {result ? (
            <Button variant="outline" onClick={() => setResult(null)}>
              Make another
            </Button>
          ) : (
            <Button disabled={!text.trim() || busy} onClick={make}>
              <Lock />
              {busy ? 'Locking…' : 'Get a one-time link'}
            </Button>
          )}
        </div>
      </aside>
    </div>
  )
}
