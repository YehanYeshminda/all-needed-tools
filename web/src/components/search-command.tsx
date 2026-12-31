import { Command as CommandPrimitive, defaultFilter } from 'cmdk'
import { LayoutList, Search, Settings } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CommandEmpty, CommandGroup, CommandItem, CommandList } from '@/components/ui/command'
import { navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { preload, tools, toolsByCategory, type Tool } from '@/tools'

export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/**
 * What matches a search, best first, scored by cmdk but with a match in the name beating one only in the keywords ("date": Date
 * calculator before Remove photo metadata). We sort, not cmdk: it leaves results that come back as the search widens (backspace,
 * paste) in list order, so pair this with shouldFilter={false}. Also select the best match yourself as the search changes (a
 * controlled value): cmdk does it after the list re-renders, and first scrolls to the result selected before, which can push the
 * best one half out of view.
 */
/** The items matching `search`, best first. It's looked for as a phrase and, counting half, word by word, where an
 * item is as good as its worst word: "shrink pdf" finds what has both, in any order. Matches far weaker than the best one (letters scattered through
 * a name) are left out. */
const find = <T extends { name: string; keywords: string }>(list: T[], search: string) => {
  const words = search.trim().split(/\s+/)
  const found = list
    .map((x) => {
      const score = (s: string) => Math.max(defaultFilter(x.name, s), defaultFilter(x.name, s, x.keywords.split(' ')) / 2)
      return { x, score: score(search.trim()) + 0.5 * Math.min(...words.map(score)) }
    })
    .sort((a, b) => b.score - a.score)
  return found.filter((r) => r.score > found[0].score * 0.1).map((r) => r.x)
}

/** Fetches the highlighted result's page early, so Enter opens it at once. Results' values end with the tool's name. */
function usePreloadSelected(selected: string) {
  useEffect(() => {
    const t = tools.find((t) => selected.endsWith(` ${t.name}`))
    if (t) preload(t.path)
  }, [selected])
}

/** One tool as a search result. `group` keeps cmdk's values unique when a tool is listed twice. */
function ToolItem({ tool: t, group, onSelect }: { tool: Tool; group: string; onSelect: () => void }) {
  return (
    <CommandItem value={`${group} ${t.name}`} onSelect={onSelect} className="items-start">
      <t.icon aria-hidden className="mt-0.5 text-muted-foreground" />
      <div className="flex min-w-0 flex-col">
        <span>{t.name}</span>
        <span className="text-xs text-muted-foreground">{t.description}</span>
      </div>
    </CommandItem>
  )
}

/** The search box: click it or press Ctrl/⌘ K, and the results open right below. Escape or clicking elsewhere closes them. */
export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  usePreloadSelected(selected)
  const input = useRef<HTMLInputElement>(null)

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
      <a.icon aria-hidden className="text-muted-foreground" />
      {a.name}
    </CommandItem>
  )

  const results = (s: string) =>
    find([...tools.map((t) => ({ ...t, value: `all ${t.name}`, node: item(t, 'all') })), ...app.map((a) => ({ ...a, value: a.name, node: appItem(a) }))], s)
  const type = (s: string) => {
    setSearch(s)
    setSelected(results(s)[0]?.value ?? '')
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (document.activeElement === input.current) input.current?.blur()
        else input.current?.focus()
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return (
    <CommandPrimitive
      label="Search tools"
      shouldFilter={false}
      value={selected}
      onValueChange={setSelected}
      // Clicking a result moves focus to cmdk's root, still inside, so only leaving it altogether closes.
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
      className="relative outline-none"
    >
      <label className="flex h-9 items-center gap-2 rounded-lg border border-input bg-background px-2.5 text-sm focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30">
        <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <CommandPrimitive.Input
          ref={input}
          value={search}
          onValueChange={type}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => e.key === 'Escape' && hide()}
          placeholder="Search tools"
          className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
        />
        <kbd className="hidden font-sans text-xs whitespace-nowrap text-muted-foreground md:inline">{open ? 'Esc' : `${MOD} K`}</kbd>
      </label>
      {open && (
        // Under the box: from its left edge in the sidebar, from its right edge in the top bar, and as wide as a phone's screen.
        <CommandList className="absolute top-full right-0 z-40 mt-1.5 max-h-[min(32rem,calc(100svh-6rem))] w-[27rem] max-w-[calc(100vw-1rem)] rounded-lg border bg-popover p-1 text-popover-foreground shadow-lg max-sm:fixed max-sm:inset-x-2 max-sm:top-12 max-sm:w-auto max-sm:max-w-none xl:right-auto xl:left-0">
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
  )
}
