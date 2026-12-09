import { Check, Copy, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Figure, Head, pad, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Slider } from '@/components/ui/slider'
import { Toggle } from '@/components/ui/toggle'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { OFFLINE, statusMessage } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { gsap, useGSAP } from '@/lib/gsap'

const VERSION_HINT = {
  '4': 'All random. The usual kind, for anything that needs a unique ID.',
  '7': 'Starts with the time it was made, so they sort in order. Good as database keys.',
}

export default function UuidGenerator() {
  const [version, setVersion] = useState<'4' | '7'>('4')
  const [count, setCount] = useState(10)
  const [draft, setDraft] = useState<number>() // the slider while it's dragged
  const [upper, setUpper] = useState(false)
  const [hyphens, setHyphens] = useState(true)
  const [braces, setBraces] = useState(false)
  const [round, setRound] = useState(0) // bumped for a fresh batch with the same settings
  const [uuids, setUuids] = useState<string[]>([])
  const [error, setError] = useState('')
  const [copied, setCopied] = useState<number | null>(null) // -1 for all of them
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, round > 0 || version !== '4' || count !== 10)

  useEffect(() => {
    const ctrl = new AbortController()
    fetch(`/api/uuid?${new URLSearchParams({ version, count: String(count) })}`, { signal: ctrl.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({ error: statusMessage(res.status) }))
        if (!res.ok) throw new Error(body.error)
        setUuids(body.uuids)
        setError('')
      })
      .catch((e) => !ctrl.signal.aborted && setError(e instanceof TypeError ? OFFLINE : (e as Error).message))
    return () => ctrl.abort()
  }, [version, count, round])

  useGSAP(
    () => {
      if (copied !== null) gsap.fromTo('[data-anim="copied"]', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })
    },
    { dependencies: [copied], scope: root },
  )

  // Upper case, hyphens and braces are only how they're written, so changing them keeps the same UUIDs.
  const shown = uuids.map((u) => {
    const s = upper ? u.toUpperCase() : u
    const t = hyphens ? s : s.replaceAll('-', '')
    return braces ? `{${t}}` : t
  })
  function copy(i: number) {
    copyText(i < 0 ? shown.join('\n') : shown[i]).then(() => {
      toast.success(i < 0 ? `Copied ${shown.length} UUIDs` : 'Copied to clipboard')
      setCopied(i)
      setTimeout(() => setCopied((c) => (c === i ? null : c)), 1500)
    })
  }
  const copyIcon = (i: number) => (copied === i ? <Check data-anim="copied" className="text-emerald-600 dark:text-emerald-400" /> : <Copy />)
  // A version 7 UUID starts with the milliseconds since 1970, in its first 12 hex digits.
  const made = version === '7' && uuids[0] ? new Date(parseInt(uuids[0].slice(0, 8) + uuids[0].slice(9, 13), 16)) : null

  return (
    // Exactly a screen tall on wide screens: the UUIDs on the left, how they're made on the right.
    <div ref={root} className={workbench}>
      <section className="flex min-h-0 flex-col gap-3">
        <Head label={`UUIDs · ${pad(shown.length)}`}>Click one to copy it</Head>
        {error && (
          <p role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <ol className="max-h-[60svh] min-h-0 flex-1 divide-y overflow-y-auto border-y-2 border-foreground lg:max-h-none">
          {shown.map((u, i) => (
            <li key={i}>
              <button type="button" onClick={() => copy(i)} className="flex w-full items-center gap-3 px-1 py-2 text-left outline-none hover:bg-muted focus-visible:bg-muted sm:gap-4">
                {/* On phones the number gives its room to the UUID, so each fits on one line. */}
                <span className="hidden w-8 shrink-0 font-mono text-xs text-muted-foreground tabular-nums sm:inline">{pad(i + 1)}</span>
                <span className="min-w-0 flex-1 font-mono text-[0.8125rem] break-all sm:text-sm md:text-base">{u}</span>
                <span className="shrink-0 text-muted-foreground [&_svg]:size-3.5" aria-label="Copy">
                  {copyIcon(i)}
                </span>
              </button>
            </li>
          ))}
        </ol>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Make" />
          <Field className="gap-1.5">
            <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={version} onValueChange={(v) => v && setVersion(v as '4' | '7')} aria-label="Version">
              <ToggleGroupItem value="4" className="flex-1">Version 4</ToggleGroupItem>
              <ToggleGroupItem value="7" className="flex-1">Version 7</ToggleGroupItem>
            </ToggleGroup>
            <FieldDescription className="text-xs">{VERSION_HINT[version]}</FieldDescription>
          </Field>
          <Field className="gap-2">
            <div className="flex items-center justify-between">
              <FieldLabel>How many</FieldLabel>
              <span className="text-sm text-muted-foreground tabular-nums">{draft ?? count}</span>
            </div>
            <Slider min={1} max={100} step={1} value={[draft ?? count]} onValueChange={([v]) => setDraft(v)} onValueCommit={([v]) => (setDraft(undefined), setCount(v))} aria-label="How many" />
          </Field>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="How they're written">
            <Toggle variant="outline" size="sm" className="font-mono" pressed={upper} onPressedChange={setUpper}>
              ABC
            </Toggle>
            <Toggle variant="outline" size="sm" className="font-mono" pressed={hyphens} onPressedChange={setHyphens}>
              a-b-c
            </Toggle>
            <Toggle variant="outline" size="sm" className="font-mono" pressed={braces} onPressedChange={setBraces}>
              {'{ }'}
            </Toggle>
          </div>
        </section>

        <section className="space-y-3">
          <Head label="Randomness">{made && `Made ${made.toLocaleTimeString()}`}</Head>
          <Figure on value={version === '4' ? 122 : 74} label={version === '4' ? 'Random bits each' : 'Random bits, after the time'} />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="outline" disabled={!shown.length} onClick={() => copy(-1)}>
              {copyIcon(-1)}
              Copy all
            </Button>
            <Button onClick={() => setRound((r) => r + 1)}>
              <RefreshCw />
              New batch
            </Button>
          </div>
        </section>

        <p className="mt-auto text-xs text-muted-foreground">Made by the server’s secure random generator for each request, and never stored.</p>
      </aside>
    </div>
  )
}
