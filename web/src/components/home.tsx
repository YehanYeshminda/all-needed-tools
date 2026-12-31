import { Command as CommandPrimitive } from 'cmdk'
import { ArrowDown, ArrowRight, Search } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { Mascot, nudgeMascot } from '@/components/critters'
import { display, eyebrow, gutter, NewTag, pad } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { find, MOD, setHeroShown, ToolItem, usePreloadSelected } from '@/components/search-command'
import { SqueezeText } from '@/components/squeeze-text'
import { dropFormats } from '@/components/tools-page'
import { StatusDot } from '@/components/top-bar'
import { Button } from '@/components/ui/button'
import { CommandEmpty, CommandList } from '@/components/ui/command'
import { checkHealth, useHealth } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, isNew, tools, toolsByCategory, type Tool } from '@/tools'

// Motion on this page never holds content back: the headline and blocks react to the pointer,
// and server numbers flash when a new reading arrives. Nothing moves on its own.

/** The landing page: a poster headline with search, the tools grouped by task, then the server. */
export function Home() {
  // The tool pointed at in the strip, lit up wherever it sits in the task rows.
  const [spot, setSpot] = useState<string | null>(null)
  // The tools the hero search matches while something is typed in it, lit up in the strip and the task rows.
  const [found, setFound] = useState<Tool[] | null>(null)
  const lit = new Set([...(found ?? []).map((t) => t.path), ...(spot ? [spot] : [])])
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
            <HeroSearch onFound={setFound} />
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
        <Mosaic onSpot={setSpot} found={found} />
        <YourTools />
      </section>

      <Tasks lit={lit} />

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
 * Every tool as a square in its category's colour, in one strip under the search. Pointing at one names it, fades
 * the other categories back and lights it up in the task rows below; a click opens it. Mouse only: the blocks below are the keyboard and screen reader way in.
 */
function Mosaic({ onSpot, found }: { onSpot: (path: string | null) => void; found: Tool[] | null }) {
  const [hover, setHover] = useState<Tool | null>(null)
  return (
    <div aria-hidden className="mt-10 hidden md:block" onPointerLeave={() => {
        setHover(null)
        onSpot(null)
      }}>
      <p className="mb-3 flex min-h-6 items-baseline justify-between gap-4">
        {hover ? (
          <span className="min-w-0 truncate">
            <strong className="font-extrabold">{hover.name}</strong>
            {isNew(hover) && <NewTag className="ml-2 align-[0.15em]" />}
            <span className="text-muted-foreground"> · {hover.description}</span>
          </span>
        ) : (
          <span className="text-sm text-muted-foreground">
            {found ? `${found.length} ${found.length === 1 ? 'tool matches' : 'tools match'} your search.` : 'Every tool, one square each. Point at one to see it.'}
          </span>
        )}
        <span className={cn(eyebrow, 'shrink-0')}>{hover ? hover.category : `${allTools.length} tools · ${toolsByCategory.length} categories`}</span>
      </p>
      <div style={across} className="grid grid-cols-[repeat(var(--two),minmax(0,1fr))] gap-1 xl:grid-cols-[repeat(var(--one),minmax(0,1fr))]">
        {allTools.map((t) => (
          <Link
            key={t.path}
            href={t.path}
            grow
            tabIndex={-1}
            data-cat={t.category}
            onPointerEnter={() => {
              setHover(t)
              onSpot(t.path)
            }}
            className={cn(
              'flex aspect-square items-center justify-center bg-(--cat) text-(--cat-fg) transition-[opacity,translate,box-shadow] duration-200',
              hover ? hover.category !== t.category && 'opacity-25' : found && !found.includes(t) && 'opacity-20',
              hover === t && 'relative z-10 -translate-x-0.5 -translate-y-0.5 shadow-[3px_3px_0_var(--foreground)]',
            )}
          >
            <t.icon className="size-1/2" strokeWidth={2} />
          </Link>
        ))}
        <Link
          href="/tools"
          tabIndex={-1}
          onPointerEnter={() => {
            setHover(null)
            onSpot(null)
          }}
          className="flex aspect-square items-center justify-center border-2 border-foreground transition-colors hover:bg-foreground hover:text-background"
        >
          <ArrowRight className="size-1/2" />
        </Link>
      </div>
    </div>
  )
}

// What people come here to do, each with the tools that do it. A tool that does more than one job sits in each of its
// rows; one that's in no row yet lands in "Everything else", so a newly added tool never goes missing from the page.
const TASKS: { title: string; note: string; paths: string[] }[] = [
  { title: 'Make it smaller', note: 'Shrink files for email, an upload or the web.', paths: ['/image-compressor', '/compress-pdf', '/resize-image'] },
  { title: 'Change the format', note: 'Turn one kind of file into another.', paths: ['/svg-to-png', '/pdf-to-images', '/images-to-pdf', '/pdf-to-text', '/csv-json-excel', '/yaml-json', '/base64'] },
  { title: 'Combine or split', note: 'Join files into one, or pull them apart.', paths: ['/merge-pdf', '/split-pdf', '/combine-images', '/extract-pdf-images', '/organize-pdf'] },
  { title: 'Edit a picture', note: 'Crop it, cover things up, mark it or pick its colours.', paths: ['/crop-image', '/resize-image', '/blur-image', '/watermark-image', '/color-picker'] },
  { title: 'Finish a PDF', note: 'Sign, number, stamp and lock it before it goes out.', paths: ['/sign-pdf', '/pdf-page-numbers', '/organize-pdf', '/lock-pdf'] },
  { title: 'Keep it private', note: 'Hide what shouldn’t be seen, or send it safely.', paths: ['/blur-image', '/remove-photo-metadata', '/lock-pdf', '/one-time-secret', '/password-generator'] },
  { title: 'Work with text', note: 'Count, compare, tidy and preview writing.', paths: ['/word-counter', '/text-compare', '/case-converter', '/sort-lines', '/markdown-preview', '/lorem-ipsum'] },
  { title: 'Check or decode', note: 'See what’s inside something, and whether it’s right.', paths: ['/json-formatter', '/jwt-decoder', '/regex-tester', '/base64', '/url-encoder', '/hash-generator', '/qr-code-reader', '/webhook-inspector'] },
  { title: 'Make something new', note: 'Codes, icons, IDs, passwords and filler text.', paths: ['/qr-code-generator', '/favicon-maker', '/password-generator', '/uuid-generator', '/lorem-ipsum', '/short-links'] },
  { title: 'Work it out', note: 'Sums, units, dates and times.', paths: ['/unit-converter', '/percentage-calculator', '/loan-calculator', '/date-calculator', '/time-zone-converter', '/number-base', '/timestamp-converter'] },
  { title: 'Send and share', note: 'Get something from here to someone else.', paths: ['/send-files', '/one-time-secret', '/clipboard', '/short-links'] },
]

const taskRows = (() => {
  const rows = TASKS.map((r) => ({ ...r, tools: r.paths.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined) }))
  const placed = new Set(TASKS.flatMap((r) => r.paths))
  const rest = tools.filter((t) => !placed.has(t.path))
  return rest.length ? [...rows, { title: 'Everything else', note: 'Tools that don’t fit a job above yet.', paths: [], tools: rest }] : rows
})()

/**
 * Every tool, grouped by the job it does rather than the kind of file: one row per task, its tools as chips in their
 * category's colour. Pointing at a chip (or tabbing to it) puts that tool's description where the row's note was.
 * `lit` holds the tools pointed at in the strip or matched by the search; their chips light up in every row they're in.
 */
function Tasks({ lit }: { lit: Set<string> }) {
  const [hover, setHover] = useState<{ row: number; tool: Tool } | null>(null)
  return (
    <section aria-labelledby="tasks-title" className={cn(gutter, 'border-t-2 border-foreground py-10 md:py-12')}>
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <h2 id="tasks-title" className={cn(display, 'text-3xl leading-none tracking-[-0.02em] md:text-5xl')}>
          What do you need to do?
        </h2>
        <Link href="/tools" className={cn(eyebrow, 'flex items-center gap-1.5 hover:underline')}>
          All {tools.length} tools by category <ArrowRight className="size-3.5" />
        </Link>
      </header>
      <ol onPointerLeave={() => setHover(null)}>
        {taskRows.map((r, i) => (
          <li key={r.title} className="grid gap-x-10 gap-y-3 border-t-2 border-foreground py-3.5 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:items-center">
            <div className="flex gap-4">
              <span className="w-5 shrink-0 pt-1 font-mono text-xs text-muted-foreground tabular-nums">{pad(i + 1)}</span>
              <div className="min-w-0">
                <h3 className={cn(display, 'text-lg leading-none tracking-[-0.01em] md:text-xl')}>{r.title}</h3>
                {/* On wide screens two lines tall either way, so swapping the note for a description never moves the rows below. */}
                <p className="mt-1.5 text-sm text-muted-foreground lg:line-clamp-2 lg:min-h-10">{hover?.row === i ? hover.tool.description : r.note}</p>
              </div>
            </div>
            <ul className="flex flex-wrap content-start gap-2">
              {r.tools.map((t) => (
                <li key={t.path}>
                  <Link
                    href={t.path}
                    grow
                    title={t.description}
                    data-cat={t.category}
                    data-spot={lit.has(t.path) || undefined}
                    onPointerEnter={() => setHover({ row: i, tool: t })}
                    onFocus={() => setHover({ row: i, tool: t })}
                    className="group flex items-center gap-2.5 border-2 border-foreground py-1 pr-3 pl-1 text-sm leading-tight font-bold outline-none transition-colors duration-150 hover:bg-(--cat) hover:text-(--cat-fg) focus-visible:bg-(--cat) focus-visible:text-(--cat-fg) data-spot:bg-(--cat) data-spot:text-(--cat-fg)"
                  >
                    <span className="flex size-7 shrink-0 items-center justify-center bg-(--cat) text-(--cat-fg) transition-colors duration-150 group-hover:bg-(--cat-fg) group-hover:text-(--cat) group-focus-visible:bg-(--cat-fg) group-focus-visible:text-(--cat) group-data-spot:bg-(--cat-fg) group-data-spot:text-(--cat)">
                      <t.icon aria-hidden className="size-4" />
                    </span>
                    {t.name}
                    {isNew(t) && <NewTag />}
                  </Link>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Type what you want to do; the best-matching tools drop down below, and Enter opens the first. */
function HeroSearch({ onFound }: { onFound: (found: Tool[] | null) => void }) {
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
            const clear = find(tools, s, 0.3) // the clear matches, not every fuzzy one
            onFound(s.trim() ? clear : null)
            if (s.trim()) nudgeMascot(clear.length === 1 ? 'one' : found.length ? 'type' : 'empty')
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            setSearch('')
            onFound(null)
          }}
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

/** Dropping and pasting work anywhere on the page; this is the visible cue, and a click opens the file picker. */
function DropCue() {
  return (
    <label className="group flex cursor-pointer items-center gap-3 text-sm focus-within:underline">
      <span className="flex size-12 shrink-0 items-center justify-center border-2 border-dashed border-foreground transition-colors group-hover:bg-muted">
        <ArrowDown aria-hidden className="size-5" />
      </span>
      <span className="flex flex-col">
        <span className="font-bold group-hover:underline">Drop or paste a file anywhere</span>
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
        <Link key={t.path} href={t.path} grow data-cat={t.category} className="flex items-center gap-2.5 border-2 border-foreground py-1 pr-3.5 pl-1 text-sm leading-tight font-bold outline-none hover:bg-muted focus-visible:bg-muted">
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
