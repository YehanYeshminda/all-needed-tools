import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

// The app's page language: big tight titles, mono labels, hairline rules instead of cards.

/** Small uppercase mono label, used above sections and figures. */
export const eyebrow = 'font-mono text-xs tracking-[0.2em] text-muted-foreground uppercase'

type PageHeaderProps = Omit<ComponentProps<'header'>, 'title'> & {
  kicker: ReactNode
  title: string
  description: string
  meta?: ReactNode
  action?: ReactNode
}

export function PageHeader({ kicker, title, description, meta, action, className, ...props }: PageHeaderProps) {
  return (
    <header className={cn('mb-10 flex items-start justify-between gap-4 border-b border-foreground pb-6', className)} {...props}>
      <div className="min-w-0 space-y-3">
        <p className={cn(eyebrow, 'flex items-center gap-2')}>{kicker}</p>
        <h1 className="text-[clamp(2.1rem,5vw,3.25rem)] leading-[0.95] font-semibold tracking-[-0.04em]">{title}</h1>
        <p className="max-w-2xl text-pretty text-muted-foreground">{description}</p>
        {meta && <p className="font-mono text-xs text-muted-foreground">{meta}</p>}
      </div>
      {action}
    </header>
  )
}

/** A labelled block with a hairline under its label. */
export function Panel({ label, aside, className, children, ...props }: Omit<ComponentProps<'section'>, 'title'> & { label: ReactNode; aside?: ReactNode }) {
  return (
    <section className={cn('space-y-5', className)} {...props}>
      <header className="flex min-h-9 items-center justify-between gap-3 border-b pb-2">
        <h2 className={eyebrow}>{label}</h2>
        {aside}
      </header>
      {children}
    </section>
  )
}

/** Figures side by side, split by hairlines, like a spec sheet. */
export function Stats({ items }: { items: { label: string; value: ReactNode; className?: string }[] }) {
  return (
    <dl className="grid auto-cols-fr grid-flow-col divide-x border-y">
      {items.map(({ label, value, className }) => (
        <div key={label} className="min-w-0 space-y-1.5 px-3 py-3 first:pl-0 last:pr-0 sm:px-4">
          <dt className={cn(eyebrow, 'text-[0.65rem]')}>{label}</dt>
          <dd className={cn('truncate font-mono text-base tabular-nums sm:text-lg', className)}>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** "01", "02"… */
export const pad = (n: number) => String(n).padStart(2, '0')
