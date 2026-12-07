import { ArrowRight } from 'lucide-react'
import { useRef } from 'react'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { gsap, SplitText, useGSAP } from '@/lib/gsap'
import { Link } from '@/lib/router'
import { toolsByCategory } from '@/tools'

export function Home() {
  const root = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      // Headline words slide up out of a mask; autoSplit re-splits after the web font loads or the width changes.
      SplitText.create('[data-anim="title"]', {
        type: 'words',
        mask: 'words',
        autoSplit: true,
        onSplit: (self) => gsap.from(self.words, { yPercent: 110, stagger: 0.06, duration: 0.8, ease: 'expo.out' }),
      })
      gsap
        .timeline({ delay: 0.25 })
        .from('[data-anim="sub"]', { y: 12, autoAlpha: 0 })
        .from('[data-anim="section"] h2', { x: -10, autoAlpha: 0, stagger: 0.12 }, '-=0.2')
        .from('[data-anim="card"]', { y: 28, autoAlpha: 0, scale: 0.96, stagger: 0.07, duration: 0.6 }, '<')
    },
    { scope: root },
  )

  return (
    <div ref={root} className="space-y-10">
      <div className="space-y-2">
        <h1 data-anim="title" className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Every tool you need, in one place
        </h1>
        <p data-anim="sub" className="max-w-2xl text-muted-foreground">
          Fast, free tools for images, documents and code. Your files are processed in memory and never stored.
        </p>
      </div>
      {toolsByCategory.map(({ category, tools }) => (
        <section key={category} data-anim="section" className="space-y-3">
          <h2 className="text-sm font-medium text-muted-foreground">{category}</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {tools.map((t) => (
              // GSAP moves the link on entrance; hover effects live on the card inside so they don't fight.
              <Link key={t.path} href={t.path} data-anim="card" className="group rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Card className="h-full transition-all duration-300 group-hover:-translate-y-1 group-hover:border-primary/30 group-hover:shadow-lg group-hover:shadow-primary/5">
                  <CardHeader>
                    <div className="mb-2 flex items-center justify-between">
                      <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6">
                        <t.icon className="size-5" />
                      </div>
                      <ArrowRight className="size-4 -translate-x-2 text-muted-foreground opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-100" />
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
