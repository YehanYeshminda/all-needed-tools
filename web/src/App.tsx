import { Suspense, useEffect, useState } from 'react'
import { PageHeader } from '@/components/editorial'
import { FileDrop } from '@/components/file-drop'
import { Home } from '@/components/home'
import { PinButton } from '@/components/pin-button'
import { ShareOpen } from '@/components/share-open'
import { SettingsPage } from '@/components/settings-page'
import { ToolsIndex } from '@/components/tools-page'
import { Frame, Offline } from '@/components/top-bar'
import { Toaster } from '@/components/ui/sonner'
import { useLimits } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { addRecent } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, preload, tools } from '@/tools'

const page = 'flex w-full min-w-0 flex-1 flex-col p-4 md:p-6'
const titles: Record<string, string> = { '/tools': 'All tools', '/settings': 'Settings' }

// Start fetching a tool's page as soon as a link to it is pointed at or focused, so it's usually there by the click.
const intent = (e: Event) => {
  const a = (e.target as Element).closest?.('a')
  if (a?.origin === location.origin) preload(a.pathname)
}
addEventListener('pointerover', intent)
addEventListener('focusin', intent)

export default function App() {
  const path = usePath()
  const tool = tools.find((t) => t.path === path)
  const limits = useLimits()

  useEffect(() => {
    const title = tool?.name ?? titles[path]
    document.title = title ? `${title} · ${APP_NAME}` : APP_NAME
    if (tool) addRecent(tool.path)
  }, [tool, path])

  return (
    <div className="flex min-h-svh flex-col xl:flex-row">
      <Frame />
      <div className="flex min-w-0 flex-1 flex-col">
        <Offline />
        {tool ? (
          <>
            <PageHeader title={tool.name} description={tool.description} meta={tool.limit && limits && `Up to ${tool.limit(limits)}`} action={<PinButton tool={tool} />} />
            <main className={cn(page, 'bg-board')}>
              {/* A tool's page is fetched the first time it's opened; a slow fetch shows a loading bar meanwhile. */}
              <Suspense fallback={<Loading name={tool.name} />}>
                <tool.page />
              </Suspense>
            </main>
          </>
        ) : path === '/' ? (
          <Home />
        ) : path === '/tools' ? (
          <>
            <PageHeader title="All tools" description="Every tool, by the kind of thing it works on. Star the ones you use to keep them at the top of the list." />
            <main className={page}>
              <ToolsIndex />
            </main>
          </>
        ) : path.startsWith('/s/') ? (
          <>
            <PageHeader title="Shared with you" description="Someone sent you this. It’s unlocked here, in your browser." />
            <main className={page}>
              <ShareOpen id={path.slice(3)} />
            </main>
          </>
        ) : path === '/settings' ? (
          <>
            <PageHeader title="Settings" description="How the app looks, and what each tool starts with. Saved in this browser." />
            <main className={page}>
              <SettingsPage />
            </main>
          </>
        ) : (
          <>
            <PageHeader title="Page not found" description="It may have moved, or the link has a typo." />
            <main className={page}>
              <p>
                <Link href="/" className="font-semibold underline underline-offset-4">
                  Go to the home page
                </Link>
              </p>
            </main>
          </>
        )}
      </div>
      <FileDrop />
      <Toaster position="bottom-right" />
    </div>
  )
}

/** Stands in for a tool's page while it downloads. Only after 150ms, so a quick switch never flashes it. */
function Loading({ name }: { name: string }) {
  const [shown, setShown] = useState(false)
  useEffect(() => {
    const t = setTimeout(() => setShown(true), 150)
    return () => clearTimeout(t)
  }, [])
  return (
    <div role="status" className={cn('space-y-3 pt-2', !shown && 'invisible')}>
      <div className="working h-1 w-full max-w-sm" />
      <p className="text-sm text-muted-foreground">Loading {name}…</p>
    </div>
  )
}
