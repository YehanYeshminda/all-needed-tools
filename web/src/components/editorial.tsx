import { type ComponentProps, type CSSProperties, type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { SqueezeText } from '@/components/squeeze-text'
import { reducedMotion } from '@/lib/gsap'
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
            {meta && <span className="ml-2 font-mono text-xs uppercase">{meta}</span>}
          </p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

/**
 * A tool page's header: one line in its category's colour, so the tool itself starts near the top of the screen.
 * On phones the description drops to a second line. Children go along its bottom edge (the tool tabs on narrow screens).
 */
export function Strip({ kicker, title, description, meta, action, children, className, ...props }: BandProps) {
  return (
    <section className={cn('bg-[var(--cat,var(--foreground))] text-[var(--cat-fg,var(--background))] transition-colors duration-300', className)} {...props}>
      <div className={cn(gutter, 'flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 py-2.5 md:flex-nowrap')}>
        <p className={cn(eyebrow, 'hidden shrink-0 sm:block')}>{kicker}</p>
        {/* On phones a long name ("Page numbers & watermark") wraps beside the pin instead of running off the screen. */}
        <h1 className={cn(display, 'min-w-0 flex-1 text-xl leading-none tracking-[-0.02em] text-balance md:flex-none md:text-2xl')}>{title}</h1>
        <p className="order-last w-full text-sm text-pretty md:order-none md:w-auto md:min-w-0 md:flex-1 md:basis-0 md:truncate" title={description}>
          {description}
        </p>
        {meta && <span className="hidden shrink-0 font-mono text-xs whitespace-nowrap uppercase lg:block">{meta}</span>}
        <div className="ml-auto flex shrink-0 items-center">{action}</div>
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
      {/* The label stays on one line; a long note wraps (or truncates) instead. */}
      <h2 className={cn(eyebrow, 'shrink-0')}>{label}</h2>
      <span className="flex min-w-0 items-center gap-3 text-right font-mono text-xs text-muted-foreground">{children}</span>
    </header>
  )
}

/** A screen-sized tool: on wide screens it fills the screen below the top bar and the tool's strip (4rem + 3.5rem + 2rem
 * padding above and below), the work on the left and a 300px column of settings on the right. That column scrolls down
 * but never sideways: a pop animation overshooting its edge would otherwise flash a scrollbar. On phones it's one column
 * exactly the screen's width (`grid-cols-1`), so a long line of code scrolls in its own box instead of widening the page. */
export const workbench = 'grid scroll-mt-24 grid-cols-1 gap-x-10 gap-y-6 transition-shadow lg:h-[max(34rem,calc(100svh-11.5rem))] lg:grid-cols-[minmax(0,1fr)_300px] lg:[&>aside]:overflow-x-hidden'

/**
 * An image tool's preview box on phones: exactly as tall as the picture needs at the column's width (plus `pad` the tool
 * keeps around it), up to 60% of the screen, instead of a fixed box a landscape photo floats in. From lg it fills the
 * workbench as before. Its parent needs `@container`: that's the width it reads (as 100cqw).
 */
export const fitPreview = 'h-(--fit) max-h-[min(60svh,30rem)] min-h-40 flex-none lg:h-auto lg:max-h-none lg:min-h-0 lg:flex-1'
export const fitHeight = (ratio: number, pad = '0rem') => ({ '--fit': ratio > 0 ? `calc((100cqw - ${pad}) / ${ratio} + ${pad})` : '20rem' }) as CSSProperties

/** When `active` turns true (the first file or text is in), scrolls the band away so the whole workbench fits the screen. */
export function useFitScreen(root: RefObject<HTMLElement | null>, active: boolean) {
  const was = useRef(false)
  useEffect(() => {
    if (active && !was.current) root.current?.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' })
    was.current = active
  }, [active, root])
}

/**
 * A workbench's main number as a poster block: in the category colour when `on`, a dashed outline while there's nothing yet.
 * The number grows with the screen but never past what the block's width holds (a 4-character "−56%" beside a short label);
 * text values longer than that get smaller. The label wraps beside it, or goes underneath when even one word won't fit.
 */
export function Figure({ on, value, label, className }: { on: boolean; value: ReactNode; label: ReactNode; className?: string }) {
  const length = typeof value === 'string' || typeof value === 'number' ? String(value).length : 0
  return (
    <div className={cn('@container flex flex-wrap items-end justify-between gap-x-3 gap-y-1 px-4 py-3', on ? 'bg-(--cat) text-(--cat-fg)' : 'border-2 border-dashed border-foreground/30 text-muted-foreground', className)}>
      <p data-anim="figure" className={cn(display, 'shrink-0 origin-bottom-left text-[min(clamp(2.75rem,8svh,4.5rem),23cqi)] leading-[0.85] tracking-[-0.03em] tabular-nums')}>
        {length > 4.5 ? <span style={{ fontSize: `${4.5 / length}em` }}>{value}</span> : value}
      </p>
      <p className="ml-auto max-w-[9rem] min-w-min grow basis-0 pb-0.5 text-right font-mono text-[0.7rem] leading-tight uppercase">{label}</p>
    </div>
  )
}

/** A small "New" label for tools that came out lately (see isNew). Pass colours to sit it on a category block. */
export function NewTag({ className, children = 'New' }: { className?: string; children?: ReactNode }) {
  return <span className={cn('shrink-0 bg-foreground px-1.5 py-1 font-mono text-[0.625rem] leading-none font-medium tracking-wider whitespace-nowrap text-background uppercase', className)}>{children}</span>
}
