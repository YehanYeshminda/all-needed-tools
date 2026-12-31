import { Eye, EyeOff, Lock, LockOpen, Plus, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dropzone } from '@/components/dropzone'
import { display, Head, useFitScreen, workbench } from '@/components/editorial'
import { UploadProgress } from '@/components/upload-progress'
import { passOn, saveAs, UseIn } from '@/components/use-in'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Toggle } from '@/components/ui/toggle'
import { isAbort, upload, useLimits } from '@/lib/api'
import { stamp, useGSAP } from '@/lib/gsap'
import { useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { PDFS as ACCEPT, isPdf } from '@/lib/formats'

/** open: no password. restricted: opens without one, but printing, copying or editing is held back. password: needs one to open. */
type State = 'open' | 'restricted' | 'password'

const STATE: Record<State, { title: string; text: string }> = {
  open: { title: 'Not locked', text: 'Anyone can open, print and copy this PDF. Lock it with a password it will ask for every time it opens.' },
  restricted: { title: 'Restricted', text: 'This PDF opens without a password, but it limits printing, copying or editing. Unlock it to lift that.' },
  password: { title: 'Locked', text: 'This PDF asks for a password when it opens. Type it to save a copy that doesn’t.' },
}
const ALLOW = [
  ['print', 'Printing'],
  ['copy', 'Copying text'],
  ['edit', 'Editing'],
] as const

export default function LockPdf() {
  const limits = useLimits()
  const [file, setFile] = useState<File | null>(null)
  const [state, setState] = useState<State | null>(null)
  const [password, setPassword] = useState('')
  const [shown, setShown] = useState(false)
  const [allow, setAllow] = useState({ print: true, copy: false, edit: false })
  const [sent, setSent] = useState<number | null>(null) // upload progress, while checking or saving
  const [error, setError] = useState('')
  const [done, setDone] = useState('') // the name of the last file saved
  const root = useRef<HTMLDivElement>(null)
  const { contextSafe } = useGSAP({ scope: root })
  useFitScreen(root, !!file)

  function open(files: File[]) {
    const pdf = files.find(isPdf)
    if (!pdf) return toast.error('Only PDF files can be locked or unlocked.')
    if (limits && pdf.size > limits.pdf_total_bytes) return toast.error(`That file is ${formatBytes(pdf.size)}. The limit is ${formatBytes(limits.pdf_total_bytes)}.`)
    if (files.length > 1) toast('This works on one PDF at a time, so the first one is open.')
    setFile(pdf)
    setState(null)
    setPassword('')
    setError('')
    setDone('')
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  // Whether it's locked decides what there is to do.
  useEffect(() => {
    if (!file || state) return
    const ctrl = new AbortController()
    setSent(0)
    upload('/api/pdf/lock-state', file, { signal: ctrl.signal, onProgress: setSent })
      .then(async (blob) => setState(JSON.parse(await blob.text()).state))
      .catch((e) => !isAbort(e) && setError((e as Error).message))
      .finally(() => !ctrl.signal.aborted && setSent(null))
    return () => ctrl.abort()
  }, [file, state])

  if (!file) return <Dropzone accept={ACCEPT} title="Drop a PDF here" hint="Add a password it asks for when it opens, or take one off a PDF you have the password for." onFiles={open} />

  const stem = file.name.replace(/\.pdf$/i, '')
  const locking = state === 'open'
  const busy = sent !== null

  const run = contextSafe(async (hand: typeof saveAs) => {
    setSent(0)
    setError('')
    try {
      const url = locking ? `/api/pdf/lock?${new URLSearchParams(Object.fromEntries(Object.entries(allow).map(([k, v]) => [k, String(v)])))}` : '/api/pdf/unlock'
      // The password goes in a header, never in the link.
      const blob = await upload(url, file, { onProgress: setSent, headers: { 'X-Password': encodeURIComponent(password) } })
      const name = `${stem}-${locking ? 'locked' : 'unlocked'}.pdf`
      await hand(name, blob)
      setDone(hand === saveAs ? name : '')
      stamp('[data-anim="download"]')
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setSent(null)
    }
  })

  const info = state && STATE[state]
  const needsPassword = state !== 'restricted'
  const Icon = state === 'open' ? LockOpen : Lock

  return (
    // Exactly a screen tall on wide screens: whether it's locked on the left, the password on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && 'ring-2 ring-primary ring-offset-8 ring-offset-background')}>
      <section className="flex min-h-0 flex-col gap-6">
        <Head label="File">
          <span className="min-w-0 truncate" title={file.name}>
            {file.name} · {formatBytes(file.size)}
          </span>
        </Head>
        <div className={cn('@container flex min-h-64 flex-1 flex-col justify-end gap-4 p-6', state === 'open' ? 'border-2 border-dashed border-foreground/30' : state ? 'bg-(--cat) text-(--cat-fg)' : 'border-2 border-dashed border-foreground/30')}>
          {!info ? (
            busy ? <UploadProgress sent={sent} working="Checking for a password…" className="w-full max-w-sm" /> : <p role="alert" className="text-sm text-destructive">{error}</p>
          ) : (
            <>
              <Icon aria-hidden className="size-[min(6rem,18cqi)] stroke-[2.5]" />
              <p className={cn(display, 'text-[min(clamp(3rem,12svh,7rem),15cqi)] leading-[0.85] tracking-[-0.03em]')}>{info.title}</p>
              <p className="max-w-md text-pretty">{info.text}</p>
            </>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        {state && (
          <section className="space-y-3">
            <Head label={locking ? 'Lock' : 'Unlock'} />
            {needsPassword && (
              <Field className="gap-1.5">
                <FieldLabel htmlFor="password">{locking ? 'Password to open it' : 'Its password'}</FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    id="password"
                    type={shown ? 'text' : 'password'}
                    autoComplete={locking ? 'new-password' : 'off'}
                    value={password}
                    aria-invalid={!!error}
                    onChange={(e) => (setPassword(e.target.value), setError(''))}
                    onKeyDown={(e) => e.key === 'Enter' && password && !busy && run(saveAs)}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupButton size="icon-xs" aria-label={shown ? 'Hide the password' : 'Show the password'} aria-pressed={shown} onClick={() => setShown((s) => !s)}>
                      {shown ? <EyeOff /> : <Eye />}
                    </InputGroupButton>
                  </InputGroupAddon>
                </InputGroup>
                {locking && <FieldDescription className="text-xs">Keep it somewhere safe: without it, the PDF can’t be opened.</FieldDescription>}
              </Field>
            )}
            {locking && (
              <Field className="gap-1.5">
                <FieldLabel>Once it’s open, allow</FieldLabel>
                <div className="grid grid-cols-3 gap-1.5">
                  {ALLOW.map(([key, label]) => (
                    <Toggle key={key} variant="outline" size="sm" pressed={allow[key]} onPressedChange={(on) => setAllow((a) => ({ ...a, [key]: on }))}>
                      {label}
                    </Toggle>
                  ))}
                </div>
                <FieldDescription className="text-xs">Most PDF apps follow these; a determined person with other software may not.</FieldDescription>
              </Field>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {locking ? (
              // Nothing else here opens a locked PDF, so there's only saving it.
              <Button data-anim="download" className="w-full" disabled={busy || !password} onClick={() => run(saveAs)}>
                <Lock />
                {busy ? 'Locking…' : 'Lock and download'}
              </Button>
            ) : (
              <UseIn disabled={busy || (needsPassword && !password)} onClick={() => run(passOn)}>
                <Button data-anim="download" className="w-full" disabled={busy || (needsPassword && !password)} onClick={() => run(saveAs)}>
                  <LockOpen />
                  {busy ? 'Unlocking…' : 'Unlock and download'}
                </Button>
              </UseIn>
            )}
            {busy && <UploadProgress sent={sent} working={locking ? 'Locking…' : 'Unlocking…'} />}
            {done && !busy && <p className="font-mono text-xs break-all text-muted-foreground">Saved {done}</p>}
          </section>
        )}

        <p className="text-xs text-muted-foreground">{locking && 'Locked with AES-256, the strongest kind PDF has. '}The password is used for this file only and never kept.</p>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="cursor-pointer">
              <Plus />
              Other PDF
              <input
                type="file"
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  open([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
          <Button variant="outline" onClick={() => setFile(null)}>
            <RotateCcw />
            Start over
          </Button>
        </div>
      </aside>
    </div>
  )
}
