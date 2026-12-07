import { Check, RotateCcw } from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { ACCENTS, resetSettings, setSettings, useSettings, type Settings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { WIDTHS } from '@/tools/image-compressor'

export function SettingsPage() {
  const s = useSettings()
  const { theme, setTheme } = useTheme()
  const image = (change: Partial<Settings['image']>) => setSettings({ image: { ...s.image, ...change } })
  const qr = (change: Partial<Settings['qr']>) => setSettings({ qr: { ...s.qr, ...change } })

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Section title="Appearance" description="Saved in this browser.">
        <Field>
          <FieldLabel>Theme</FieldLabel>
          <Options value={theme ?? 'system'} onChange={setTheme} options={{ light: 'Light', dark: 'Dark', system: 'System' }} />
        </Field>
        <Field>
          <FieldLabel id="accent-label">Accent color</FieldLabel>
          <div role="radiogroup" aria-labelledby="accent-label" className="flex flex-wrap gap-2">
            {ACCENTS.map((a) => (
              <button
                key={a}
                role="radio"
                aria-checked={s.accent === a}
                aria-label={a}
                title={a[0].toUpperCase() + a.slice(1)}
                onClick={() => setSettings({ accent: a })}
                // Each swatch sets its own data-accent, so it shows that accent's color via bg-primary.
                data-accent={a === 'neutral' ? undefined : a}
                className={cn(
                  'flex size-8 items-center justify-center rounded-full text-primary-foreground ring-offset-2 ring-offset-background transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  a === 'neutral' ? 'bg-foreground text-background' : 'bg-primary',
                  s.accent === a && 'ring-2 ring-foreground/60',
                )}
              >
                {s.accent === a && <Check className="size-4" />}
              </button>
            ))}
          </div>
          <FieldDescription>Used for buttons, highlights and focus rings.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Motion</FieldLabel>
          <Options
            value={s.motion}
            onChange={(motion) => setSettings({ motion })}
            options={{ system: 'System', reduce: 'Reduced', full: 'Full' }}
          />
          <FieldDescription>Reduced finishes animations instantly and stops looping effects. System follows your device setting.</FieldDescription>
        </Field>
      </Section>

      <Section title="Image compressor" description="Starting settings for new images. You can still change them per image.">
        <Field>
          <FieldLabel>Output format</FieldLabel>
          <Options value={s.image.format} onChange={(format) => image({ format })} options={{ same: 'Same', jpeg: 'JPEG', png: 'PNG', webp: 'WebP' }} />
        </Field>
        <Field>
          <div className="flex items-center justify-between">
            <FieldLabel>Quality</FieldLabel>
            <span className="text-sm tabular-nums text-muted-foreground">{s.image.quality}</span>
          </div>
          <Slider min={1} max={100} step={1} value={[s.image.quality]} onValueChange={([quality]) => image({ quality })} aria-label="Default quality" />
          <FieldDescription>For JPEG and WebP. PNG is always lossless.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="default-width">Max width</FieldLabel>
          <Select value={s.image.maxWidth} onValueChange={(maxWidth) => image({ maxWidth })}>
            <SelectTrigger id="default-width" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="original">Keep original size</SelectItem>
              {WIDTHS.map((w) => (
                <SelectItem key={w} value={w}>{w} px wide</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </Section>

      <Section title="QR code generator">
        <Field>
          <FieldLabel>Format</FieldLabel>
          <Options value={s.qr.format} onChange={(format) => qr({ format })} options={{ png: 'PNG', svg: 'SVG' }} />
        </Field>
        <div className="grid gap-6 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="default-qr-size">PNG size</FieldLabel>
            <Select value={s.qr.size} onValueChange={(size) => qr({ size })}>
              <SelectTrigger id="default-qr-size" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['256', '512', '1024', '2048'].map((v) => (
                  <SelectItem key={v} value={v}>{v} × {v} px</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel htmlFor="default-qr-ecc">Error correction</FieldLabel>
            <Select value={s.qr.ecc} onValueChange={(ecc) => qr({ ecc: ecc as Settings['qr']['ecc'] })}>
              <SelectTrigger id="default-qr-ecc" className="w-full">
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
      </Section>

      <Section title="JSON formatter">
        <Field>
          <FieldLabel>Indentation</FieldLabel>
          <Options value={s.json.indent} onChange={(indent) => setSettings({ json: { indent } })} options={{ '2': '2 spaces', '4': '4 spaces' }} />
        </Field>
      </Section>

      <Section title="Your data" description="Pinned and recent tools are kept only in this browser." className="lg:col-span-2">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!s.pinned.length && !s.recent.length}
            onClick={() => {
              setSettings({ pinned: [], recent: [] })
              toast.success('Pinned and recent tools cleared')
            }}
          >
            Clear pinned and recent tools
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              resetSettings()
              setTheme('system')
              toast.success('All settings reset')
            }}
          >
            <RotateCcw />
            Reset all settings
          </Button>
        </div>
      </Section>
    </div>
  )
}

function Section({ title, description, className, children }: { title: string; description?: string; className?: string; children: ReactNode }) {
  return (
    <Card className={cn('h-fit', className)}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent>
        <FieldGroup>{children}</FieldGroup>
      </CardContent>
    </Card>
  )
}

/** Single-choice toggle row. */
function Options<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: Record<T, string> }) {
  return (
    <ToggleGroup type="single" variant="outline" spacing={0} size="sm" className="w-full" value={value} onValueChange={(v) => v && onChange(v as T)}>
      {(Object.entries(options) as [T, string][]).map(([v, label]) => (
        <ToggleGroupItem key={v} value={v} className="flex-1">{label}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
