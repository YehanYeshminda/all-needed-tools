import { Command as CommandPrimitive } from 'cmdk'
import { ArrowDown, ArrowRight, Braces, FileStack, Image as ImageIcon, Pilcrow, Search, Send, Sun, type LucideIcon } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Mascot, nudgeMascot } from '@/components/critters'
import { display, eyebrow, gutter, NewTag, pad } from '@/components/editorial'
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
import { getSettings, useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, isNew, tools, toolsByCategory, type Tool } from '@/tools'

const categoryIcon: Record<string, LucideIcon> = { Images: ImageIcon, Documents: FileStack, Text: Pilcrow, Developer: Braces, Everyday: Sun, Share: Send }

// Motion on this page never holds content back: the headline and blocks react to the pointer,
// and server numbers flash when a new reading arrives. Nothing moves on its own.

/** The landing page: a poster headline with search, one colour block per category, then the server. */
export function Home() {
  // The category the board shows: the one you used last, else the first. Pointing at the strip changes it too.
  const [cat, setCat] = useState<Category>(() => tools.find((t) => t.path === getSettings().recent[0])?.category ?? toolsByCategory[0].category)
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
        <Mosaic onCategory={setCat} />
        <YourTools />
      </section>

      <Board cat={cat} onPick={setCat} />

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
type Category = Tool['category']
// Squares per row: all of them in one row on wide screens, two rows on tablets (one more square for All tools).
const across = { '--one': allTools.length + 1, '--two': Math.ceil((allTools.length + 1) / 2) } as CSSProperties

/**
 * Every tool as a square in its category's colour, in one strip under the search. Pointing at one names it, fades
 * the other categories back and turns the board below to its category; a click opens it. Mouse only: the blocks below are the keyboard and screen reader way in.
 */
function Mosaic({ onCategory }: { onCategory: (c: Category) => void }) {
  const [hover, setHover] = useState<Tool | null>(null)
  return (
    <div aria-hidden className="mt-10 hidden md:block" onPointerLeave={() => setHover(null)}>
      <p className="mb-3 flex min-h-6 items-baseline justify-between gap-4">
        {hover ? (
          <span className="min-w-0 truncate">
            <strong className="font-extrabold">{hover.name}</strong>
            {isNew(hover) && <NewTag className="ml-2 align-[0.15em]" />}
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
            onPointerEnter={() => {
              setHover(t)
              onCategory(t.category)
            }}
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

/**
 * Every tool, one category at a time: six coloured tabs, and the chosen category's tools below them. A tab is picked by
 * clicking it, by resting the mouse on it a moment, or with the arrow keys. All six panels share one grid cell, so the
 * board is as tall as the longest and nothing below it jumps when you switch.
 */
function Board({ cat, onPick }: { cat: Category; onPick: (c: Category) => void }) {
  const root = useRef<HTMLElement>(null)
  const intent = useRef(0)
  const first = useRef(true)

  // On a switch the new tools rise a few pixels into place, one after another. They're readable from the first frame.
  useGSAP(
    () => {
      if (first.current) return void (first.current = false)
      gsap.fromTo(`[data-panel="${cat}"] [data-card]`, { y: 10 }, { y: 0, duration: 0.3, stagger: 0.015 })
    },
    { dependencies: [cat], scope: root },
  )

  const keys = (e: React.KeyboardEvent) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    const i = toolsByCategory.findIndex((g) => g.category === cat)
    const next = toolsByCategory[(i + step + toolsByCategory.length) % toolsByCategory.length].category
    onPick(next)
    root.current?.querySelector<HTMLElement>(`#tab-${next}`)?.focus()
  }

  return (
    <section ref={root} aria-label="Tools by category" className="border-t-2 border-foreground">
      <div role="tablist" aria-label="Categories" onKeyDown={keys} className="grid grid-cols-3 md:grid-cols-6">
        {toolsByCategory.map(({ category, tools }, i) => {
          const on = category === cat
          const Icon = categoryIcon[category]
          const fresh = tools.filter(isNew).length
          return (
            <button
              key={category}
              id={`tab-${category}`}
              role="tab"
              aria-selected={on}
              aria-controls={`panel-${category}`}
              tabIndex={on ? 0 : -1}
              data-cat={category}
              onClick={() => onPick(category)}
              onPointerEnter={(e) => {
                if (e.pointerType === 'mouse') intent.current = window.setTimeout(() => onPick(category), 120)
              }}
              onPointerLeave={() => clearTimeout(intent.current)}
              className={cn(
                'flex min-w-0 flex-col gap-3 border-t-8 border-(--cat) px-4 pt-4 pb-3.5 text-left outline-none transition-colors duration-200 md:px-6',
                on ? 'bg-(--cat) text-(--cat-fg)' : 'hover:bg-(--cat)/15 focus-visible:bg-(--cat)/15',
              )}
            >
              <span className="flex items-start justify-between gap-2">
                <span className={cn(display, 'text-4xl leading-[0.8] transition-[font-stretch] duration-300', on && 'font-stretch-62%')}>{pad(i + 1)}</span>
                {Icon && <Icon aria-hidden strokeWidth={1.75} className={cn('size-7 shrink-0 transition-transform duration-300', on && '-rotate-12')} />}
              </span>
              <span className={cn(display, 'truncate text-base leading-none max-sm:text-sm max-sm:font-stretch-100% lg:text-lg')}>{category}</span>
              <span className="flex flex-wrap items-center gap-2 font-mono text-xs uppercase">
                {tools.length} tools
                {fresh > 0 && <NewTag className={on ? 'bg-(--cat-fg) text-(--cat)' : undefined}>{fresh} new</NewTag>}
              </span>
            </button>
          )
        })}
      </div>
      <div className="grid">
        {toolsByCategory.map(({ category, tools }) => {
          const on = category === cat
          return (
            <div
              key={category}
              id={`panel-${category}`}
              role="tabpanel"
              aria-labelledby={`tab-${category}`}
              data-panel={category}
              data-cat={category}
              inert={!on}
              className={cn('col-start-1 row-start-1 flex flex-col bg-(--cat) px-4 pt-2 pb-6 text-(--cat-fg) md:px-6', !on && 'invisible')}
            >
              <ul className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {tools.map((t) => (
                  <li key={t.path} data-card className="border-t-2 border-current/40">
                    <Link href={t.path} title={t.description} className="group flex h-full flex-col gap-1 py-3.5 outline-none focus-visible:underline">
                      <span className="flex items-center gap-2.5 text-lg leading-tight font-extrabold">
                        <t.icon aria-hidden className="size-5 shrink-0" strokeWidth={2.25} />
                        <span className="min-w-0 flex-1">{t.name}</span>
                        {isNew(t) && <NewTag className="bg-(--cat-fg) text-(--cat)" />}
                        <ArrowRight className="size-5 shrink-0 transition-transform duration-200 group-hover:translate-x-1" />
                      </span>
                      <span className="line-clamp-2 pl-7.5 text-sm">{t.description}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-auto flex flex-wrap justify-between gap-x-4 gap-y-1 border-t-2 border-current/40 pt-3 font-mono text-xs uppercase">
                <span>{formatList(tools)}</span>
                <Link href="/tools" className="hover:underline">
                  All {allTools.length} tools →
                </Link>
              </p>
            </div>
          )
        })}
      </div>
    </section>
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
