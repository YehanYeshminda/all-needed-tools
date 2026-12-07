import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { Dropzone } from '@/components/dropzone'
import { eyebrow, pad } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { MOD } from '@/components/search-command'
import { StatusDot } from '@/components/top-bar'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, useLimits } from '@/lib/api'
import { Link } from '@/lib/router'
import { cn } from '@/lib/utils'
import { APP_NAME, toolMeta, toolNumber, toolsByCategory, tools } from '@/tools'

const openers = tools.filter((t) => t.accept)
const link = 'underline decoration-primary/40 decoration-2 underline-offset-4 transition-colors hover:decoration-primary'

/** The landing page: what this is, the tools, how it works, and the server behind it. */
export function Home() {
  return (
    <>
      <div className="space-y-20 md:space-y-28">
        <Hero />
        <ToolList />
        <Steps />
        <Server />
      </div>
      <footer className="mt-20 flex flex-col gap-3 border-t pt-6 text-sm text-muted-foreground md:mt-28 md:flex-row md:items-center md:justify-between">
        <p>
          <span className="font-medium text-foreground">{APP_NAME}</span> · Free file tools, processed in memory and never stored.
        </p>
        <nav aria-label="Footer" className="flex gap-6">
          <Link href="/tools" className="hover:text-foreground">
            Tools
          </Link>
          <Link href="/settings" className="hover:text-foreground">
            Settings
          </Link>
        </nav>
      </footer>
    </>
  )
}

function Hero() {
  return (
    <section className="grid gap-10 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-16">
      <div className="flex flex-col justify-between gap-10">
        <div className="space-y-6">
          <p className={eyebrow}>{pad(tools.length)} tools · free · no sign-up</p>
          <h1 className="text-[clamp(2.5rem,5.5vw,6.5rem)] leading-[0.92] font-semibold tracking-[-0.045em]">
            File tools without
            <br />
            <span className="text-muted-foreground">
              the nonsense<span className="text-primary">.</span>
            </span>
          </h1>
          <p className="max-w-xl text-lg text-pretty text-muted-foreground">
            No sign-up, no watermarks, nothing stored. Your files go to our Rust server, get processed in memory, and come straight back.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button size="lg" asChild>
            <Link href="/tools">
              Open the tools
              <ArrowRight />
            </Link>
          </Button>
          <p className="hidden font-mono text-xs text-muted-foreground md:block">or press {MOD} K to search</p>
        </div>
      </div>
      <Dropzone
        accept={openers.map((t) => t.accept).join(',')}
        multiple
        title="Drop a file to start"
        hint={
          <>
            We'll open it in the tool that fits.
            <span className="mt-1 block font-mono text-xs">{openers.map((t) => t.formats).join(' · ')}</span>
          </>
        }
        onFiles={suggestTools}
      />
    </section>
  )
}

function SectionHead({ title, aside }: { title: string; aside?: ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-6">
      <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">{title}</h2>
      {aside}
    </div>
  )
}

function ToolList() {
  const limits = useLimits()
  return (
    <section className="space-y-10">
      <SectionHead
        title="The tools"
        aside={
          <Link href="/tools" className={cn(link, 'text-sm')}>
            All tools
          </Link>
        }
      />
      <ul className="grid gap-x-8 gap-y-12 sm:grid-cols-2 xl:grid-cols-4">
        {toolsByCategory
          .flatMap((g) => g.tools)
          .map((t) => (
            <li
              key={t.path}
              data-cat={t.category}
              // The rule on top turns the tool's colour on hover.
              className="group relative flex flex-col gap-6 border-t pt-5 before:absolute before:inset-x-0 before:-top-px before:h-0.5 before:origin-left before:scale-x-0 before:bg-(--cat) before:transition-transform before:duration-300 hover:before:scale-x-100 has-[a:focus-visible]:before:scale-x-100"
            >
              <p className="flex items-center justify-between font-mono text-xs text-muted-foreground">
                <span className="flex items-center gap-2">
                  <span className="size-2 rounded-[2px] bg-(--cat)" />
                  {t.category}
                </span>
                <span className="tabular-nums">{toolNumber(t)}</span>
              </p>
              <div className="space-y-2">
                <h3>
                  {/* The link covers the whole item. */}
                  <Link href={t.path} className="text-2xl font-semibold tracking-tight outline-none after:absolute after:inset-0">
                    {t.name}
                  </Link>
                </h3>
                <p className="text-sm text-pretty text-muted-foreground">{t.description}</p>
              </div>
              <p className="mt-auto flex items-center justify-between gap-4 font-mono text-xs text-muted-foreground">
                {toolMeta(t, limits)}
                <ArrowRight className="size-4 shrink-0 transition duration-300 group-hover:translate-x-1 group-hover:text-(--cat)" />
              </p>
            </li>
          ))}
      </ul>
    </section>
  )
}

const steps = [
  ['Pick a file', 'Drop it anywhere on the site, or open a tool and browse. Each file goes to the tool that can open it.'],
  ['The server does the work', 'Our Rust server processes it in memory with mozjpeg, oxipng and lopdf. Nothing is written to disk.'],
  ['Take the result', 'It comes straight back to your browser, ready to download. There is nothing left behind to delete.'],
]

function Steps() {
  return (
    <section className="space-y-10">
      <SectionHead title="How it works" />
      <ol className="grid gap-x-8 gap-y-10 md:grid-cols-3">
        {steps.map(([title, text], i) => (
          <li key={title} className="space-y-3 border-t pt-5">
            <p className="font-mono text-xs text-muted-foreground">{pad(i + 1)}</p>
            <h3 className="text-xl font-semibold tracking-tight">{title}</h3>
            <p className="max-w-sm text-sm text-pretty text-muted-foreground">{text}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Live numbers from /api/health and /api/config. */
function Server() {
  const health = useHealth()
  const limits = useLimits()
  const state = !health ? 'Checking…' : health.ok ? 'Online' : 'Offline'
  return (
    <section className="space-y-10">
      <SectionHead
        title="The server"
        aside={
          <button
            onClick={checkHealth}
            title="Check again"
            className="flex items-center gap-1 rounded-md px-1.5 py-1 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatusDot health={health} />
            <span role="status">{state}</span>
          </button>
        }
      />
      <div className="grid gap-x-16 gap-y-12 xl:grid-cols-2">
        <Stats
          label="Live"
          className="sm:grid-cols-4"
          items={[
            ['Latency', health?.ok ? `${health.ms} ms` : '—'],
            ['Uptime', health?.ok && health.uptimeSecs !== undefined ? uptime(health.uptimeSecs) : '—'],
            ['Version', health?.version ?? '—'],
            ['Engine', 'Rust · Axum'],
          ]}
        />
        <Stats label="Upload limits" className="sm:grid-cols-3" items={tools.filter((t) => t.limit).map((t) => [t.name, limits ? t.limit!(limits) : '—'])} />
      </div>
    </section>
  )
}

function Stats({ label, items, className }: { label: string; items: string[][]; className: string }) {
  return (
    <div className="space-y-4">
      <h3 className={eyebrow}>{label}</h3>
      <dl className={cn('grid grid-cols-2 gap-x-8 gap-y-8', className)}>
        {items.map(([k, v]) => (
          <div key={k} className="space-y-1.5 border-t pt-4">
            <dt className="text-sm text-muted-foreground">{k}</dt>
            <dd className="font-mono text-lg tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function uptime(s: number) {
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60) % 60
  const h = Math.floor(s / 3600) % 24
  const d = Math.floor(s / 86400)
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`
}
