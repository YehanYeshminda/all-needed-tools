import { Moon, Settings, Sun, Wrench } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useRef } from 'react'
import { SearchCommand } from '@/components/search-command'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, type Health } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { cn } from '@/lib/utils'
import { APP_NAME, tools } from '@/tools'

/** Wordmark, Tools, search, server status, settings, theme. The tools section adds its own sidebar. */
export function TopBar() {
  const path = usePath()
  const inTools = path === '/tools' || tools.some((t) => t.path === path)

  return (
    <header className="sticky top-0 z-30 border-b bg-background/80 backdrop-blur-md">
      <div className="flex h-14 w-full items-center gap-1 px-4 md:px-8 xl:px-12">
        <Link
          href="/"
          className="mr-2 flex items-center gap-2.5 rounded-md font-semibold tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <Wrench className="size-3.5" />
          </span>
          <span className="hidden sm:inline">{APP_NAME}</span>
        </Link>
        <nav aria-label="Main" className="flex h-full items-center">
          <Link
            href="/tools"
            aria-current={path === '/tools' ? 'page' : undefined}
            data-active={inTools || undefined}
            className="relative flex h-full items-center px-3 text-sm text-muted-foreground transition-colors outline-none after:absolute after:inset-x-3 after:-bottom-px after:h-0.5 after:bg-primary after:opacity-0 after:transition-opacity hover:text-foreground focus-visible:text-foreground data-active:text-foreground data-active:after:opacity-100"
          >
            Tools
          </Link>
        </nav>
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
