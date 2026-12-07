import type { ComponentProps, ReactNode } from 'react'
import { SqueezeText } from '@/components/squeeze-text'
import { cn } from '@/lib/utils'

// The app's page language (the "poster" look): heavy wide uppercase titles, mono labels, ink rules, flat colour blocks.

/** Small uppercase mono label, used above sections and figures. */
export const eyebrow = 'font-mono text-xs tracking-[0.08em] uppercase'

/** Heavy, wide, uppercase: the poster display face. Add a size. */
export const display = 'font-black font-stretch-125% uppercase'

/** Side padding shared by full-width sections, matching the top bar. */
export const gutter = 'px-4 md:px-8 xl:px-12'

type BandProps = Omit<ComponentProps<'section'>, 'title'> & {
  kicker: ReactNode
  title: string
  description: string
  meta?: ReactNode
  action?: ReactNode
}

/**
 * A page's full-width header block, in its category's colour (data-cat) or ink.
 * Children go along its bottom edge (the tool tabs on narrow screens). Its colour glides to the
 * next tool's when you switch, and the title squeezes under the mouse.
 */
export function Band({ kicker, title, description, meta, action, children, className, ...props }: BandProps) {
  return (
    <section className={cn('group/band bg-[var(--cat,var(--foreground))] text-[var(--cat-fg,var(--background))] transition-colors duration-300', className)} {...props}>
      <div className={cn(gutter, 'flex items-start justify-between gap-5 pt-7 pb-6')}>
        <div className="min-w-0 space-y-3">
          <p className={cn(eyebrow, 'flex items-center gap-2')}>{kicker}</p>
          <SqueezeText key={title} lines={[title]} label={title} className={cn(display, 'text-[clamp(2rem,5vw,4.5rem)] leading-[0.9] tracking-[-0.03em] text-balance')} />
          <p className="max-w-3xl text-pretty md:text-[1.05rem]">
            {description}
            {meta && <span className="ml-2 font-mono text-xs whitespace-nowrap uppercase">{meta}</span>}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/** A labelled block with a hairline under its label. */
export function Panel({ label, aside, className, children, ...props }: Omit<ComponentProps<'section'>, 'title'> & { label: ReactNode; aside?: ReactNode }) {
  return (
    <section className={cn('space-y-5', className)} {...props}>
      <header className="flex min-h-9 items-center justify-between gap-3 border-b-2 border-foreground pb-2">
        <h2 className={eyebrow}>{label}</h2>
        {aside}
      </header>
      {children}
    </section>
  )
}

/** One label/value row of a spec sheet; put several in a <dl className="divide-y">. */
export function Spec({ label, children, className, valueClassName }: { label: ReactNode; children: ReactNode; className?: string; valueClassName?: string }) {
  return (
    <div className={cn('flex items-baseline justify-between gap-4 px-4 py-2.5', className)}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('text-right font-mono text-xs tabular-nums', valueClassName)}>{children}</dd>
    </div>
  )
}

/** "01", "02"… */
export const pad = (n: number) => String(n).padStart(2, '0')

/** A slim section heading for screen-sized tools: mono label on the left, a note on the right. */
export function Head({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-7 items-center justify-between gap-3 border-b-2 border-foreground pb-1.5">
      <h2 className={eyebrow}>{label}</h2>
      <span className="flex min-w-0 items-center gap-3 font-mono text-xs text-muted-foreground">{children}</span>
    </header>
  )
}
