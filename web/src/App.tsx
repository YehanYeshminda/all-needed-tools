import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useEffect, useRef } from 'react'
import { AppSidebar } from '@/components/app-sidebar'
import { FileDrop } from '@/components/file-drop'
import { Home } from '@/components/home'
import { PinButton } from '@/components/pin-button'
import { SearchCommand } from '@/components/search-command'
import { SettingsPage } from '@/components/settings-page'
import { Button } from '@/components/ui/button'
import { Separator } from '@/components/ui/separator'
import { SidebarInset, SidebarProvider, SidebarTrigger } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { gsap, useGSAP } from '@/lib/gsap'
import { Link, usePath } from '@/lib/router'
import { addRecent } from '@/lib/settings'
import { APP_NAME, tools } from '@/tools'

export default function App() {
  const path = usePath()
  const tool = tools.find((t) => t.path === path)

  useEffect(() => {
    document.title = tool ? `${tool.name} · ${APP_NAME}` : path === '/settings' ? `Settings · ${APP_NAME}` : APP_NAME
    if (tool) addRecent(tool.path)
  }, [tool, path])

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
              <div className="mb-6 flex items-start gap-3" data-cat={tool.category}>
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-(--cat)/12 text-(--cat)">
                  <tool.icon className="size-5" />
                </div>
                <div className="flex-1 space-y-1">
                  <h1 className="text-2xl font-semibold tracking-tight">{tool.name}</h1>
                  <p className="text-muted-foreground">{tool.description}</p>
                </div>
                <PinButton tool={tool} />
              </div>
              <tool.page />
            </>
          ) : path === '/' ? (
            <Home />
          ) : path === '/settings' ? (
            <>
              <div className="mb-6 space-y-1">
                <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
                <p className="text-muted-foreground">Defaults for each tool, and how the app looks.</p>
              </div>
              <SettingsPage />
            </>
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
      <FileDrop />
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
