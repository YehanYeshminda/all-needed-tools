import { ArrowDown, ArrowRight, Braces, FileStack, Image as ImageIcon, type LucideIcon } from 'lucide-react'
import { Fragment, useRef, type CSSProperties, type PointerEvent } from 'react'
import { display, eyebrow, gutter, pad } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { MOD } from '@/components/search-command'
import { StatusDot } from '@/components/top-bar'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, useLimits } from '@/lib/api'
import { gsap, reducedMotion, useGSAP } from '@/lib/gsap'
import { Link } from '@/lib/router'
import { cn } from '@/lib/utils'
import { APP_NAME, tools, toolsByCategory } from '@/tools'

const dropFormats = tools
  .filter((t) => t.accept)
  .map((t) => t.formats)
  .join(' · ')

const categoryIcon: Record<string, LucideIcon> = { Images: ImageIcon, Documents: FileStack, Developer: Braces }

// Motion on this page never holds content back: the ticker and arrow loop on their own, the
// headline and blocks react to the pointer, and server numbers flash when a new reading arrives.

/** The landing page: a poster headline, a ticker, one colour block per category, then the drop band and the server. */
export function Home() {
  return (
    <>
      <section className={cn(gutter, 'py-12 md:py-14')}>
        <Headline />
        <div className="mt-10 flex flex-wrap items-end justify-between gap-6 md:mt-11">
          <p className="max-w-[32rem] text-lg leading-snug md:text-[1.2rem]">
            {tools.length} free tools for images, PDFs and code. No sign-up, no watermarks. Files are processed in memory on a Rust server and never stored.
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <span className="hidden font-mono text-xs text-muted-foreground uppercase md:inline">Or press {MOD} K to search</span>
            <Button asChild className="group h-14 gap-3.5 px-7 text-base font-extrabold font-stretch-112% uppercase">
              <Link href="/tools">
                Open the tools
                <ArrowRight className="size-5 transition-transform duration-200 group-hover:translate-x-1" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <Ticker />

      <div className="grid border-t-2 border-foreground lg:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
        {toolsByCategory.map(({ category, tools }, i) => {
          const Icon = categoryIcon[category]
          return (
            <section key={category} data-cat={category} className="group/block flex min-h-[27rem] flex-col gap-6 bg-(--cat) px-5 pt-7 pb-8 text-(--cat-fg) md:px-9">
              <div className="flex items-start justify-between">
                {/* On hover the number squeezes along Archivo's width axis and the icon tips over. */}
                <span className={cn(display, 'text-7xl leading-[0.8] transition-[font-stretch] duration-300 group-hover/block:font-stretch-62%')}>{pad(i + 1)}</span>
                {Icon && <Icon aria-hidden strokeWidth={1.75} className="size-14 transition-transform duration-300 ease-out group-hover/block:-rotate-12 group-hover/block:scale-110" />}
              </div>
              <h2 className={cn(display, 'flex items-baseline justify-between gap-3 text-3xl')}>
                {category}
                <span className="font-mono text-xs font-normal">
                  {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
                </span>
              </h2>
              <ul className="border-t-2 border-current/50">
                {tools.map((t) => (
                  <li key={t.path} className="border-b-2 border-current/50">
                    <Link href={t.path} className="group flex flex-col gap-1.5 py-4 outline-none focus-visible:underline">
                      <span className="flex items-center justify-between gap-3 text-2xl font-extrabold">
                        {t.name}
                        <ArrowRight className="size-6 shrink-0 transition-transform duration-200 group-hover:translate-x-1.5" />
                      </span>
                      <span className="text-sm leading-snug">{t.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-auto font-mono text-xs uppercase">{tools.map((t) => t.formats).join(' · ')}</p>
            </section>
          )
        })}
      </div>

      {/* Dropping works anywhere on the page; the band is the visible cue, and a click opens the file picker. */}
      <label className={cn(gutter, 'flex cursor-pointer flex-wrap items-center justify-between gap-x-8 gap-y-4 bg-foreground py-10 text-background focus-within:underline')}>
        <span className="flex items-center gap-5">
          <span className="flex size-14 shrink-0 items-center justify-center border-2 border-current">
            <ArrowDown aria-hidden className="nudge size-7" />
          </span>
          <span className={cn(display, 'text-[clamp(1.75rem,3.4vw,3rem)] leading-[0.95]')}>Drop a file anywhere.</span>
        </span>
        <span className="flex flex-col gap-1.5 font-mono text-sm md:text-right">
          <span>
            We'll open it in the right tool. <span className="underline underline-offset-4">Or browse</span>
          </span>
          <span className="uppercase opacity-70">{dropFormats}</span>
        </span>
        <input
          type="file"
          multiple
          className="sr-only"
          onChange={(e) => {
            suggestTools([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </label>

      <Server />

      <footer className={cn(gutter, 'flex flex-wrap justify-between gap-3 border-t-2 border-foreground py-5 text-sm')}>
        <span>
          <strong className={display}>{APP_NAME}</strong> — free file tools, processed in memory and never stored.
        </span>
        <span className="flex gap-5 font-semibold">
          <Link href="/tools" className="hover:underline">
            Tools
          </Link>
          <Link href="/settings" className="hover:underline">
            Settings
          </Link>
        </span>
      </footer>
    </>
  )
}

const LINES = ['File tools', 'without the', 'nonsense']
type Letter = { el: HTMLElement; to: (width: number) => void }

/** The poster headline. Letters near the mouse squeeze narrower along Archivo's width axis, then spring back. */
function Headline() {
  const ref = useRef<HTMLHeadingElement>(null)
  const letters = useRef<Letter[]>([])
  const centres = useRef<[number, number][]>([])

  useGSAP(
    () => {
      letters.current = gsap.utils.toArray<HTMLElement>('[data-ch]').map((el) => ({ el, to: gsap.quickTo(el, '--w', { duration: 0.45 }) }))
    },
    { scope: ref },
  )

  // Measured when the pointer arrives (in page coordinates), so the squeeze itself doesn't move the targets.
  const enter = () => {
    centres.current = letters.current.map(({ el }) => {
      const r = el.getBoundingClientRect()
      return [r.left + r.width / 2 + scrollX, r.top + r.height / 2 + scrollY]
    })
  }
  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || reducedMotion()) return
    letters.current.forEach(({ to }, i) => {
      const [x, y] = centres.current[i] ?? [0, 0]
      to(125 - 60 * Math.max(0, 1 - Math.hypot(e.pageX - x, e.pageY - y) / 260))
    })
  }
  const leave = () => letters.current.forEach(({ to }) => to(125))

  return (
    <h1
      ref={ref}
      onPointerEnter={enter}
      onPointerMove={move}
      onPointerLeave={leave}
      className={cn(display, 'text-[clamp(2.25rem,9vw,8.5rem)] leading-[0.86] tracking-[-0.035em]')}
    >
      <span className="sr-only">File tools without the nonsense.</span>
      <span aria-hidden="true">
        {LINES.map((line, i) => (
          <Fragment key={line}>
            {i > 0 && <br />}
            {[...line].map((ch, j) =>
              ch === ' ' ? (
                ' '
              ) : (
                <span key={j} data-ch style={{ '--w': 125, fontStretch: 'calc(var(--w) * 1%)' } as CSSProperties}>
                  {ch}
                </span>
              ),
            )}
          </Fragment>
        ))}
        <span className="text-[#2b4eff]">.</span>
      </span>
    </h1>
  )
}

const tickerItems: { label: string; icon?: LucideIcon; category?: string }[] = [
  ...tools.map((t) => ({ label: t.name, icon: t.icon, category: t.category })),
  { label: 'No sign-up' },
  { label: 'No watermarks' },
  { label: 'Nothing stored' },
]

/** A strip of every tool and promise, scrolling past on a loop. Decorative: all of it is said elsewhere on the page. */
function Ticker() {
  // Two identical runs, shifted by half the width each loop, so the seam never shows.
  const run = (copy: number) => (
    <div key={copy} className="flex shrink-0 items-center gap-10 pr-10">
      {tickerItems.map(({ label, icon: Icon, category }) => (
        <span key={label} data-cat={category} className="flex items-center gap-4 whitespace-nowrap">
          {Icon ? (
            <span className="flex size-10 items-center justify-center bg-(--cat) text-(--cat-fg)">
              <Icon className="size-5" strokeWidth={2.25} />
            </span>
          ) : (
            <span className="size-3 bg-current" />
          )}
          {label}
        </span>
      ))}
    </div>
  )
  return (
    <div aria-hidden="true" className="overflow-hidden border-t-2 border-foreground py-5">
      <div className={cn(display, 'marquee flex w-max text-2xl')}>{[0, 1].map(run)}</div>
    </div>
  )
}

/** Live numbers from /api/health and /api/config. */
function Server() {
  const health = useHealth()
  const limits = useLimits()
  const root = useRef<HTMLElement>(null)
  const seen = useRef(false)

  // Each new reading after the first flashes the live numbers green, so the page visibly keeps checking.
  useGSAP(
    () => {
      if (!health?.ok) return
      if (!seen.current) {
        seen.current = true
        return
      }
      gsap.fromTo('[data-live]', { backgroundColor: '#19c37d' }, { backgroundColor: 'transparent', duration: 0.9, ease: 'power2.out', clearProps: 'backgroundColor' })
    },
    { dependencies: [health], scope: root },
  )

  const stats: [string, string, string?][] = [
    ['Latency', health?.ok ? `${health.ms} ms` : '—'],
    ['Uptime', health?.ok && health.uptimeSecs !== undefined ? uptime(health.uptimeSecs) : '—'],
    ['Version', health?.version ?? '—'],
    ['Engine', 'Rust · Axum'],
    ...tools.filter((t) => t.limit).map((t): [string, string, string] => [t.name, limits ? t.limit!(limits) : '—', t.category]),
  ]
  return (
    <section ref={root} className={cn(gutter, 'py-10')}>
      <h2 className={cn(eyebrow, 'mb-5 flex items-center gap-2')}>
        The server ·
        <button onClick={checkHealth} title="Check again" className="flex items-center gap-2 uppercase outline-none hover:underline focus-visible:underline">
          <StatusDot health={health} pulse />
          <span role="status">{!health ? 'Checking…' : health.ok ? 'Online' : 'Offline'}</span>
        </button>
      </h2>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-7 gap-y-6">
        {stats.map(([label, value, category], i) => (
          <div key={label} data-cat={category} className={cn('border-t-2 pt-3', category ? 'border-(--cat)' : 'border-foreground')}>
            <dt className="font-mono text-[0.7rem] text-muted-foreground uppercase">{label}</dt>
            <dd className="mt-1.5 text-[1.375rem] font-extrabold">
              <span data-live={i < 2 || undefined} className="-mx-1 px-1">
                {value}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function uptime(s: number) {
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60) % 60
  const h = Math.floor(s / 3600) % 24
  const d = Math.floor(s / 86400)
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`
}
