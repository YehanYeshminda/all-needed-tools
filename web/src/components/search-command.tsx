import { defaultFilter } from 'cmdk'
import { LayoutList, Search, Settings } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { Popover } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { tools, toolsByCategory, type Tool } from '@/tools'

export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/**
 * What matches a search, best first, scored by cmdk but with a match in the name beating one only in the keywords ("date": Date
 * calculator before Remove photo metadata). We sort, not cmdk: it leaves results that come back as the search widens (backspace,
 * paste) in list order, so pair this with shouldFilter={false}. Also select the best match yourself as the search changes (a
 * controlled value): cmdk does it after the list re-renders, and first scrolls to the result selected before, which can push the
 * best one half out of view.
 */
export const find = <T extends { name: string; keywords: string }>(list: T[], search: string) =>
  list
    .map((x) => ({ x, score: Math.max(defaultFilter(x.name, search.trim()), defaultFilter(x.name, search.trim(), x.keywords.split(' ')) / 2) }))
    .filter((r) => r.score > 0)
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

/** The top bar's search: a dropdown under its button, also opened with Ctrl/⌘ K. */
export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState('')
  // Each time it opens, it starts from an empty search.
  const show = (next: boolean) => {
    setOpen(next)
    setSearch('')
  }
  const recent = useSettings().recent.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)
  const go = (path: string) => {
    show(false)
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

  // While the home page's own search box is on screen, this button steps aside (closing if open) and Ctrl/⌘ K goes to that box.
  const heroShown = useSyncExternalStore(subscribeHero, () => heroOnScreen)
  if (heroShown && open) setOpen(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        if (heroShown) return document.querySelector<HTMLInputElement>('[data-hero-search]')?.focus()
        setOpen((o) => !o)
        setSearch('')
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [heroShown])

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger asChild>
        <Button variant="outline" aria-label="Search tools" className={cn('size-9 border-2 px-0 font-semibold data-[state=open]:bg-muted md:w-auto md:gap-4 md:px-3.5', heroShown && 'hidden')}>
          <span className="flex items-center gap-2">
            <Search />
            <span className="hidden md:inline">Search</span>
          </span>
          <span className="hidden font-mono text-xs text-muted-foreground uppercase md:inline">{MOD} K</span>
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        {/* Opening focuses the search field (the first focusable thing inside); Escape or a click outside closes it. */}
        <Popover.Content
          align="end"
          sideOffset={8}
          collisionPadding={16}
          aria-label="Search tools"
          className="z-50 w-[min(28rem,calc(100vw-2rem))] border-2 border-foreground bg-popover shadow-[6px_6px_0_var(--foreground)] outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-1"
        >
          <Command label="Search tools" shouldFilter={false} value={selected} onValueChange={setSelected}>
            <CommandInput placeholder="What do you want to do?" value={search} onValueChange={type} />
            <CommandList>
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
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
