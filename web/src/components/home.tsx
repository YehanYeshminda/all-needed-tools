import { Command as CommandPrimitive } from 'cmdk'
import { ArrowDown, ArrowRight, Braces, FileStack, Image as ImageIcon, Pilcrow, Search, Send, Sun, type LucideIcon } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Mascot, nudgeMascot } from '@/components/critters'
import { display, eyebrow, gutter, pad } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { find, MOD, setHeroShown, ToolItem, usePreloadSelected } from '@/components/search-command'
import { SqueezeText } from '@/components/squeeze-text'
import { dropFormats, formatList } from '@/components/tools-page'
import { StatusDot } from '@/components/top-bar'
import { Button } from '@/components/ui/button'
import { CommandEmpty, CommandList } from '@/components/ui/command'
import { checkHealth, useHealth } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, tools, toolsByCategory, type Tool } from '@/tools'

const categoryIcon: Record<string, LucideIcon> = { Images: ImageIcon, Documents: FileStack, Text: Pilcrow, Developer: Braces, Everyday: Sun, Share: Send }

// Motion on this page never holds content back: the headline and blocks react to the pointer,
// and server numbers flash when a new reading arrives. Nothing moves on its own.

/** The landing page: a poster headline with search, one colour block per category, then the server. */
export function Home() {
  return (
    <>
      <section className={cn(gutter, 'py-12 md:py-14')}>
        <div className="flex items-end justify-between gap-8">
          {/* Letters near the mouse squeeze narrower along Archivo's width axis, then spring back. */}
          <SqueezeText
            lines={['File tools', 'without the', 'nonsense']}
            label="File tools without the nonsense."
            className={cn(display, 'text-[clamp(2.25rem,9vw,8.5rem)] leading-[0.86] tracking-[-0.035em]')}
          >
            <span className="text-[#2b4eff]">.</span>
          </SqueezeText>
          {/* Beside the headline where there's room for it; it reacts to the search and to files dropped on the page. */}
          <Mascot className="hidden w-[clamp(8rem,12vw,14rem)] shrink-0 cursor-pointer select-none xl:block" />
        </div>
        {/* Three ways in: search for the job, drop a file, or browse every tool. */}
        <div className="mt-10 grid gap-x-12 gap-y-6 md:mt-11 lg:grid-cols-[minmax(0,1fr)_minmax(0,38rem)] lg:items-end">
          <p className="max-w-[32rem] text-lg leading-snug md:text-[1.2rem]">
            {tools.length} free tools for images, PDFs, text, code and everyday sums. No sign-up, no watermarks. Files are processed in memory on a Rust server and never stored.
          </p>
          <div className="space-y-4">
            <HeroSearch />
            <div className="flex flex-wrap items-center justify-between gap-4">
              <DropCue />
              <Button asChild className="group h-12 w-full gap-3 px-6 text-sm font-extrabold font-stretch-112% uppercase sm:w-auto">
                <Link href="/tools">
                  All {tools.length} tools
                  <ArrowRight className="size-5 transition-transform duration-200 group-hover:translate-x-1" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
        <Mosaic />
        <YourTools />
      </section>

      {/* Six blocks with no empty slots: one column on phones, two on tablets, three from laptops up. */}
      <div className="grid grid-cols-1 border-t-2 border-foreground md:grid-cols-2 lg:grid-cols-3">
        {toolsByCategory.map(({ category, tools }, i) => {
          const Icon = categoryIcon[category]
          return (
            <section key={category} data-cat={category} className="group/block flex min-h-[27rem] flex-col gap-6 bg-(--cat) px-5 pt-7 pb-8 text-(--cat-fg) md:px-9">
              <div className="flex items-start justify-between">
                {/* On hover the number squeezes along Archivo's width axis and the icon tips over. */}
                <span className={cn(display, 'text-7xl leading-[0.8] transition-[font-stretch] duration-300 group-hover/block:font-stretch-62%')}>{pad(i + 1)}</span>
                {Icon && <Icon aria-hidden strokeWidth={1.75} className="size-14 transition-transform duration-300 ease-out group-hover/block:-rotate-12 group-hover/block:scale-110" />}
              </div>
              <h2 className={cn(display, 'text-3xl')}>{category}</h2>
              <ul className="border-t-2 border-current/50">
                {tools.map((t) => (
                  <li key={t.path} className="border-b-2 border-current/50">
                    {/* The description stays on one line, so the blocks stay short (it's in full in the tooltip and on the tool's
                        page); a long name wraps rather than lose its end. */}
                    <Link href={t.path} title={t.description} className="group flex flex-col gap-0.5 py-3 outline-none focus-visible:underline">
                      <span className="flex items-center justify-between gap-3 text-xl font-extrabold">
                        <span className="flex min-w-0 items-center gap-2.5">
                          <t.icon aria-hidden className="size-5 shrink-0" strokeWidth={2.25} />
                          {t.name}
                        </span>
                        <ArrowRight className="size-5 shrink-0 transition-transform duration-200 group-hover:translate-x-1.5" />
                      </span>
                      <span className="truncate pl-7.5 text-sm">{t.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-auto flex flex-wrap justify-between gap-x-4 gap-y-1 font-mono text-xs uppercase">
                <span>{formatList(tools)}</span>
                <span>
                  {tools.length} {tools.length === 1 ? 'tool' : 'tools'}
                </span>
              </p>
            </section>
          )
        })}
      </div>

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

const allTools = toolsByCategory.flatMap((g) => g.tools)
// Squares per row: all of them in one row on wide screens, two rows on tablets (one more square for All tools).
const across = { '--one': allTools.length + 1, '--two': Math.ceil((allTools.length + 1) / 2) } as CSSProperties

/**
 * Every tool as a square in its category's colour, in one strip under the search. Pointing at one names it and fades
 * the other categories back; a click opens it. Mouse only: the blocks below are the keyboard and screen reader way in.
 */
function Mosaic() {
  const [hover, setHover] = useState<Tool | null>(null)
  return (
    <div aria-hidden className="mt-10 hidden md:block" onPointerLeave={() => setHover(null)}>
      <p className="mb-3 flex min-h-6 items-baseline justify-between gap-4">
        {hover ? (
          <span className="min-w-0 truncate">
            <strong className="font-extrabold">{hover.name}</strong>
            <span className="text-muted-foreground"> · {hover.description}</span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">Every tool, one square each. Point at one to see it.</span>
        )}
        <span className={cn(eyebrow, 'shrink-0')}>{hover ? hover.category : `${allTools.length} tools · ${toolsByCategory.length} categories`}</span>
      </p>
      <div style={across} className="grid grid-cols-[repeat(var(--two),minmax(0,1fr))] gap-1 xl:grid-cols-[repeat(var(--one),minmax(0,1fr))]">
        {allTools.map((t) => (
          <Link
            key={t.path}
            href={t.path}
            tabIndex={-1}
            data-cat={t.category}
            onPointerEnter={() => setHover(t)}
            className={cn(
              'flex aspect-square items-center justify-center bg-(--cat) text-(--cat-fg) transition-[opacity,translate,box-shadow] duration-200',
              hover && hover.category !== t.category && 'opacity-25',
              hover === t && 'relative z-10 -translate-x-0.5 -translate-y-0.5 shadow-[3px_3px_0_var(--foreground)]',
            )}
          >
            <t.icon className="size-1/2" strokeWidth={2} />
          </Link>
        ))}
        <Link
          href="/tools"
          tabIndex={-1}
          onPointerEnter={() => setHover(null)}
          className="flex aspect-square items-center justify-center border-2 border-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          <ArrowRight className="size-1/2" />
        </Link>
      </div>
    </div>
  )
}

/** Type what you want to do; the best-matching tools drop down below, and Enter opens the first. */
function HeroSearch() {
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  usePreloadSelected(selected)

  // Tell the top bar when this box is on screen, so it can hide its own search button meanwhile.
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setHeroShown(e.isIntersecting), { rootMargin: '-64px 0px 0px 0px' })
    io.observe(input.current!)
    return () => {
      io.disconnect()
      setHeroShown(false)
    }
  }, [])

  return (
    // Results show while something is typed and the search has focus (clicking one keeps it: cmdk's root takes the focus).
    <CommandPrimitive label="Search tools" shouldFilter={false} value={selected} onValueChange={setSelected} className="group/search relative">
      <label className="flex h-14 items-center gap-3 border-2 border-foreground bg-background px-4 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-foreground">
        <Search aria-hidden className="size-5 shrink-0" />
        <CommandPrimitive.Input
          ref={input}
          data-hero-search // Ctrl/⌘ K lands here while this is on screen
          value={search}
          onValueChange={(s) => {
            const found = find(tools, s)
            setSearch(s)
            setSelected(`home ${found[0]?.name}`)
            if (s.trim()) nudgeMascot(found.length ? 'type' : 'empty')
          }}
          onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
          placeholder="What do you want to do? Compress a PDF, convert a CSV…"
          className="min-w-0 flex-1 bg-transparent text-base text-ellipsis outline-none placeholder:text-muted-foreground"
        />
        <span className="hidden font-mono text-xs text-muted-foreground uppercase sm:inline">{MOD} K</span>
      </label>
      {search && (
        <CommandList className="absolute inset-x-0 top-full z-20 mt-2 hidden max-h-80 border-2 border-foreground bg-popover p-1 shadow-[6px_6px_0_var(--foreground)] group-focus-within/search:block">
          <CommandEmpty>No tools match that yet.</CommandEmpty>
          {find(tools, search).map((t) => (
            <ToolItem key={t.path} tool={t} group="home" onSelect={() => navigate(t.path)} />
          ))}
        </CommandList>
      )}
    </CommandPrimitive>
  )
}

/** Dropping works anywhere on the page; this is the visible cue, and a click opens the file picker. */
function DropCue() {
  return (
    <label className="group flex cursor-pointer items-center gap-3 text-sm focus-within:underline">
      <span className="flex size-12 shrink-0 items-center justify-center border-2 border-dashed border-foreground transition-colors group-hover:bg-muted">
        <ArrowDown aria-hidden className="size-5" />
      </span>
      <span className="flex flex-col">
        <span className="font-bold group-hover:underline">Or drop a file anywhere</span>
        <span className="font-mono text-[0.7rem] text-muted-foreground uppercase">{dropFormats}</span>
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
  )
}

/** Your pinned tools, then the ones you used last; nothing on a first visit. An even grid (two columns on phones, three on
 * tablets), then one row of chips from 1280px, where all six fit beside the label. */
function YourTools() {
  const { pinned, recent } = useSettings()
  const mine = [...new Set([...pinned, ...recent])].map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined).slice(0, 6)
  if (!mine.length) return null
  return (
    <nav aria-label="Your tools" className="mt-8 grid grid-cols-2 gap-2 border-t-2 border-foreground pt-5 sm:grid-cols-3 xl:flex xl:flex-wrap xl:items-center">
      <span className={cn(eyebrow, 'col-span-full mb-1 xl:mr-3 xl:mb-0')}>Your tools</span>
      {mine.map((t) => (
        <Link key={t.path} href={t.path} data-cat={t.category} className="flex items-center gap-2.5 border-2 border-foreground py-1 pr-3.5 pl-1 text-sm leading-tight font-bold outline-none hover:bg-muted focus-visible:bg-muted">
          <span className="flex size-7 shrink-0 items-center justify-center bg-(--cat) text-(--cat-fg)">
            <t.icon aria-hidden className="size-4" />
          </span>
          {t.name}
        </Link>
      ))}
    </nav>
  )
}

/** Live numbers from /api/health. (Each tool's upload limit is on its own page and in the All tools list.) */
function Server() {
  const health = useHealth()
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

  const stats: [string, string][] = [
    ['Latency', health?.ok ? `${health.ms} ms` : '—'],
    ['Uptime', health?.ok && health.uptimeSecs !== undefined ? uptime(health.uptimeSecs) : '—'],
    ['Version', health?.version ?? '—'],
    ['Engine', 'Rust · Axum'],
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
      <dl className="grid grid-cols-2 gap-x-7 gap-y-6 md:grid-cols-4">
        {stats.map(([label, value], i) => (
          <div key={label} className="border-t-2 border-foreground pt-3">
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
