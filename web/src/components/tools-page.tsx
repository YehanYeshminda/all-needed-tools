import { ChevronRight, House, Settings } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { eyebrow, NewTag } from '@/components/editorial'
import { PinButton } from '@/components/pin-button'
import { useLimits } from '@/lib/api'
import { ANY_FILE } from '@/lib/formats'
import { Link, usePath } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { isNew, toolMeta, tools, toolsByCategory, type Tool } from '@/tools'

/** Every kind of file some tool opens, each once: "JPG PNG WebP GIF PDF TXT JSON…" ("Text" is the word counter's typing, not a file). */
export const dropFormats = [...new Set(tools.filter((t) => t.accept && t.accept !== ANY_FILE).flatMap((t) => t.formats.split(/[\s,]+/)))].filter((f) => f !== 'Text').join(' ')

const row = 'flex min-h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10'

function NavLink({ className, plain, ...props }: ComponentProps<typeof Link> & { plain?: boolean }) {
  const current = usePath() === props.href && !plain
  return <Link aria-current={current ? 'page' : undefined} className={cn(row, current && 'bg-accent font-semibold text-accent-foreground hover:bg-accent', className)} {...props} />
}

const ToolLink = ({ tool: t, plain, className }: { tool: Tool; plain?: boolean; className?: string }) => (
  <NavLink href={t.path} plain={plain} className={className}>
    <span className="min-w-0 truncate">{t.name}</span>
    {isNew(t) && <NewTag className="ml-auto" />}
  </NavLink>
)

/** Everywhere you can go: home and settings, your pinned tools, then every tool by category. A category opens with a click,
 * and when you open one of its tools; it stays open until you close it, so the list never shifts under the mouse. */
export function ToolNav({ className }: { className?: string }) {
  const path = usePath()
  const pinned = useSettings()
    .pinned.map((p) => tools.find((t) => t.path === p))
    .filter((t) => t !== undefined)
  const category = tools.find((t) => t.path === path)?.category
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [seen, setSeen] = useState<string>()
  if (path !== seen) {
    setSeen(path)
    if (category && !open.has(category)) setOpen(new Set(open).add(category))
  }

  // Bring the open tool into view when it's scrolled out of sight (opened from search, say), moving only the list.
  const list = useRef<HTMLElement>(null)
  useEffect(() => {
    const box = list.current
    const link = box?.querySelector('[data-all] [aria-current="page"]')
    if (!box || !link) return
    const b = box.getBoundingClientRect()
    const l = link.getBoundingClientRect()
    if (l.top < b.top || l.bottom > b.bottom) box.scrollTop += l.top - b.top - (b.height - l.height) / 2
  }, [path])

  return (
    <nav ref={list} aria-label="Tools" className={cn('min-h-0 flex-1 space-y-4 overflow-y-auto px-3 py-1', className)}>
      <div>
        <NavLink href="/">
          <House aria-hidden className="size-4" />
          Home
        </NavLink>
        <NavLink href="/settings">
          <Settings aria-hidden className="size-4" />
          Settings
        </NavLink>
      </div>
      {pinned.length > 0 && (
        <section>
          <h2 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">Pinned</h2>
          {pinned.map((t) => (
            <ToolLink key={t.path} tool={t} plain={open.has(t.category)} /> // marked in the list below instead
          ))}
        </section>
      )}
      <section data-all className="pb-3">
        <h2 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">
          <Link href="/tools" className="rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            All tools
          </Link>
        </h2>
        {toolsByCategory.map(({ category, tools }) => {
          const shown = open.has(category)
          return (
            <div key={category}>
              <button
                type="button"
                aria-expanded={shown}
                className={row}
                onClick={() => {
                  const next = new Set(open)
                  if (!next.delete(category)) next.add(category)
                  setOpen(next)
                }}
              >
                <ChevronRight aria-hidden className={cn('size-3.5 text-muted-foreground', shown && 'rotate-90')} />
                <span className="flex-1">{category}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{tools.length}</span>
              </button>
              {shown && tools.map((t) => <ToolLink key={t.path} tool={t} className="pl-8" />)}
            </div>
          )
        })}
      </section>
    </nav>
  )
}

/** /tools: the full index by category, one row per tool. */
export function ToolsIndex() {
  return (
    // Sized by the content column (container queries), not the window.
    <div className="@container max-w-5xl space-y-9">
      {toolsByCategory.map(({ category, tools }) => (
        <section key={category} aria-labelledby={`cat-${category}`}>
          <h2 id={`cat-${category}`} className={cn(eyebrow, 'pb-2 text-base')}>
            {category}
          </h2>
          <ul>
            {tools.map((t) => (
              <ToolRow key={t.path} tool={t} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function ToolRow({ tool: t }: { tool: Tool }) {
  const meta = toolMeta(t, useLimits())
  return (
    <li className="relative -mx-2 flex items-start gap-3 rounded-md border-t px-2 py-2.5 hover:bg-muted has-[a:focus-visible]:bg-muted">
      <t.icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="grid min-w-0 flex-1 gap-x-6 text-sm @2xl:grid-cols-[13rem_minmax(0,1fr)]">
        {/* The link covers the whole row. */}
        <Link href={t.path} className="flex items-center gap-2 self-start font-semibold outline-none after:absolute after:inset-0">
          {t.name}
          {isNew(t) && <NewTag />}
        </Link>
        <p className="text-muted-foreground">{t.description}</p>
        <p className="text-xs text-muted-foreground @2xl:col-start-2 @4xl:hidden">{meta}</p>
      </div>
      <span className="hidden shrink-0 pt-px text-xs text-muted-foreground @4xl:block">{meta}</span>
      {/* Above the row-wide link so it can be clicked on its own. */}
      <PinButton tool={t} className="relative z-10 -my-1" />
    </li>
  )
}
