import { ArrowRight, Check, RotateCcw, X } from 'lucide-react'
import { useTheme } from 'next-themes'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import { display, eyebrow, Head, pad, Spec } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Slider } from '@/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { WIDTHS } from '@/lib/formats'
import { Link } from '@/lib/router'
import { ACCENTS, resetSettings, setSettings, togglePin, useSettings, type Settings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { tools } from '@/tools'

// Every section, in page order: the index on the left links to them. `tool` sections hold that tool's starting settings.
const SECTIONS = [
  { id: 'appearance', title: 'Appearance', group: 'General' },
  { id: 'image-compressor', tool: '/image-compressor', group: 'Tool defaults' },
  { id: 'qr-code-generator', tool: '/qr-code-generator', group: 'Tool defaults' },
  { id: 'json-formatter', tool: '/json-formatter', group: 'Tool defaults' },
  { id: 'time-zone-converter', tool: '/time-zone-converter', group: 'Tool defaults' },
  { id: 'data', title: 'Pinned & recent', group: 'Your data' },
].map((s, i) => {
  const tool = tools.find((t) => t.path === s.tool)
  return { ...s, n: pad(i + 1), tool, title: s.title ?? tool!.name }
})
const GROUPS = [...new Set(SECTIONS.map((s) => s.group))]

const HOME = Intl.DateTimeFormat().resolvedOptions().timeZone

export function SettingsPage() {
  const s = useSettings()
  const { theme, setTheme } = useTheme()
  const image = (change: Partial<Settings['image']>) => setSettings({ image: { ...s.image, ...change } })
  const qr = (change: Partial<Settings['qr']>) => setSettings({ qr: { ...s.qr, ...change } })
  const byPath = (path: string) => tools.find((t) => t.path === path)

  return (
    <div className="grid gap-12 lg:grid-cols-[11rem_minmax(0,54rem)] xl:grid-cols-[11rem_minmax(0,54rem)_minmax(16rem,28rem)] 2xl:gap-20">
      <nav aria-label="Settings" className="hidden lg:block">
        <div className="sticky top-24 space-y-6">
          {GROUPS.map((g) => (
            <div key={g} className="space-y-1.5">
              <p className={cn(eyebrow, 'text-muted-foreground')}>{g}</p>
              <ul>
                {SECTIONS.filter((s) => s.group === g).map((s) => (
                  <li key={s.id}>
                    <a href={`#${s.id}`} className="flex gap-3 py-1 text-sm font-semibold outline-none hover:underline focus-visible:underline">
                      <span className="font-mono text-xs leading-5 font-normal text-muted-foreground">{s.n}</span>
                      {s.title}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </nav>

      <div className="space-y-16">
        <Section id="appearance">
          <Row label="Theme" hint="System follows your device, and switches when it does.">
            <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2">
              {(['light', 'dark', 'system'] as const).map((v) => {
                const on = (theme ?? 'system') === v
                return (
                  <button
                    key={v}
                    role="radio"
                    aria-checked={on}
                    onClick={() => setTheme(v)}
                    className={cn('border-2 p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring', on ? 'border-foreground' : 'border-foreground/20 hover:border-foreground/60')}
                  >
                    {/* A tiny page in that theme; System is half of each, its letters inverting over the split. */}
                    <span
                      className={cn(
                        'flex h-14 items-end justify-between border border-foreground/15 p-2',
                        v === 'light' && 'bg-white text-neutral-900',
                        v === 'dark' && 'bg-neutral-900 text-white',
                        v === 'system' && 'bg-[linear-gradient(135deg,white_50%,var(--color-neutral-900)_50%)]',
                      )}
                    >
                      <span className={cn(display, 'text-xl leading-none', v === 'system' && 'text-white mix-blend-difference')}>Aa</span>
                    </span>
                    <span className="mt-1.5 flex items-center justify-between px-0.5 text-sm font-semibold capitalize">
                      {v}
                      {on && <Check className="size-4" />}
                    </span>
                  </button>
                )
              })}
            </div>
          </Row>
          <Row label="Accent color" hint="Buttons, highlights and focus rings.">
            <div role="radiogroup" aria-label="Accent color" className="flex flex-wrap gap-x-3 gap-y-2">
              {ACCENTS.map((a) => (
                <button
                  key={a}
                  role="radio"
                  aria-checked={s.accent === a}
                  onClick={() => setSettings({ accent: a })}
                  className="group flex flex-col items-center gap-1.5 outline-none"
                >
                  {/* Each swatch sets its own data-accent, so it shows that accent's color via bg-primary. */}
                  <span
                    data-accent={a === 'neutral' ? undefined : a}
                    className={cn(
                      'flex size-11 items-center justify-center ring-offset-2 ring-offset-background transition-shadow group-focus-visible:ring-2 group-focus-visible:ring-ring',
                      a === 'neutral' ? 'bg-foreground text-background' : 'bg-primary text-primary-foreground',
                      s.accent === a && 'ring-2 ring-foreground',
                    )}
                  >
                    {s.accent === a && <Check className="size-4" />}
                  </span>
                  <span className={cn('font-mono text-[0.65rem] uppercase', s.accent === a ? 'text-foreground' : 'text-muted-foreground')}>{a}</span>
                </button>
              ))}
            </div>
          </Row>
          <Row label="Motion" hint="Reduced finishes animations at once and stops looping effects.">
            <Options label="Motion" value={s.motion} onChange={(motion) => setSettings({ motion })} options={{ system: 'System', reduce: 'Reduced', full: 'Full' }} />
          </Row>
        </Section>

        <Section id="image-compressor" note="Starting settings for new images. You can still change them per image.">
          <Row label="Output format" hint="Same keeps each picture's own format.">
            <Options label="Output format" value={s.image.format} onChange={(format) => image({ format })} options={{ same: 'Same', jpeg: 'JPEG', png: 'PNG', webp: 'WebP' }} />
          </Row>
          <Row label="Quality" hint="Lower is smaller. For PNG, 100 keeps every colour. The image resizer starts here too.">
            <div className="flex items-center gap-4">
              <Slider min={1} max={100} step={1} value={[s.image.quality]} onValueChange={([quality]) => image({ quality })} aria-label="Quality" className="flex-1" />
              <span className="w-8 text-right font-mono text-sm tabular-nums">{s.image.quality}</span>
            </div>
          </Row>
          <Row label="Max width" htmlFor="default-width" hint="Wider pictures are scaled down to fit.">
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
          </Row>
        </Section>

        <Section id="qr-code-generator">
          <Row label="Format" hint="SVG stays sharp at any size.">
            <Options label="Format" value={s.qr.format} onChange={(format) => qr({ format })} options={{ png: 'PNG', svg: 'SVG' }} />
          </Row>
          <Row label="PNG size" htmlFor="default-qr-size">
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
          </Row>
          <Row label="Error correction" htmlFor="default-qr-ecc" hint="Higher still scans when part of the code is covered, but is denser.">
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
          </Row>
        </Section>

        <Section id="json-formatter">
          <Row label="Indentation">
            <Options label="Indentation" value={s.json.indent} onChange={(indent) => setSettings({ json: { indent } })} options={{ '2': '2 spaces', '4': '4 spaces' }} />
          </Row>
        </Section>

        <Section id="time-zone-converter">
          <Row label="Your zones" hint="Shown after your own, in this order. Add more in the tool.">
            <Chips>
              <Chip strong>{HOME.replace(/_/g, ' ')}</Chip>
              {s.zones.map((z) => (
                <Chip key={z} onRemove={() => setSettings({ zones: s.zones.filter((x) => x !== z) })} removeLabel={`Remove ${z}`}>
                  {z.replace(/_/g, ' ')}
                </Chip>
              ))}
            </Chips>
          </Row>
        </Section>

        <Section id="data" note="Kept only in this browser.">
          <Row label="Pinned tools" hint="Pinned tools sit at the top of the tools list. Pin one with the star on its page.">
            {s.pinned.length ? (
              <Chips>
                {s.pinned.map((p) => (
                  <Chip key={p} onRemove={() => togglePin(p)} removeLabel={`Unpin ${byPath(p)?.name ?? p}`}>
                    <Link href={p} className="hover:underline">{byPath(p)?.name ?? p}</Link>
                  </Chip>
                ))}
              </Chips>
            ) : (
              <p className="text-sm text-muted-foreground">None yet.</p>
            )}
          </Row>
          <Row label="Recently opened" hint="The last six tools you opened, newest first.">
            {s.recent.length ? (
              <Chips>
                {s.recent.map((p) => (
                  <Chip key={p}>
                    <Link href={p} className="hover:underline">{byPath(p)?.name ?? p}</Link>
                  </Chip>
                ))}
              </Chips>
            ) : (
              <p className="text-sm text-muted-foreground">None yet.</p>
            )}
          </Row>
          <Row label="Start over" hint="Reset puts every setting above back to how it came, theme included.">
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={!s.pinned.length && !s.recent.length}
                onClick={() => {
                  setSettings({ pinned: [], recent: [] })
                  toast.success('Pinned and recent tools cleared')
                }}
              >
                Clear pinned and recent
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
          </Row>
        </Section>
      </div>

      <Preview s={s} />
    </div>
  )
}

const FORMATS = { same: 'Same format', jpeg: 'JPEG', png: 'PNG', webp: 'WebP' }

/** The settings as they'll look, beside them on wide screens and redrawn as they change. */
function Preview({ s }: { s: Settings }) {
  const json = JSON.stringify({ name: 'All Tools', tools: tools.length, free: true }, null, Number(s.json.indent))
  return (
    <aside aria-label="Preview" className="hidden xl:block">
      <div className="sticky top-24 space-y-8">
        <div className="space-y-3">
          <Head label="Preview">your accent</Head>
          {/* A slice of a tool page drawn with the live theme and accent; for looking at, not for clicking. */}
          <div inert aria-hidden className="border-2 border-foreground">
            <div data-cat="Images" className="flex items-baseline gap-3 bg-(--cat) px-3 py-2 text-(--cat-fg)">
              <span className={cn(eyebrow, 'text-[0.65rem]')}>02</span>
              <span className={cn(display, 'text-sm tracking-[-0.01em]')}>Image compressor</span>
            </div>
            <div className="space-y-4 p-4">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs font-semibold">
                  Quality <span className="font-mono font-normal tabular-nums">{s.image.quality}</span>
                </div>
                <div className="h-1.5 bg-muted">
                  <div className="h-full bg-primary" style={{ width: `${s.image.quality}%` }} />
                </div>
              </div>
              <div className="border-2 border-input px-2.5 py-1.5 text-sm text-muted-foreground ring-2 ring-ring ring-offset-2 ring-offset-background">Focus ring</div>
              <div className="flex gap-2">
                <Button size="sm">Download</Button>
                <Button size="sm" variant="outline">Start over</Button>
              </div>
            </div>
          </div>
        </div>

        <div className="space-y-3">
          <Head label="JSON formatter">{s.json.indent} spaces</Head>
          <pre className="overflow-x-auto bg-muted p-3 font-mono text-xs leading-relaxed">{json}</pre>
        </div>

        <div className="space-y-3">
          <Head label="New tools start with" />
          <dl className="divide-y divide-foreground/15 border-2 border-foreground text-sm">
            <Spec label="Images">
              {FORMATS[s.image.format]} · {s.image.quality} · {s.image.maxWidth === 'original' ? 'full size' : `${s.image.maxWidth} px`}
            </Spec>
            <Spec label="QR codes">
              {s.qr.format.toUpperCase()}
              {s.qr.format === 'png' && ` · ${s.qr.size} px`} · {s.qr.ecc}
            </Spec>
            <Spec label="Time zones">{s.zones.length + 1}</Spec>
            <Spec label="Pinned tools">{s.pinned.length}</Spec>
          </dl>
        </div>
      </div>
    </aside>
  )
}

/** A numbered section: heavy title over an ink rule, then its rows. A tool's section is in that tool's colour and links to it. */
function Section({ id, note, children }: { id: string; note?: string; children: ReactNode }) {
  const s = SECTIONS.find((x) => x.id === id)!
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-24">
      <header data-cat={s.tool?.category} className="flex items-end justify-between gap-4 border-b-2 border-foreground pb-3">
        <div className="space-y-2">
          <p className={cn(eyebrow, 'flex items-center gap-2 text-muted-foreground')}>
            {s.tool && <span className="size-3 bg-(--cat)" />}
            {s.n} · {s.tool?.category ?? s.group}
          </p>
          <h2 id={`${id}-title`} className={cn(display, 'text-2xl leading-none tracking-[-0.02em] md:text-3xl')}>{s.title}</h2>
        </div>
        {s.tool && (
          <Link href={s.tool.path} className={cn(eyebrow, 'flex shrink-0 items-center gap-1.5 pb-0.5 hover:underline')}>
            Open tool <ArrowRight className="size-3.5" />
          </Link>
        )}
      </header>
      {note && <p className="pt-3 text-sm text-muted-foreground">{note}</p>}
      <div className="divide-y divide-foreground/15">{children}</div>
    </section>
  )
}

/** One setting: what it is on the left, the control on the right (stacked on phones). */
function Row({ label, hint, htmlFor, children }: { label: string; hint?: string; htmlFor?: string; children: ReactNode }) {
  const Label = htmlFor ? 'label' : 'p'
  return (
    <div className="grid gap-3 py-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-10">
      <div className="space-y-1">
        <Label htmlFor={htmlFor} className="block font-semibold">{label}</Label>
        {hint && <p className="text-sm text-pretty text-muted-foreground">{hint}</p>}
      </div>
      <div className="min-w-0 self-center">{children}</div>
    </div>
  )
}

/** Single-choice toggle row. */
function Options<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: Record<T, string> }) {
  return (
    <ToggleGroup type="single" variant="outline" spacing={0} className="w-full" aria-label={label} value={value} onValueChange={(v) => v && onChange(v as T)}>
      {(Object.entries(options) as [T, string][]).map(([v, l]) => (
        <ToggleGroupItem key={v} value={v} className="flex-1 data-[state=on]:bg-foreground data-[state=on]:text-background">{l}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}

const Chips = ({ children }: { children: ReactNode }) => <ul className="flex flex-wrap gap-2">{children}</ul>

/** A bordered tag, with an × when it can be removed. */
function Chip({ strong, onRemove, removeLabel, children }: { strong?: boolean; onRemove?: () => void; removeLabel?: string; children: ReactNode }) {
  return (
    <li className={cn('flex items-stretch border-2 border-foreground text-sm font-semibold', strong && 'bg-foreground text-background')}>
      <span className="px-2.5 py-1">{children}</span>
      {onRemove && (
        <button aria-label={removeLabel} title={removeLabel} onClick={onRemove} className="border-l-2 border-foreground px-1.5 outline-none hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background">
          <X className="size-3.5" />
        </button>
      )}
    </li>
  )
}
