import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useRef } from 'react'
import { display, gutter } from '@/components/editorial'
import { SearchCommand } from '@/components/search-command'
import { Button } from '@/components/ui/button'
import { checkHealth, useHealth, type Health } from '@/lib/api'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { cn } from '@/lib/utils'
import { APP_NAME, tools } from '@/tools'

const navLink =
  'underline-offset-[6px] decoration-2 outline-none hover:underline focus-visible:underline data-active:underline'

/** Wordmark, Tools, Settings, search, server status, theme. The tools section adds its own sidebar. */
export function TopBar() {
  const path = usePath()
  const inTools = path === '/tools' || tools.some((t) => t.path === path)

  return (
    <header className="sticky top-0 z-30 border-b-2 border-foreground bg-background">
      <div className={cn(gutter, 'flex h-[62px] items-center gap-4 md:gap-7')}>
        <Link href="/" className={cn(display, 'text-base tracking-[-0.01em] whitespace-nowrap outline-none focus-visible:underline sm:text-lg')}>
          {APP_NAME}
        </Link>
        <nav aria-label="Main" className="flex items-center gap-4 text-sm font-semibold md:gap-5">
          <Link href="/tools" aria-current={path === '/tools' ? 'page' : undefined} data-active={inTools || undefined} className={navLink}>
            Tools
          </Link>
          <Link href="/settings" aria-current={path === '/settings' ? 'page' : undefined} data-active={path === '/settings' || undefined} className={navLink}>
            Settings
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-2 md:gap-4">
          <SearchCommand />
          <ServerStatus />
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
      className="hidden h-9 items-center gap-2 px-1 font-mono text-xs uppercase outline-none hover:underline focus-visible:underline sm:flex"
    >
      <StatusDot health={health} />
      <span role="status">{!health ? '…' : health.ok ? `${health.ms} ms` : 'offline'}</span>
    </button>
  )
}

/** Square status light; `pulse` adds a slow ping while the server is up. */
export function StatusDot({ health, pulse }: { health: Health | null; pulse?: boolean }) {
  const color = !health ? 'bg-muted-foreground/50' : health.ok ? 'bg-[#19c37d]' : 'bg-destructive'
  return (
    <span className="relative flex size-2 shrink-0">
      {pulse && health?.ok && <span className={cn('absolute inset-0 animate-ping [animation-duration:2s]', color)} />}
      <span className={cn('relative size-2', color)} />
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
