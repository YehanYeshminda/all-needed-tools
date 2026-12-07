import { ArrowRight } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { eyebrow, pad, PageHeader } from '@/components/editorial'
import { PinButton } from '@/components/pin-button'
import { useLimits } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { toolMeta, toolNumber, tools, toolsByCategory, type Tool } from '@/tools'

const dropFormats = tools
  .filter((t) => t.accept)
  .map((t) => t.formats)
  .join(' · ')

/** Every tool, by category: a sidebar on wide screens, a scrolling row of tabs on narrow ones. */
export function ToolsNav() {
  const path = usePath()
  const pinned = useSettings()
    .pinned.map((p) => tools.find((t) => t.path === p))
    .filter((t) => t !== undefined)
  // Keep the open tool's tab in view on narrow screens.
  const strip = useRef<HTMLElement>(null)
  useEffect(() => {
    strip.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [path])

  return (
    <>
      <nav ref={strip} aria-label="Tools" className="flex shrink-0 overflow-x-auto border-b px-2 md:px-6 xl:hidden">
        {[{ path: '/tools', name: 'All tools', category: undefined }, ...tools].map((t) => (
          <Link
            key={t.path}
            href={t.path}
            data-cat={t.category}
            aria-current={path === t.path ? 'page' : undefined}
            className="relative flex h-11 shrink-0 items-center px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.5 after:bg-[var(--cat,var(--foreground))] after:opacity-0 hover:text-foreground focus-visible:text-foreground aria-[current=page]:text-foreground aria-[current=page]:after:opacity-100"
          >
            {t.name}
          </Link>
        ))}
      </nav>

      <aside className="hidden w-60 shrink-0 border-r xl:block">
        <nav aria-label="Tools" className="sticky top-14 max-h-[calc(100svh-3.5rem)] space-y-8 overflow-y-auto px-5 py-8">
          <SideLink href="/tools" current={path === '/tools'}>
            All tools
            <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{pad(tools.length)}</span>
          </SideLink>
          {pinned.length > 0 && (
            <SideGroup label="Pinned">
              {pinned.map((t) => (
                <SideTool key={t.path} tool={t} current={path === t.path} />
              ))}
            </SideGroup>
          )}
          {toolsByCategory.map(({ category, tools }) => (
            <SideGroup
              key={category}
              label={
                <span data-cat={category} className="flex items-center gap-2">
                  <span className="size-2 rounded-[2px] bg-(--cat)" />
                  {category}
                </span>
              }
            >
              {tools.map((t) => (
                <SideTool key={t.path} tool={t} current={path === t.path} />
              ))}
            </SideGroup>
          ))}
        </nav>
      </aside>
    </>
  )
}

function SideGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className={cn(eyebrow, 'text-[0.65rem]')}>{label}</p>
      <ul>{children}</ul>
    </div>
  )
}

const sideLink =
  'group relative -mx-2 flex items-baseline gap-3 rounded-md px-2 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:bg-muted aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground'

function SideLink({ href, current, children }: { href: string; current: boolean; children: ReactNode }) {
  return (
    <Link href={href} aria-current={current ? 'page' : undefined} className={sideLink}>
      {children}
    </Link>
  )
}

function SideTool({ tool: t, current }: { tool: Tool; current: boolean }) {
  return (
    <li data-cat={t.category}>
      <Link
        href={t.path}
        aria-current={current ? 'page' : undefined}
        className={cn(
          sideLink,
          // A bar in the tool's colour marks the open tool.
          'before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-(--cat) before:opacity-0 aria-[current=page]:before:opacity-100',
        )}
      >
        <span className="font-mono text-xs tabular-nums transition-colors group-hover:text-(--cat) group-aria-[current=page]:text-(--cat)">{toolNumber(t)}</span>
        {t.name}
      </Link>
    </li>
  )
}

/** /tools: the full index, one row per tool. */
export function ToolsIndex() {
  return (
    // Sized by the content column (container queries), not the window.
    <div className="@container">
      <PageHeader
        kicker={`${pad(tools.length)} tools`}
        title="All tools"
        description="Pick a tool, or drop a file anywhere on this page and we'll open it in the one that fits."
        meta={dropFormats}
      />
      <div className="space-y-12">
        {toolsByCategory.map(({ category, tools }) => (
          <section key={category} data-cat={category} aria-labelledby={`cat-${category}`}>
            <header className="flex items-baseline justify-between border-b border-foreground pb-3">
              <h2 id={`cat-${category}`} className="flex items-center gap-2.5 font-medium">
                <span className="size-2.5 rounded-[3px] bg-(--cat)" />
                {category}
              </h2>
              <span className="font-mono text-xs text-muted-foreground tabular-nums">{pad(tools.length)}</span>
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
  const meta = toolMeta(t, useLimits())
  return (
    <li className="group relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b py-5 has-[a:focus-visible]:bg-muted/60 before:absolute before:inset-y-4 before:-left-3 before:w-0.5 before:origin-top before:scale-y-0 before:rounded-full before:bg-(--cat) before:transition-transform before:duration-300 hover:before:scale-y-100 @xl:before:-left-5 @xl:grid-cols-[3.5rem_minmax(0,1fr)_auto] @xl:gap-x-4">
      <span className="self-start pt-1 font-mono text-sm text-muted-foreground tabular-nums transition-colors group-hover:text-(--cat) @3xl:self-center @3xl:pt-0">
        {toolNumber(t)}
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
