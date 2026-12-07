import { Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { navigate } from '@/lib/router'
import { toolsByCategory } from '@/tools'

const MOD = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘' : 'Ctrl'

export function SearchCommand() {
  const [open, setOpen] = useState(false)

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
      <Button variant="outline" className="w-full max-w-sm min-w-0 shrink justify-between font-normal text-muted-foreground" onClick={() => setOpen(true)}>
        <span className="flex items-center gap-2">
          <Search />
          Search tools…
        </span>
        <KbdGroup className="hidden sm:inline-flex">
          <Kbd>{MOD}</Kbd>
          <Kbd>K</Kbd>
        </KbdGroup>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen} title="Search tools" description="Find a tool by name or what it does">
        <Command>
          <CommandInput placeholder="What do you want to do?" />
          <CommandList>
            <CommandEmpty>No tools match that yet.</CommandEmpty>
            {toolsByCategory.map(({ category, tools }) => (
              <CommandGroup key={category} heading={category}>
                {tools.map((t) => (
                  <CommandItem
                    key={t.path}
                    value={`${t.name} ${t.keywords}`}
                    onSelect={() => {
                      setOpen(false)
                      navigate(t.path)
                    }}
                  >
                    <t.icon />
                    <div className="flex flex-col">
                      <span>{t.name}</span>
                      <span className="text-xs text-muted-foreground">{t.description}</span>
                    </div>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  )
}
