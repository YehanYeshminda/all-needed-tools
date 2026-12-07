import { useEffect } from 'react'
import { PageHeader } from '@/components/editorial'
import { FileDrop } from '@/components/file-drop'
import { Home } from '@/components/home'
import { PinButton } from '@/components/pin-button'
import { SettingsPage } from '@/components/settings-page'
import { TopBar } from '@/components/top-bar'
import { Toaster } from '@/components/ui/sonner'
import { useLimits } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { addRecent } from '@/lib/settings'
import { APP_NAME, toolMeta, toolNumber, tools } from '@/tools'

export default function App() {
  const path = usePath()
  const tool = tools.find((t) => t.path === path)
  const limits = useLimits()

  useEffect(() => {
    document.title = tool ? `${tool.name} · ${APP_NAME}` : path === '/settings' ? `Settings · ${APP_NAME}` : APP_NAME
    if (tool) addRecent(tool.path)
  }, [tool, path])

  return (
    <div className="flex min-h-svh flex-col">
      <TopBar />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 md:px-8 md:py-8">
        {tool ? (
          <>
            <PageHeader
              data-cat={tool.category}
              kicker={
                <>
                  <span className="size-2 rounded-[2px] bg-(--cat)" />
                  {toolNumber(tool)} · {tool.category}
                </>
              }
              title={tool.name}
              description={tool.description}
              meta={toolMeta(tool, limits)}
              action={<PinButton tool={tool} />}
            />
            <tool.page />
          </>
        ) : path === '/' ? (
          <Home />
        ) : path === '/settings' ? (
          <>
            <PageHeader kicker="Preferences" title="Settings" description="How the app looks, and the starting settings for each tool. Saved in this browser." />
            <SettingsPage />
          </>
        ) : (
          <>
            <PageHeader kicker="404" title="Nothing here" description="That page doesn't exist. It may have moved, or the link has a typo." />
            <Link href="/" className="underline decoration-primary/50 decoration-2 underline-offset-4 hover:decoration-primary">
              See all tools
            </Link>
          </>
        )}
      </main>
      <FileDrop />
      <Toaster position="bottom-right" />
    </div>
  )
}
