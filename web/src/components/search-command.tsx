import { Command as CommandPrimitive, defaultFilter } from 'cmdk'
import { LayoutList, Search, Settings } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { preload, tools, toolsByCategory, type Tool } from '@/tools'

export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/**
 * What matches a search, best first, scored by cmdk but with a match in the name beating one only in the keywords ("date": Date
 * calculator before Remove photo metadata). We sort, not cmdk: it leaves results that come back as the search widens (backspace,
 * paste) in list order, so pair this with shouldFilter={false}. Also select the best match yourself as the search changes (a
 * controlled value): cmdk does it after the list re-renders, and first scrolls to the result selected before, which can push the
 * best one half out of view.
 */
/** The items matching `search`, best first. cmdk's match is fuzzy; `min` keeps only stronger ones: words in the name or
 * keywords score 0.3 and up, letters scattered through them well under 0.1. */
export const find = <T extends { name: string; keywords: string }>(list: T[], search: string, min = 0) =>
  list
    .map((x) => ({ x, score: Math.max(defaultFilter(x.name, search.trim()), defaultFilter(x.name, search.trim(), x.keywords.split(' ')) / 2) }))
    .filter((r) => r.score > min)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.x)

// Whether the home page's own search box is on screen (not under the top bar). The box reports it while it's mounted.
let heroOnScreen = false
const heroListeners = new Set<() => void>()
export const setHeroShown = (shown: boolean) => {
  heroOnScreen = shown
  heroListeners.forEach((f) => f())
}
const subscribeHero = (f: () => void) => {
  heroListeners.add(f)
  return () => heroListeners.delete(f)
}

/** One tool as a search result, in its category's colour. `group` keeps cmdk's values unique when a tool is listed twice. */
/** Fetches the highlighted result's page early, so Enter opens it at once. Results' values end with the tool's name. */
export function usePreloadSelected(selected: string) {
  useEffect(() => {
    const t = tools.find((t) => selected.endsWith(` ${t.name}`))
    if (t) preload(t.path)
  }, [selected])
}

export function ToolItem({ tool: t, group, onSelect }: { tool: Tool; group: string; onSelect: () => void }) {
  return (
    <CommandItem value={`${group} ${t.name}`} data-cat={t.category} onSelect={onSelect}>
      <span className="flex size-8 shrink-0 items-center justify-center bg-(--cat) text-(--cat-fg)">
        <t.icon className="text-current!" />
      </span>
      <div className="flex flex-col">
        <span>{t.name}</span>
        <span className="text-xs text-muted-foreground">{t.description}</span>
      </div>
    </CommandItem>
  )
}

/**
 * The top bar's search: a button that, clicked or on Ctrl/⌘ K, grows leftwards into a search bar laid over the top bar,
 * with the results right below it at the same width. Escape or clicking elsewhere shrinks it back.
 */
export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  const [width, setWidth] = useState(0)
  usePreloadSelected(selected)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  // Up to 40rem wide, stopping 1rem short of the screen's left edge.
  const show = () => {
    setWidth(Math.min(640, box.current!.getBoundingClientRect().right - 16))
    setOpen(true)
  }
  // Each time it closes, the search empties.
  const close = () => {
    setOpen(false)
    setSearch('')
  }
  const hide = () => {
    close()
    input.current?.blur()
  }
  const recent = useSettings().recent.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)
  const go = (path: string) => {
    hide()
    navigate(path)
  }
  const item = (t: Tool, group: string) => <ToolItem key={t.path} tool={t} group={group} onSelect={() => go(t.path)} />

  const app = [
    { path: '/tools', name: 'All tools', icon: LayoutList, keywords: 'index list browse' },
    { path: '/settings', name: 'Settings', icon: Settings, keywords: 'preferences theme accent color motion defaults' },
  ]
  const appItem = (a: (typeof app)[number]) => (
    <CommandItem key={a.path} value={a.name} onSelect={() => go(a.path)}>
      <a.icon />
      {a.name}
    </CommandItem>
  )

  const results = (s: string) =>
    find([...tools.map((t) => ({ ...t, value: `all ${t.name}`, node: item(t, 'all') })), ...app.map((a) => ({ ...a, value: a.name, node: appItem(a) }))], s)
  const type = (s: string) => {
    setSearch(s)
    setSelected(results(s)[0]?.value ?? '')
  }

  // While the home page's own search box is on screen, this one steps aside and Ctrl/⌘ K goes to that box.
  const heroShown = useSyncExternalStore(subscribeHero, () => heroOnScreen)
  if (heroShown && open) close()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (heroShown) return document.querySelector<HTMLInputElement>('[data-hero-search]')?.focus()
        if (document.activeElement === input.current) input.current?.blur()
        else input.current?.focus()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [heroShown])

  return (
    // The footprint in the bar stays button-sized; the open bar is laid over the top bar from its right edge.
    <div ref={box} className={cn('relative size-9 md:w-44', heroShown && 'hidden')}>
      <CommandPrimitive
        label="Search tools"
        shouldFilter={false}
        value={selected}
        onValueChange={setSelected}
        // Clicking a result moves focus to cmdk's root, still inside, so only leaving it altogether closes.
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
        style={open ? { width } : undefined}
        className="absolute top-0 right-0 z-40 w-full transition-[width] duration-300 ease-out in-[.reduce-motion]:transition-none"
      >
        <label
          className={cn(
            'flex h-9 items-center border-2 border-foreground bg-background text-sm',
            open ? 'gap-2.5 px-3' : 'cursor-pointer gap-0 px-2 hover:bg-muted md:gap-2.5 md:px-3',
          )}
        >
          <Search aria-hidden className="size-4 shrink-0" />
          <CommandPrimitive.Input
            ref={input}
            value={search}
            onValueChange={type}
            onFocus={show}
            onKeyDown={(e) => e.key === 'Escape' && hide()}
            placeholder={open ? 'What do you want to do?' : 'Search'}
            className={cn('min-w-0 flex-1 bg-transparent outline-none', open ? 'placeholder:text-muted-foreground' : 'cursor-pointer font-semibold placeholder:text-foreground')}
          />
          <kbd className="hidden font-mono text-xs text-muted-foreground uppercase md:inline">{open ? 'Esc' : `${MOD} K`}</kbd>
        </label>
        {open && (
          <CommandList className="absolute inset-x-0 top-full mt-2 max-h-[min(30rem,calc(100svh-6rem))] border-2 border-foreground bg-popover p-1 text-popover-foreground shadow-[6px_6px_0_var(--foreground)]">
            <CommandEmpty>No tools match that yet.</CommandEmpty>
            {search ? (
              // While typing, one list with the best match first.
              results(search).map((r) => r.node)
            ) : (
              <>
                {recent.length > 0 && <CommandGroup heading="Recent">{recent.slice(0, 3).map((t) => item(t, 'recent'))}</CommandGroup>}
                {toolsByCategory.map(({ category, tools }) => (
                  <CommandGroup key={category} heading={category}>
                    {tools.map((t) => item(t, category))}
                  </CommandGroup>
                ))}
                <CommandGroup heading="App">{app.map(appItem)}</CommandGroup>
              </>
            )}
          </CommandList>
        )}
      </CommandPrimitive>
    </div>
  )
}
