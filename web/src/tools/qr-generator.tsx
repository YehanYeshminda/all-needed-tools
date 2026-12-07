import { Download, LoaderCircle, QrCode } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Head, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { OFFLINE, statusMessage } from '@/lib/api'
import { gsap, reducedMotion, stamp, useGSAP } from '@/lib/gsap'
import { getSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'

type Format = 'png' | 'svg'

export default function QrGenerator() {
  const [defaults] = useState(() => getSettings().qr)
  const [text, setText] = useState('')
  const [format, setFormat] = useState<Format>(defaults.format)
  const [size, setSize] = useState(defaults.size)
  const [ecc, setEcc] = useState<string>(defaults.ecc)
  const [qr, setQr] = useState<{ url: string; ext: Format } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  // Regenerate as the user types (debounced); abort requests that went stale.
  useEffect(() => {
    if (!text.trim()) {
      setQr(null)
      setError('')
      setBusy(false)
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setBusy(true)
      try {
        const res = await fetch('/api/qr', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text, format, size: Number(size), ecc }),
          signal: ctrl.signal,
        })
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: statusMessage(res.status) }))
          setError(err.error)
          setQr(null)
        } else {
          setQr({ url: URL.createObjectURL(await res.blob()), ext: format })
          setError('')
        }
      } catch {
        if (!ctrl.signal.aborted) setError(OFFLINE)
      } finally {
        if (!ctrl.signal.aborted) setBusy(false)
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [text, format, size, ecc])

  useEffect(() => () => { if (qr) URL.revokeObjectURL(qr.url) }, [qr])

  const preview = useRef<HTMLDivElement>(null)
  useFitScreen(preview, !!text.trim())
  const hadQr = useRef(false)
  // First code gets a quick pop; updates while typing just swap in.
  useGSAP(
    () => {
      if (!qr) {
        hadQr.current = false
        return
      }
      if (!hadQr.current) {
        gsap.fromTo('img', { scale: 0.92 }, { scale: 1, ease: 'back.out(2)' })
        stamp('[data-anim="download"]')
      }
      hadQr.current = true
    },
    { dependencies: [qr?.url], scope: preview },
  )
  // Empty state: the placeholder icon floats.
  useGSAP(
    () => {
      if (!reducedMotion()) gsap.to('[data-anim="float"]', { y: -6, duration: 1.4, ease: 'sine.inOut', yoyo: true, repeat: -1 })
    },
    { dependencies: [!!qr], scope: preview, revertOnUpdate: true },
  )

  return (
    // Exactly a screen tall on wide screens: the code as big as it fits on the left, what goes in it on the right.
    <div ref={preview} className={workbench}>
      <section className="flex h-[min(60svh,30rem)] min-h-0 flex-col gap-3 lg:h-auto">
        <Head label="Preview">{format === 'png' ? `PNG · ${size} × ${size} px` : 'SVG · any size'}</Head>
        {/* A size container, so the square can be as big as the space's shorter side. */}
        <div className="flex min-h-0 flex-1 items-center justify-center [container-type:size]">
          <div className="relative flex aspect-square w-[min(100cqw,100cqh)] items-center justify-center border-2 border-foreground bg-white">
            {qr ? (
              <img src={qr.url} alt="Your QR code" className="size-full object-contain [image-rendering:pixelated]" />
            ) : (
              <div className="flex flex-col items-center gap-2 p-6 text-center text-sm text-neutral-500">
                <QrCode data-anim="float" className="size-10" />
                {error ? <span className="text-destructive">{error}</span> : 'Your QR code will appear here'}
              </div>
            )}
            {busy && (
              <div role="status" className="absolute inset-0 flex animate-in items-center justify-center bg-white/60 fade-in duration-200">
                <span className="flex items-center gap-2 bg-white px-3 py-1.5 text-sm text-neutral-700 shadow">
                  <LoaderCircle className="size-4 animate-spin" />
                  Generating…
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-4 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Content" />
          <Field className="gap-1.5">
            <FieldLabel htmlFor="qr-text">Text or link</FieldLabel>
            <Textarea id="qr-text" rows={4} placeholder="https://example.com" className="field-sizing-fixed resize-none" value={text} onChange={(e) => setText(e.target.value)} />
            <FieldDescription className="text-xs">The code updates as you type.</FieldDescription>
          </Field>
        </section>

        <section className="space-y-3">
          <Head label="Output" />
          <FieldGroup className="gap-3.5">
            <Field className="gap-1.5">
              <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={format} onValueChange={(v) => v && setFormat(v as Format)} aria-label="Format">
                <ToggleGroupItem value="png" className="flex-1">PNG</ToggleGroupItem>
                <ToggleGroupItem value="svg" className="flex-1">SVG</ToggleGroupItem>
              </ToggleGroup>
              <FieldDescription className="text-xs">{format === 'png' ? 'Best for sharing and documents.' : 'Stays sharp at any size. Best for print and design tools.'}</FieldDescription>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              {format === 'png' && (
                <Field className="gap-1.5">
                  <FieldLabel htmlFor="qr-size">Size</FieldLabel>
                  <Select value={size} onValueChange={setSize}>
                    <SelectTrigger id="qr-size" size="sm" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {['256', '512', '1024', '2048'].map((s) => (
                        <SelectItem key={s} value={s}>{s} px</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field className={cn('gap-1.5', format === 'svg' && 'col-span-2')}>
                <FieldLabel htmlFor="qr-ecc">Error correction</FieldLabel>
                <Select value={ecc} onValueChange={setEcc}>
                  <SelectTrigger id="qr-ecc" size="sm" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="L">Low (7%)</SelectItem>
                    <SelectItem value="M">Medium (15%)</SelectItem>
                    <SelectItem value="Q">Quartile (25%)</SelectItem>
                    <SelectItem value="H">High (30%)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <FieldDescription className="text-xs">Higher error correction still scans when the code is scratched or has a logo on it, but makes it denser.</FieldDescription>
          </FieldGroup>
        </section>

        <div className="mt-auto">
          {qr ? (
            <Button data-anim="download" className="w-full" asChild>
              <a href={qr.url} download={`qr-code.${qr.ext}`}>
                <Download />
                Download {qr.ext.toUpperCase()}
              </a>
            </Button>
          ) : (
            <Button className="w-full" disabled>
              <Download />
              Download
            </Button>
          )}
        </div>
      </aside>
    </div>
  )
}
