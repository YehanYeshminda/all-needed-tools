import { LayoutList, Search, Settings } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { navigate } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { tools, toolsByCategory, type Tool } from '@/tools'

export const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

export function SearchCommand() {
  const [open, setOpen] = useState(false)
  const recent = useSettings().recent.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)
  const go = (path: string) => {
    setOpen(false)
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [])

  return (
    <>
      <Button
        variant="outline"
        aria-label="Search tools"
        className="size-9 border-2 px-0 font-semibold md:w-auto md:gap-4 md:px-3.5"
        onClick={() => setOpen(true)}
      >
        <span className="flex items-center gap-2">
          <Search />
          <span className="hidden md:inline">Search</span>
        </span>
        <span className="hidden font-mono text-xs text-muted-foreground uppercase md:inline">{MOD} K</span>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search tools" description="Find a tool by name or what it does">
        <Command>
          <CommandInput placeholder="What do you want to do?" />
          <CommandList>
            <CommandEmpty>No tools match that yet.</CommandEmpty>
            {recent.length > 0 && <CommandGroup heading="Recent">{recent.slice(0, 3).map((t) => item(t, 'recent'))}</CommandGroup>}
            {toolsByCategory.map(({ category, tools }) => (
              <CommandGroup key={category} heading={category}>
                {tools.map((t) => item(t, category))}
              </CommandGroup>
            ))}
            <CommandGroup heading="App">
              <CommandItem value="all tools index list browse" onSelect={() => go('/tools')}>
                <LayoutList />
                All tools
              </CommandItem>
              <CommandItem value="settings preferences theme accent color motion defaults" onSelect={() => go('/settings')}>
                <Settings />
                Settings
              </CommandItem>
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
