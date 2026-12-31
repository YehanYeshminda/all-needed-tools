import { ArrowRight } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { display, eyebrow, NewTag, pad } from '@/components/editorial'
import { PinButton } from '@/components/pin-button'
import { useLimits } from '@/lib/api'
import { ANY_FILE } from '@/lib/formats'
import { reducedMotion } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { isNew, toolMeta, toolNumber, tools, toolsByCategory, type Tool } from '@/tools'

/** Each format once, e.g. "JPG PNG WebP GIF · PDF" (several tools take the same files). */
export const formatList = (list: Tool[]) => [...new Set(list.map((t) => t.formats))].join(' · ')
/** Every kind of file some tool opens, each once: "JPG PNG WebP GIF PDF TXT JSON…" ("Text" is the word counter's typing, not a file). */
export const dropFormats = [...new Set(tools.filter((t) => t.accept && t.accept !== ANY_FILE).flatMap((t) => t.formats.split(/[\s,]+/)))].filter((f) => f !== 'Text').join(' ')

/** Every tool, by category, beside the open one. Wide screens only; narrower ones get ToolTabs in the band. */
export function ToolsSidebar() {
  const path = usePath()
  const pinned = useSettings()
    .pinned.map((p) => tools.find((t) => t.path === p))
    .filter((t) => t !== undefined)

  // Bring the open tool into view when it's scrolled out of sight (opened from search, say), moving only the list.
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    const box = list.current
    const link = box?.querySelector('[aria-current="page"]')
    if (!box || !link) return
    const b = box.getBoundingClientRect()
    const l = link.getBoundingClientRect()
    if (l.top >= b.top && l.bottom <= b.bottom) return
    box.scrollTo({ top: box.scrollTop + l.top - b.top - (b.height - l.height) / 2, behavior: reducedMotion() ? 'auto' : 'smooth' })
  }, [path])

  return (
    // The list never makes the page taller: it scrolls inside whichever is shorter, the page beside it or the screen.
    <aside className="relative hidden w-60 shrink-0 border-r-2 border-foreground xl:block">
      <div className="absolute inset-0">
        <nav ref={list} aria-label="Tools" className="sticky top-16 max-h-[min(100%,calc(100svh-4rem))] space-y-7 overflow-y-auto px-6 py-7">
          <Link href="/tools" aria-current={path === '/tools' ? 'page' : undefined} className={cn(sideLink, eyebrow, '-mx-2.5 flex justify-between')}>
            All tools
            <span>{pad(tools.length)}</span>
          </Link>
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
                <span data-cat={category} className="flex items-center gap-2.5">
                  <span className="size-3 bg-(--cat)" />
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
      </div>
    </aside>
  )
}

// The black block behind the open tool is a pseudo-element that wipes in from the left (and out again).
const sideLink =
  'relative isolate block px-2.5 py-2 text-sm outline-none transition-colors duration-300 before:absolute before:inset-0 before:-z-10 before:origin-left before:scale-x-0 before:bg-foreground before:transition-transform before:duration-300 before:ease-out hover:underline focus-visible:underline aria-[current=page]:font-bold aria-[current=page]:text-background aria-[current=page]:no-underline aria-[current=page]:before:scale-x-100'

function SideGroup({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <p className={cn(display, 'text-sm')}>{label}</p>
      <ul className="-mx-2.5">{children}</ul>
    </div>
  )
}

function SideTool({ tool: t, current }: { tool: Tool; current: boolean }) {
  return (
    <li>
      <Link href={t.path} aria-current={current ? 'page' : undefined} className={cn(sideLink, 'group/side flex items-center justify-between gap-2 font-semibold')}>
        {t.name}
        {isNew(t) && <NewTag className="group-aria-[current=page]/side:bg-background group-aria-[current=page]/side:text-foreground" />}
      </Link>
    </li>
  )
}

/** Every tool as a row of tabs along the bottom of the band, below the sidebar's breakpoint. */
export function ToolTabs() {
  const path = usePath()
  // Keep the open tool's tab in view.
  const strip = useRef<HTMLElement>(null)
  useEffect(() => {
    strip.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  }, [path])

  return (
    <nav ref={strip} aria-label="Tools" className="scrollbar-ink flex overflow-x-auto px-2 md:px-6 xl:hidden">
      {[{ path: '/tools', name: 'All tools' }, ...tools].map((t) => (
        <Link
          key={t.path}
          href={t.path}
          aria-current={path === t.path ? 'page' : undefined}
          // The open tool's tab rises out of the band's bottom edge.
          className="relative isolate shrink-0 px-3.5 py-3 text-sm font-bold whitespace-nowrap outline-none transition-colors duration-300 before:absolute before:inset-0 before:-z-10 before:origin-bottom before:scale-y-0 before:bg-background before:transition-transform before:duration-300 before:ease-out hover:underline focus-visible:underline aria-[current=page]:text-foreground aria-[current=page]:no-underline aria-[current=page]:before:scale-y-100"
        >
          {t.name}
        </Link>
      ))}
    </nav>
  )
}

/** /tools: the full index, one row per tool. */
export function ToolsIndex() {
  return (
    // Sized by the content column (container queries), not the window.
    <div className="@container space-y-12">
      {toolsByCategory.map(({ category, tools }) => (
        <section key={category} data-cat={category} aria-labelledby={`cat-${category}`}>
          <header className="flex items-center justify-between border-b-2 border-foreground pb-3">
            <h2 id={`cat-${category}`} className={cn(display, 'flex items-center gap-3 text-lg')}>
              <span className="size-3.5 bg-(--cat)" />
              {category}
            </h2>
            <span className="font-mono text-xs tabular-nums">{pad(tools.length)}</span>
          </header>
          <ol>
            {tools.map((t) => (
              <ToolRow key={t.path} tool={t} />
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}

function ToolRow({ tool: t }: { tool: Tool }) {
  const meta = toolMeta(t, useLimits())
  return (
    <li className="group relative grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 border-b py-5 has-[a:focus-visible]:bg-muted before:absolute before:inset-y-0 before:-left-3 before:w-1.5 before:origin-top before:scale-y-0 before:bg-(--cat) before:transition-transform before:duration-200 hover:before:scale-y-100 @xl:before:-left-5 @xl:grid-cols-[3.5rem_minmax(0,1fr)_auto] @xl:gap-x-4">
      <span className="self-start pt-1 font-mono text-sm tabular-nums @3xl:self-center @3xl:pt-0">{toolNumber(t)}</span>
      <div className="grid gap-1 @3xl:grid-cols-[16rem_minmax(0,1fr)] @3xl:items-baseline @3xl:gap-8">
        {/* The link covers the whole row. */}
        <Link href={t.path} className="flex items-center gap-3 text-xl font-extrabold tracking-tight outline-none group-hover:underline after:absolute after:inset-0">
          {t.name}
          {isNew(t) && <NewTag />}
        </Link>
        <p className="text-sm">{t.description}</p>
        <p className="font-mono text-xs text-muted-foreground uppercase @3xl:col-start-2 @5xl:hidden">{meta}</p>
      </div>
      <div className="flex items-center gap-2 @xl:gap-4">
        <span className="hidden font-mono text-xs whitespace-nowrap text-muted-foreground uppercase @5xl:block">{meta}</span>
        {/* Above the row-wide link so it can be clicked on its own. */}
        <PinButton tool={t} className="relative z-10" />
        <ArrowRight className="size-5 transition-transform duration-200 group-hover:translate-x-1" />
      </div>
    </li>
  )
}
