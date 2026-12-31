import { Check, Copy } from 'lucide-react'
import { useState } from 'react'
import { Head } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copyText } from '@/lib/feedback'
import { formatWhen } from '@/lib/share'

/** The link a share tool made, ready to copy, with what it allows. */
export function ShareLink({ link, expires, views }: { link: string; expires: Date; views: number }) {
  const [copied, setCopied] = useState(false)
  const copy = () =>
    copyText(link).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })

  return (
    <section className="space-y-3">
      <Head label="Your link" />
      <div className="flex gap-2">
        <Input readOnly aria-label="Link" value={link} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button onClick={copy} className="shrink-0">
          {copied ? <Check /> : <Copy />}
          {copied ? 'Copied' : 'Copy'}
        </Button>
      </div>
      <p className="rounded-lg bg-accent px-3 py-2 text-sm text-accent-foreground">
        Opens {views === 1 ? 'once' : `${views} times`}, until {formatWhen(expires)}. Then it's deleted.
      </p>
      <p className="text-xs text-muted-foreground">It was locked in your browser before it left. The key is the part of the link after #, which never reaches our server, so only people you give the whole link to can open it.</p>
    </section>
  )
}
