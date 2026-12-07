import { ChevronDown, Moon, Settings, Sun, Wrench } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useRef, useState } from 'react'
import { eyebrow } from '@/components/editorial'
import { MOD, SearchCommand } from '@/components/search-command'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { checkHealth, useHealth, type Health } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, toolNumber, tools, toolsByCategory } from '@/tools'

/** The app's only navigation: wordmark, tools menu, pinned tools, search, server status, settings, theme. */
export function TopBar() {
  const path = usePath()
  const pinned = useSettings()
    .pinned.map((p) => tools.find((t) => t.path === p))
    .filter((t) => t !== undefined)

  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-1 px-4 md:px-8">
        <Link
          href="/"
          className="mr-2 flex items-center gap-2.5 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wrench className="size-3.5" />
          </span>
          <span className="hidden sm:inline">{APP_NAME}</span>
        </Link>
        <ToolsMenu />
        {pinned.length > 0 && (
          <nav aria-label="Pinned tools" className="hidden h-full items-center lg:flex">
            {pinned.map((t) => (
              <Link
                key={t.path}
                href={t.path}
                data-cat={t.category}
                aria-current={path === t.path ? 'page' : undefined}
                className="relative flex h-full items-center gap-2 px-3 text-sm text-muted-foreground transition-colors outline-none after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-(--cat) after:opacity-0 after:transition-opacity hover:text-foreground focus-visible:text-foreground aria-[current=page]:text-foreground aria-[current=page]:after:opacity-100"
              >
                <span className="font-mono text-xs">{toolNumber(t)}</span>
                {t.name}
              </Link>
            ))}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-1">
          <SearchCommand />
          <ServerStatus />
          <Button variant="ghost" size="icon" asChild>
            <Link href="/settings" aria-label="Settings" aria-current={path === '/settings' ? 'page' : undefined} className="aria-[current=page]:bg-muted">
              <Settings />
            </Link>
          </Button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  )
}

/** "Tools" opens a small numbered index of every tool, by category. */
function ToolsMenu() {
  const path = usePath()
  const [open, setOpen] = useState(false)
  const close = () => setOpen(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" className="group gap-1 px-2.5 data-[state=open]:bg-muted">
          Tools
          <ChevronDown className="size-3.5 text-muted-foreground transition-transform duration-200 group-data-[state=open]:rotate-180" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={10} className="w-[min(36rem,calc(100vw-2rem))] gap-0 p-0">
        <div className="grid gap-6 p-5 sm:grid-cols-3">
          {toolsByCategory.map(({ category, tools }) => (
            <div key={category} data-cat={category} className="space-y-2.5">
              <p className={cn(eyebrow, 'flex items-center gap-2 text-[0.65rem]')}>
                <span className="size-2 rounded-[2px] bg-(--cat)" />
                {category}
              </p>
              <ul>
                {tools.map((t) => (
                  <li key={t.path}>
                    <Link
                      href={t.path}
                      onClick={close}
                      aria-current={path === t.path ? 'page' : undefined}
                      className="group -mx-2 flex items-baseline gap-2.5 rounded-md px-2 py-1.5 text-sm outline-none hover:bg-muted focus-visible:bg-muted aria-[current=page]:font-medium"
                    >
                      <span className="font-mono text-xs text-muted-foreground transition-colors group-hover:text-(--cat)">{toolNumber(t)}</span>
                      {t.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between border-t px-5 py-3 text-sm">
          <Link href="/" onClick={close} className="underline decoration-primary/40 decoration-2 underline-offset-4 hover:decoration-primary">
            All tools
          </Link>
          <span className="font-mono text-xs text-muted-foreground">{MOD} K to search</span>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Latency readout; click to check again. */
function ServerStatus() {
  const health = useHealth()
  const label = !health ? 'Checking server' : health.ok ? `Server online, ${health.ms} ms` : 'Server offline'
  return (
    <button
      onClick={checkHealth}
      aria-label={`${label}. Check again`}
      title={health?.ok ? `Server online · v${health.version}. Click to check again.` : `${label}. Click to check again.`}
      className="hidden h-9 items-center gap-1 rounded-md px-2 font-mono text-xs text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:flex"
    >
      <StatusDot health={health} />
      <span role="status">{!health ? '…' : health.ok ? `${health.ms} ms` : 'offline'}</span>
    </button>
  )
}

export function StatusDot({ health }: { health: Health | null }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      <span
        className={cn(
          'size-2 rounded-full',
          !health ? 'bg-muted-foreground/50' : health.ok ? 'bg-emerald-500 shadow-[0_0_6px_rgb(16_185_129/0.7)]' : 'bg-red-500',
        )}
      />
    </span>
  )
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme()
  const dark = resolvedTheme === 'dark'
  const button = useRef<HTMLButtonElement>(null)

  // The new icon spins in whenever the theme flips.
  useGSAP(
    () => {
      gsap.fromTo('svg', { rotate: -90, scale: 0.6 }, { rotate: 0, scale: 1, duration: 0.3, ease: 'back.out(2)' })
    },
    { dependencies: [dark], scope: button },
  )

  return (
    <Button ref={button} variant="ghost" size="icon" aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => setTheme(dark ? 'light' : 'dark')}>
      {dark ? <Sun /> : <Moon />}
    </Button>
  )
}
