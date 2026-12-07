import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useRef } from 'react'
import { AppSidebar } from '@/components/app-sidebar'
import { Home } from '@/components/home'
import { SearchCommand } from '@/components/search-command'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { APP_NAME, tools } from '@/tools'

export default function App() {
  const path = usePath()
  const tool = tools.find((t) => t.path === path)

  useEffect(() => {
    document.title = tool ? `${tool.name} · ${APP_NAME}` : APP_NAME
  }, [tool])

  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/80 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <SearchCommand />
          <ThemeToggle />
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 md:p-8">
          {tool ? (
            <>
              <div className="mb-6 space-y-1">
                <h1 className="text-2xl font-semibold tracking-tight">{tool.name}</h1>
                <p className="text-muted-foreground">{tool.description}</p>
              </div>
              <tool.page />
            </>
          ) : path === '/' ? (
            <Home />
          ) : (
            <p className="text-muted-foreground">
              That page doesn't exist.{' '}
              <Link href="/" className="text-foreground underline underline-offset-4">
                See all tools
              </Link>
            </p>
          )}
        </main>
      </SidebarInset>
      <Toaster position="bottom-right" />
    </SidebarProvider>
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
    <Button
      ref={button}
      variant="ghost"
      size="icon"
      className="ml-auto"
      aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
      onClick={() => setTheme(dark ? 'light' : 'dark')}
    >
      {dark ? <Sun /> : <Moon />}
    </Button>
  )
}
