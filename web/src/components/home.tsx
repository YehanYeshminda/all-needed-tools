import { ArrowRight, FileUp } from 'lucide-react'
import type { ReactNode } from 'react'
import { StatusDot } from '@/components/app-sidebar'
import { suggestTools } from '@/components/file-drop'
import { PinButton } from '@/components/pin-button'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, useLimits } from '@/lib/api'
import { Link } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { tools, toolsByCategory, type Tool } from '@/tools'

// Tools numbered in the order the index lists them.
const ordered = toolsByCategory.flatMap((g) => g.tools)
const number = (t: Tool) => String(ordered.indexOf(t) + 1).padStart(2, '0')
const byPath = (paths: string[]) => paths.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)
const dropFormats = tools
  .filter((t) => t.accept)
  .map((t) => t.formats)
  .join(' · ')

export function Home() {
  const { pinned, recent } = useSettings()

  return (
    // Sized by the content column (container queries), not the window, since the sidebar takes a share of it.
    <div className="@container space-y-16 pb-8">
      <section className="space-y-10">
        <div className="space-y-6">
          <p className="font-mono text-xs tracking-[0.2em] text-muted-foreground uppercase">
            {String(tools.length).padStart(2, '0')} tools · images, documents, code
          </p>
          <h1 className="text-[clamp(2.5rem,9.5cqw,5.5rem)] leading-[0.92] font-semibold tracking-[-0.045em]">
            File tools without
            <br />
            <span className="text-muted-foreground">
              the nonsense<span className="text-primary">.</span>
            </span>
          </h1>
        </div>
        <div className="grid items-start gap-10 @4xl:grid-cols-[minmax(0,1fr)_300px]">
          <div className="space-y-7">
            <p className="max-w-lg text-pretty text-muted-foreground @xl:text-lg">
              No sign-up, no watermarks, nothing stored. Your files go to our Rust server, get processed in memory, and come straight back.
            </p>

            <div className="flex flex-col gap-4 border-y py-4 @md:flex-row @md:items-center">
              <FileUp className="hidden size-5 shrink-0 text-primary @md:block" />
              <div className="flex-1 space-y-1">
                <p className="font-medium">Drop a file anywhere on this page</p>
                <p className="font-mono text-xs text-muted-foreground">{dropFormats}</p>
              </div>
              <Button variant="outline" className="self-start @md:self-auto" asChild>
                <label className="cursor-pointer">
                  Browse files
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
              </Button>
            </div>

            {(pinned.length > 0 || recent.length > 0) && (
              <div className="space-y-2">
                <QuickLinks label="Pinned" tools={byPath(pinned)} />
                <QuickLinks label="Recent" tools={byPath(recent).slice(0, 4)} />
              </div>
            )}
          </div>

          <ServerSheet />
        </div>
      </section>

      <div className="space-y-14">
        {toolsByCategory.map(({ category, tools }) => (
          <section key={category} data-cat={category} aria-labelledby={`cat-${category}`}>
            <header className="flex items-baseline justify-between border-b border-foreground pb-3">
              <h2 id={`cat-${category}`} className="flex items-center gap-2.5 font-medium">
                <span className="size-2.5 rounded-[3px] bg-(--cat)" />
                {category}
              </h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{String(tools.length).padStart(2, '0')}</span>
            </header>
            <ol>
              {tools.map((t) => (
                <ToolRow key={t.path} tool={t} />
              ))}
            </ol>
          </section>
        ))}
      </div>
    </div>
  )
}

function ToolRow({ tool: t }: { tool: Tool }) {
  const limits = useLimits()
  const meta = `${t.formats}${t.limit && limits ? ` · up to ${t.limit(limits)}` : ''}`
  return (
    <li className="group relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b py-5 has-[a:focus-visible]:bg-muted/60 before:absolute before:inset-y-4 before:-left-3 before:w-0.5 before:origin-top before:scale-y-0 before:rounded-full before:bg-(--cat) before:transition-transform before:duration-300 hover:before:scale-y-100 @xl:before:-left-5 @xl:grid-cols-[3.5rem_minmax(0,1fr)_auto] @xl:gap-x-4">
      <span className="self-start pt-1 font-mono text-sm text-muted-foreground tabular-nums transition-colors group-hover:text-(--cat) @3xl:self-center @3xl:pt-0">
        {number(t)}
      </span>
      <div className="grid gap-1 @3xl:grid-cols-[14rem_minmax(0,1fr)] @3xl:items-baseline @3xl:gap-8">
        {/* The link covers the whole row. */}
        <Link
          href={t.path}
          className="text-lg font-medium tracking-tight transition-transform duration-300 outline-none group-hover:translate-x-1 after:absolute after:inset-0"
        >
          {t.name}
        </Link>
        <p className="text-sm text-muted-foreground">{t.description}</p>
        <p className="font-mono text-xs text-muted-foreground @3xl:col-start-2 @5xl:hidden">{meta}</p>
      </div>
      <div className="flex items-center gap-2 @xl:gap-4">
        <span className="hidden font-mono text-xs whitespace-nowrap text-muted-foreground @5xl:block">{meta}</span>
        {/* Above the row-wide link so it can be clicked on its own. */}
        <PinButton tool={t} className="relative z-10" />
        <ArrowRight className="size-4 text-muted-foreground transition duration-300 group-hover:translate-x-1 group-hover:text-(--cat)" />
      </div>
    </li>
  )
}

function QuickLinks({ label, tools }: { label: string; tools: Tool[] }) {
  if (!tools.length) return null
  return (
    <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
      <span className="w-14 font-mono text-xs tracking-widest text-muted-foreground uppercase">{label}</span>
      {tools.map((t) => (
        <Link
          key={t.path}
          href={t.path}
          data-cat={t.category}
          className="underline decoration-(--cat)/40 decoration-2 underline-offset-4 transition-colors hover:decoration-(--cat) focus-visible:outline-none focus-visible:decoration-(--cat)"
        >
          {t.name}
        </Link>
      ))}
    </p>
  )
}

/** The server's live status and limits, straight from /api/health and /api/config. */
function ServerSheet() {
  const health = useHealth()
  const limits = useLimits()
  const state = !health ? 'Checking…' : health.ok ? 'Online' : 'Offline'
  return (
    <aside
      aria-label="Server"
      className="grid overflow-hidden rounded-xl border bg-card text-sm @2xl:grid-cols-2 @2xl:divide-x @4xl:grid-cols-1 @4xl:divide-x-0"
    >
      <div>
        <div className="flex items-center justify-between border-b px-4 py-3">
          <span className="font-mono text-xs tracking-[0.2em] text-muted-foreground uppercase">Server</span>
          <button
            onClick={checkHealth}
            title="Check again"
            className="-mr-1 flex items-center gap-1 rounded px-1 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <StatusDot health={health} />
            <span role="status">{state}</span>
          </button>
        </div>
        <dl className="divide-y">
          <Spec label="Latency">{health?.ok ? `${health.ms} ms` : '—'}</Spec>
          <Spec label="Uptime">{health?.ok && health.uptimeSecs !== undefined ? uptime(health.uptimeSecs) : '—'}</Spec>
          <Spec label="Version">{health?.version ?? '—'}</Spec>
          <Spec label="Engine">Rust · Axum</Spec>
        </dl>
      </div>
      <div className="border-t @2xl:border-t-0 @4xl:border-t">
        <div className="flex items-center border-b px-4 py-3 font-mono text-xs tracking-[0.2em] text-muted-foreground uppercase @4xl:bg-muted/40 @4xl:py-2">
          Upload limits
        </div>
        <dl className="divide-y">
          {tools
            .filter((t) => t.limit)
            .map((t) => (
              <Spec key={t.path} label={t.name}>
                {limits ? t.limit!(limits) : '—'}
              </Spec>
            ))}
        </dl>
      </div>
    </aside>
  )
}

function Spec({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-mono text-xs tabular-nums">{children}</dd>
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
