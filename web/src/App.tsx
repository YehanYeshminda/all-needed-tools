import { useEffect } from 'react'
import { PageHeader } from '@/components/editorial'
import { FileDrop } from '@/components/file-drop'
import { Home } from '@/components/home'
import { PinButton } from '@/components/pin-button'
import { SettingsPage } from '@/components/settings-page'
import { ToolsIndex, ToolsNav } from '@/components/tools-page'
import { TopBar } from '@/components/top-bar'
import { Toaster } from '@/components/ui/sonner'
import { useLimits } from '@/lib/api'
import { Link, usePath } from '@/lib/router'
import { addRecent } from '@/lib/settings'
import { APP_NAME, toolMeta, toolNumber, tools } from '@/tools'

const page = 'w-full min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8 xl:px-12'
const titles: Record<string, string> = { '/tools': 'Tools', '/settings': 'Settings' }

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
        // The tools section: every tool in a sidebar, the open one (or the index) beside it.
        <div className="flex flex-1 flex-col xl:flex-row">
          <ToolsNav />
          <main className={page}>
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
            ) : (
              <ToolsIndex />
            )}
          </main>
        </div>
      ) : (
        <main className={page}>
          {path === '/' ? (
            <Home />
          ) : path === '/settings' ? (
            <>
              <PageHeader kicker="Preferences" title="Settings" description="How the app looks, and the starting settings for each tool. Saved in this browser." />
              <SettingsPage />
            </>
          ) : (
            <>
              <PageHeader kicker="404" title="Nothing here" description="That page doesn't exist. It may have moved, or the link has a typo." />
              <Link href="/tools" className="underline decoration-primary/50 decoration-2 underline-offset-4 hover:decoration-primary">
                See all tools
              </Link>
            </>
          )}
        </main>
      )}
      <FileDrop />
      <Toaster position="bottom-right" />
    </div>
  )
}
