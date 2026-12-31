import { Menu, Moon, RefreshCw, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { SearchCommand } from '@/components/search-command'
import { ToolNav } from '@/components/tools-page'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { checkHealth, useHealth } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { APP_NAME } from '@/tools'

// From 1280px the tools are always beside the page; below that they'd leave too little room, so they open from a button.
const wide = matchMedia('(min-width: 80rem)')
const subscribe = (cb: () => void) => {
  wide.addEventListener('change', cb)
  return () => wide.removeEventListener('change', cb)
}

/** The sidebar, or the top bar on smaller screens: the name, search, every tool, and light or dark. */
export function Frame() {
  return useSyncExternalStore(subscribe, () => wide.matches) ? <Sidebar /> : <TopBar />
}

const Name = () => (
  <Link href="/" className="rounded-sm text-lg font-bold tracking-[-0.01em] whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring">
    {APP_NAME}
  </Link>
)

function Sidebar() {
  return (
    <aside className="sticky top-0 z-30 flex h-svh w-64 shrink-0 flex-col gap-3 border-r bg-sidebar pt-2.5">
      <div className="flex h-9 items-center justify-between pr-2 pl-5">
        <Name />
        <ThemeToggle />
      </div>
      <div className="px-3">
        <SearchCommand />
      </div>
      <ToolNav />
    </aside>
  )
}

function TopBar() {
  const [open, setOpen] = useState(false)
  const path = usePath()
  useEffect(() => setOpen(false), [path]) // a tool was picked
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-sidebar px-2 md:px-4">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="All tools">
            <Menu className="size-5" />
          </Button>
        </DialogTrigger>
        <DialogContent className="top-0 left-0 flex h-svh w-72 max-w-[85vw] translate-x-0 translate-y-0 flex-col gap-3 rounded-none bg-sidebar p-0 pt-2.5 sm:max-w-72 data-closed:zoom-out-100 data-open:zoom-in-100">
          <DialogTitle className="flex h-9 items-center px-5 text-lg font-bold">{APP_NAME}</DialogTitle>
          <DialogDescription className="sr-only">Every tool, by category</DialogDescription>
          <ToolNav />
        </DialogContent>
      </Dialog>
      <Name />
      <div className="ml-auto min-w-0 flex-1 pl-2 sm:max-w-sm">
        <SearchCommand />
      </div>
      <ThemeToggle />
    </header>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  return (
    <Button variant="ghost" size="icon" className="text-muted-foreground" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  )
}

/** Shown on every page while the server can't be reached; nothing at all while it can. */
export function Offline() {
  const health = useHealth()
  if (!health || health.ok) return null
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-destructive/10 px-4 py-2 text-sm md:px-6">
      <span className="flex-1">The server can’t be reached, so tools won’t give results until it’s back.</span>
      <Button variant="outline" size="sm" onClick={checkHealth}>
        <RefreshCw />
        Check again
      </Button>
    </div>
  )
}
