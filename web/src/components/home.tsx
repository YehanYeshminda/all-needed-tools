import { ArrowRight } from 'lucide-react'
import { display, eyebrow, gutter, pad } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { MOD } from '@/components/search-command'
import { StatusDot } from '@/components/top-bar'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, useLimits } from '@/lib/api'
import { Link } from '@/lib/router'
import { cn } from '@/lib/utils'
import { APP_NAME, tools, toolsByCategory } from '@/tools'

const dropFormats = tools
  .filter((t) => t.accept)
  .map((t) => t.formats)
  .join(' · ')

/** The landing page: a poster headline, one colour block per category, then the drop band and the server. */
export function Home() {
  return (
    <>
      <section className={cn(gutter, 'py-12 md:py-14')}>
        <h1 className={cn(display, 'text-[clamp(2.25rem,9vw,8.5rem)] leading-[0.86] tracking-[-0.035em]')}>
          File tools
          <br />
          without the
          <br />
          nonsense<span className="text-[#2b4eff]">.</span>
        </h1>
        <div className="mt-10 flex flex-wrap items-end justify-between gap-6 md:mt-11">
          <p className="max-w-[32rem] text-lg leading-snug md:text-[1.2rem]">
            {tools.length} free tools for images, PDFs and code. No sign-up, no watermarks. Files are processed in memory on a Rust server and never stored.
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <span className="hidden font-mono text-xs text-muted-foreground uppercase md:inline">Or press {MOD} K to search</span>
            <Button asChild className="h-14 gap-3.5 px-7 text-base font-extrabold font-stretch-112% uppercase">
              <Link href="/tools">
                Open the tools
                <ArrowRight className="size-5" />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      <div className="grid border-t-2 border-foreground lg:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
        {toolsByCategory.map(({ category, tools }, i) => (
          <section key={category} data-cat={category} className="flex min-h-[27rem] flex-col gap-6 bg-(--cat) px-5 pt-7 pb-8 text-(--cat-fg) md:px-9">
            <div className="flex items-start justify-between">
              <span className={cn(display, 'text-7xl leading-[0.8]')}>{pad(i + 1)}</span>
              <span className="font-mono text-xs uppercase">
                {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
              </span>
            </div>
            <h2 className={cn(display, 'text-3xl')}>{category}</h2>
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
        ))}
      </div>

      {/* Dropping works anywhere on the page; the band is the visible cue, and a click opens the file picker. */}
      <label className={cn(gutter, 'flex cursor-pointer flex-wrap items-center justify-between gap-x-8 gap-y-4 bg-foreground py-10 text-background focus-within:underline')}>
        <span className={cn(display, 'text-[clamp(1.75rem,3.4vw,3rem)] leading-[0.95]')}>Drop a file anywhere.</span>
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

/** Live numbers from /api/health and /api/config. */
function Server() {
  const health = useHealth()
  const limits = useLimits()
  const stats: [string, string, string?][] = [
    ['Latency', health?.ok ? `${health.ms} ms` : '—'],
    ['Uptime', health?.ok && health.uptimeSecs !== undefined ? uptime(health.uptimeSecs) : '—'],
    ['Version', health?.version ?? '—'],
    ['Engine', 'Rust · Axum'],
    ...tools.filter((t) => t.limit).map((t): [string, string, string] => [t.name, limits ? t.limit!(limits) : '—', t.category]),
  ]
  return (
    <section className={cn(gutter, 'py-10')}>
      <h2 className={cn(eyebrow, 'mb-5 flex items-center gap-2')}>
        The server ·
        <button onClick={checkHealth} title="Check again" className="flex items-center gap-2 uppercase outline-none hover:underline focus-visible:underline">
          <StatusDot health={health} />
          <span role="status">{!health ? 'Checking…' : health.ok ? 'Online' : 'Offline'}</span>
        </button>
      </h2>
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-7 gap-y-6">
        {stats.map(([label, value, category]) => (
          <div key={label} data-cat={category} className={cn('border-t-2 pt-3', category ? 'border-(--cat)' : 'border-foreground')}>
            <dt className="font-mono text-[0.7rem] text-muted-foreground uppercase">{label}</dt>
            <dd className="mt-1.5 text-[1.375rem] font-extrabold">{value}</dd>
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
