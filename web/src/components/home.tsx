import { ArrowRight, FileUp } from 'lucide-react'
import { suggestTools } from '@/components/file-drop'
import { PinButton } from '@/components/pin-button'
import { Button } from '@/components/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { spotlight } from '@/lib/utils'
import { tools, toolsByCategory, type Tool } from '@/tools'

const byPath = (paths: string[]) => paths.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)

export function Home() {
  const { pinned, recent } = useSettings()
  const pinnedTools = byPath(pinned)
  const recentTools = byPath(recent)

  return (
    <div className="space-y-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Every tool you need, in one place</h1>
        <p className="max-w-2xl text-muted-foreground">
          Fast, free tools for images, documents and code. Your files are processed in memory and never stored.
        </p>
      </div>

      <div className="drop-border relative flex flex-col items-start gap-4 rounded-xl border-2 border-dashed p-5 sm:flex-row sm:items-center">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <FileUp className="size-5" />
        </div>
        <div className="flex-1 space-y-0.5">
          <p className="font-medium">Drop any file anywhere</p>
          <p className="text-sm text-muted-foreground">We'll suggest the right tool for it.</p>
        </div>
        <Button variant="outline" asChild>
          <label className="cursor-pointer">
            Choose files
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => {
                suggestTools([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </label>
        </Button>
      </div>

      {recentTools.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">Recently used</h2>
          <div className="flex flex-wrap gap-2">
            {recentTools.map((t) => (
              <Link
                key={t.path}
                href={t.path}
                data-cat={t.category}
                className="flex items-center gap-2 rounded-full border bg-card py-1.5 pr-3.5 pl-2.5 text-sm transition-colors hover:border-(--cat)/50 hover:bg-(--cat)/8 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                <t.icon className="size-4 text-(--cat)" />
                {t.name}
              </Link>
            ))}
          </div>
        </section>
      )}

      {pinnedTools.length > 0 && <ToolGrid title="Pinned" tools={pinnedTools} />}
      {toolsByCategory.map(({ category, tools }) => (
        <ToolGrid key={category} title={category} tools={tools} />
      ))}
    </div>
  )
}

function ToolGrid({ title, tools }: { title: string; tools: Tool[] }) {
  return (
    <section className="space-y-3">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tools.map((t) => (
          <Card
            key={t.path}
            data-cat={t.category}
            onPointerMove={spotlight}
            className="spotlight group h-full hover:-translate-y-1 hover:shadow-lg hover:shadow-(--cat)/10 has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-ring"
          >
            <CardHeader>
              <div className="mb-2 flex items-center justify-between">
                <div className="flex size-10 items-center justify-center rounded-lg bg-(--cat)/12 text-(--cat) transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6">
                  <t.icon className="size-5" />
                </div>
                <div className="flex items-center gap-1">
                  {/* Above the card-wide link so it can be clicked on its own. */}
                  <PinButton tool={t} className="relative z-10" />
                  <ArrowRight className="size-4 -translate-x-2 text-(--cat) opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-100" />
                </div>
              </div>
              <CardTitle>
                {/* The link covers the whole card. */}
                <Link href={t.path} className="outline-none after:absolute after:inset-0">
                  {t.name}
                </Link>
              </CardTitle>
              <CardDescription>{t.description}</CardDescription>
            </CardHeader>
          </Card>
        ))}
      </div>
    </section>
  )
}
