import { Suspense, useEffect, useState } from 'react'
import { Band, eyebrow, gutter, pad, Strip } from '@/components/editorial'
import { FileDrop } from '@/components/file-drop'
import { Home } from '@/components/home'
import { PinButton } from '@/components/pin-button'
import { ShareOpen } from '@/components/share-open'
import { SettingsPage } from '@/components/settings-page'
import { dropFormats, ToolsIndex, ToolsSidebar, ToolTabs } from '@/components/tools-page'
import { TopBar } from '@/components/top-bar'
import { Toaster } from '@/components/ui/sonner'
import { useLimits } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { addRecent } from '@/lib/settings'
import { cn } from '@/lib/utils'
import { APP_NAME, preload, toolNumber, tools } from '@/tools'

const page = cn(gutter, 'w-full min-w-0 flex-1 py-6 md:py-8')
const titles: Record<string, string> = { '/tools': 'Tools', '/settings': 'Settings' }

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
    <div className="flex min-h-svh flex-col">
      <TopBar />
      {tool || path === '/tools' ? (
        // The tools section: a strip (a tool) or band (the index) in its colour, then every tool in a sidebar beside the open one.
        <>
          {tool ? (
            <Strip
              data-cat={tool.category}
              style={{ viewTransitionName: 'grow' }} // what a clicked tool on the home page grows into
              kicker={`${toolNumber(tool)} · ${tool.category}`}
              title={tool.name}
              description={tool.description}
              meta={tool.limit && limits && `Up to ${tool.limit(limits)}`}
              action={<PinButton tool={tool} className="size-8 border-2 border-current hover:bg-transparent hover:text-current" />}
            >
              <ToolTabs />
            </Strip>
          ) : (
            <Band kicker={`${pad(tools.length)} tools`} title="All tools" description="Pick a tool, or drop or paste a file anywhere on this page and we'll open it in the one that fits." meta={dropFormats}>
              <ToolTabs />
            </Band>
          )}
          <div className="flex flex-1">
            <ToolsSidebar />
            <main data-cat={tool?.category} className={page}>
              {/* A tool's page is fetched the first time it's opened; a slow fetch shows a loading bar meanwhile. */}
              {tool ? (
                <Suspense fallback={<Loading name={tool.name} />}>
                  <tool.page />
                </Suspense>
              ) : (
                <ToolsIndex />
              )}
            </main>
          </div>
        </>
      ) : path === '/' ? (
        <main className="flex-1">
          <Home />
        </main>
      ) : path.startsWith('/s/') ? (
        <>
          <Band data-cat="Share" kicker="Shared with you" title="Open link" description="Someone sent you this. It's unlocked here, in your browser." />
          <main className={page}>
            <ShareOpen id={path.slice(3)} />
          </main>
        </>
      ) : path === '/settings' ? (
        <>
          <Band kicker="Preferences" title="Settings" description="How the app looks, and the starting settings for each tool. Saved in this browser." />
          <main className={page}>
            <SettingsPage />
          </main>
        </>
      ) : (
        <>
          <Band kicker="404" title="Nothing here" description="That page doesn't exist. It may have moved, or the link has a typo." />
          <main className={page}>
            <Link href="/tools" className="font-semibold underline decoration-2 underline-offset-4">
              See all tools
            </Link>
          </main>
        </>
      )}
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
      <div className="stripes h-2 w-full max-w-sm" />
      <p className={cn(eyebrow, 'text-muted-foreground')}>Loading {name}…</p>
    </div>
  )
}
