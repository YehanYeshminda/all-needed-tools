import { LayoutList, Search, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Popover } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { tools, toolsByCategory, type Tool } from '@/tools'

export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

/** The top bar's search: a dropdown under its button, also opened with Ctrl/⌘ K. */
export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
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
  const item = (t: Tool, group: string) => (
    // cmdk needs unique values, so the group is part of it.
    <CommandItem key={t.path} value={`${group} ${t.name} ${t.keywords}`} data-cat={t.category} onSelect={() => go(t.path)}>
      <span className="flex size-8 shrink-0 items-center justify-center bg-(--cat) text-(--cat-fg)">
        <t.icon className="text-current!" />
      </span>
      <div className="flex flex-col">
        <span>{t.name}</span>
        <span className="text-xs text-muted-foreground">{t.description}</span>
      </div>
    </CommandItem>
  )

  const app = [
    <CommandItem key="tools" value="all tools index list browse" onSelect={() => go('/tools')}>
      <LayoutList />
      All tools
    </CommandItem>,
    <CommandItem key="settings" value="settings preferences theme accent color motion defaults" onSelect={() => go('/settings')}>
      <Settings />
      Settings
    </CommandItem>,
  ]

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
        setSearch('')
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Popover.Trigger asChild>
        <Button variant="outline" aria-label="Search tools" className="size-9 border-2 px-0 font-semibold data-[state=open]:bg-muted md:w-auto md:gap-4 md:px-3.5">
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
          <Command label="Search tools">
            <CommandInput placeholder="What do you want to do?" value={search} onValueChange={setSearch} />
            <CommandList>
              <CommandEmpty>No tools match that yet.</CommandEmpty>
              {search ? (
                // While typing, one list with the best match first: cmdk ranks the items in a group, but not the groups.
                <>
                  {tools.map((t) => item(t, 'all'))}
                  {app}
                </>
              ) : (
                <>
                  {recent.length > 0 && <CommandGroup heading="Recent">{recent.slice(0, 3).map((t) => item(t, 'recent'))}</CommandGroup>}
                  {toolsByCategory.map(({ category, tools }) => (
                    <CommandGroup key={category} heading={category}>
                      {tools.map((t) => item(t, category))}
                    </CommandGroup>
                  ))}
                  <CommandGroup heading="App">{app}</CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
