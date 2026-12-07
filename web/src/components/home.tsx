import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/lib/router'
import { toolsByCategory } from '@/tools'

export function Home() {
  return (
    <div className="space-y-10">
      <div className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight">Every tool you need, in one place</h1>
        <p className="max-w-2xl text-muted-foreground">
          Fast, free tools for images, documents and code. Your files are processed in memory and never stored.
        </p>
      </div>
      {toolsByCategory.map(({ category, tools }) => (
        <section key={category} className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">{category}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t) => (
              <Link key={t.path} href={t.path} className="group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="h-full transition-colors group-hover:bg-muted/50">
                  <CardHeader>
                    <div className="mb-2 flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                      <t.icon className="size-5" />
                    </div>
                    <CardTitle>{t.name}</CardTitle>
                    <CardDescription>{t.description}</CardDescription>
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}
