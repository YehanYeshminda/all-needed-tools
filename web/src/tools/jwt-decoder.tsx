import { Check, Copy, Eraser, Eye, EyeOff, Sparkles } from 'lucide-react'
import { useRef, useState } from 'react'
import { Figure, Head, Spec, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Textarea } from '@/components/ui/textarea'
import { useAnswer } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { cn } from '@/lib/utils'

type Answer = {
  header: Record<string, unknown>
  payload: Record<string, unknown>
  alg: string
  times: { claim: string; at: string }[]
  expired: boolean | null
  early: boolean | null
  verified: boolean | null
}

// The well-known sample token from the JWT spec's playground; its secret is "your-256-bit-secret".
const EXAMPLE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
const CLAIM: Record<string, string> = { iat: 'Issued', nbf: 'Valid from', exp: 'Expires', auth_time: 'Signed in' }
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
]
const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
/** "in 3 days", "2 hours ago". */
function fromNow(date: Date) {
  const secs = (date.getTime() - Date.now()) / 1000
  const [unit, size] = UNITS.find(([, s]) => Math.abs(secs) >= s) ?? UNITS[5]
  return relative.format(Math.round(secs / size), unit)
}

export default function JwtDecoder() {
  const [token, setToken] = useState('')
  const [secret, setSecret] = useState('')
  const [shown, setShown] = useState(false)
  const [copied, setCopied] = useState('')
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!token)
  const { data, error } = useAnswer<Answer>('/api/jwt', token.trim() ? JSON.stringify({ token, secret }) : null)
  const jwt = token.trim() && !error ? data : null
  const hs = /^HS(256|384|512)$/.test(jwt?.alg ?? '')

  function copy(what: string, text: string) {
    copyText(text).then(() => {
      setCopied(what)
      setTimeout(() => setCopied(''), 1500)
    })
  }
  const part = (label: string, value: Record<string, unknown> | undefined, note?: string) => {
    const text = value ? JSON.stringify(value, null, 2) : ''
    return (
      <div className="flex min-h-0 flex-col gap-3">
        <Head label={label}>
          {note}
          <Button variant="ghost" size="xs" disabled={!text} onClick={() => copy(label, text)}>
            {copied === label ? <Check /> : <Copy />}
            {copied === label ? 'Copied' : 'Copy'}
          </Button>
        </Head>
        <output className={cn('max-h-[50svh] min-h-0 flex-1 overflow-y-auto border-2 border-foreground bg-muted/40 px-3 py-2 font-mono lg:max-h-none text-sm leading-relaxed break-all whitespace-pre-wrap', !text && 'border-dashed border-foreground/30 bg-transparent font-sans text-muted-foreground')}>{text || `The token’s ${label.toLowerCase()} appears here.`}</output>
      </div>
    )
  }

  // What the token's times say, most pressing first.
  const status = !jwt ? null : jwt.expired ? ['Expired', 'bg-destructive text-white'] : jwt.early ? ['Not yet', ''] : jwt.expired === false ? ['Valid', ''] : ['No expiry', '']

  return (
    // Exactly a screen tall on wide screens: the token and what's in it on the left, its times and signature on the right.
    <div ref={root} className={workbench}>
      <section className="flex min-h-0 flex-col gap-5">
        <div className="flex flex-col gap-3">
          <Head label="Token">
            {!token && (
              <Button variant="ghost" size="xs" onClick={() => setToken(EXAMPLE)}>
                <Sparkles />
                Example
              </Button>
            )}
          </Head>
          <Textarea aria-label="Token" placeholder="Paste a JWT: eyJhbGciOi… (a “Bearer ” in front is fine)" spellCheck={false} className="field-sizing-fixed h-28 resize-none font-mono text-sm leading-relaxed break-all" value={token} onChange={(e) => setToken(e.target.value)} />
          {error && (
            <p role="alert" className="border-l-2 border-destructive bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <div className="grid min-h-0 grid-cols-1 gap-5 lg:flex-1 lg:grid-rows-[auto_minmax(0,1fr)]">
          {part('Header', jwt?.header, jwt?.alg)}
          {part('Payload', jwt?.payload)}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Times" />
          <Figure on={!!status} value={status?.[0] ?? '—'} label={jwt?.expired ? 'Past its exp time' : jwt?.early ? 'Before its nbf time' : 'By its own times'} className={status?.[1]} />
          {jwt?.times.length ? (
            <dl className="divide-y border-b text-sm">
              {jwt.times.map(({ claim, at }) => {
                const date = new Date(at)
                return (
                  <Spec key={claim} label={CLAIM[claim]} className="px-0 py-1.5" valueClassName="text-right">
                    <span className="block">{date.toLocaleString()}</span>
                    <span className="block text-muted-foreground">{fromNow(date)}</span>
                  </Spec>
                )
              })}
            </dl>
          ) : (
            <p className="text-xs text-muted-foreground">{jwt ? 'This token says nothing about when it was made or runs out.' : 'When it was issued and when it runs out show here.'}</p>
          )}
        </section>

        <section className="space-y-3">
          <Head label="Signature">{jwt?.alg}</Head>
          <Field className="gap-1.5">
            <FieldLabel htmlFor="secret">Secret</FieldLabel>
            <InputGroup>
              <InputGroupInput id="secret" type={shown ? 'text' : 'password'} autoComplete="off" spellCheck={false} disabled={!!jwt && !hs} value={secret} onChange={(e) => setSecret(e.target.value)} />
              <InputGroupAddon align="inline-end">
                <InputGroupButton size="icon-xs" aria-label={shown ? 'Hide the secret' : 'Show the secret'} aria-pressed={shown} onClick={() => setShown((s) => !s)}>
                  {shown ? <EyeOff /> : <Eye />}
                </InputGroupButton>
              </InputGroupAddon>
            </InputGroup>
            <FieldDescription className="text-xs">
              {jwt && !hs ? `${jwt.alg || 'This algorithm'} is signed with a private key: checking it needs the public key, which this doesn’t take.` : 'For HS256, HS384 and HS512 tokens: type the secret to check the token wasn’t changed.'}
            </FieldDescription>
          </Field>
          {jwt?.verified != null && (
            <p role="status" className={cn('px-3 py-2 text-sm font-semibold', jwt.verified ? 'bg-(--cat) text-(--cat-fg)' : 'bg-destructive text-white')}>
              {jwt.verified ? 'Signature checks out' : 'Signature doesn’t match this secret'}
            </p>
          )}
        </section>

        <p className="text-xs text-muted-foreground">The token and secret are read for this request only and never kept. Anyone can read a JWT’s contents: the signature only proves who made it.</p>

        <Button variant="outline" className="mt-auto" disabled={!token} onClick={() => (setToken(''), setSecret(''))}>
          <Eraser />
          Clear
        </Button>
      </aside>
    </div>
  )
}
