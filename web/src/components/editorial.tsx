import { type ComponentProps, type CSSProperties, type ReactNode, type RefObject, useEffect, useRef } from 'react'
import { reducedMotion } from '@/lib/gsap'
import { cn } from '@/lib/utils'

// The pieces every page is made of. The look is a quiet desktop app: sentence case, one accent, and hairlines only where
// two areas meet.

/** A small heading above a list or a block. */
export const eyebrow = 'text-sm font-semibold'

/** Big figures and results. Add a size. */
export const display = 'font-semibold tracking-[-0.015em]'

type HeaderProps = { title: string; description?: string; meta?: ReactNode; action?: ReactNode }

/** The line at the top of a page: its name, what it's for, and what you can do with the page itself on the right. */
export function PageHeader({ title, description, meta, action }: HeaderProps) {
  return (
    <header className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-0.5 border-b px-4 py-2 md:flex-nowrap md:px-6">
      {/* On phones a long name ("Page numbers & watermark") wraps beside the pin instead of running off the screen. */}
      <h1 className="min-w-0 flex-1 text-lg leading-tight font-semibold text-balance md:flex-none">{title}</h1>
      {description && (
        <p className="order-last w-full text-sm text-pretty text-muted-foreground md:order-none md:w-auto md:min-w-0 md:flex-1 md:basis-0 md:truncate" title={description}>
          {description}
        </p>
      )}
      {meta && <span className="hidden shrink-0 text-sm whitespace-nowrap text-muted-foreground lg:block">{meta}</span>}
      {action}
    </header>
  )
}

/** A labelled block. */
export function Panel({ label, aside, className, children, ...props }: Omit<ComponentProps<'section'>, 'title'> & { label: ReactNode; aside?: ReactNode }) {
  return (
    <section className={cn('space-y-4', className)} {...props}>
      <header className="flex min-h-8 items-center justify-between gap-3">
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
      <dd className={cn('text-right tabular-nums', valueClassName)}>{children}</dd>
    </div>
  )
}

/** A section's heading in a tool: its name on the left, a note on the right. */
export function Head({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <header className="flex min-h-6 items-center justify-between gap-3">
      {/* The label stays on one line; a long note wraps (or truncates) instead. */}
      <h2 className={cn(eyebrow, 'shrink-0')}>{label}</h2>
      <span className="flex min-w-0 items-center gap-3 text-right text-sm text-muted-foreground tabular-nums">{children}</span>
    </header>
  )
}

/** A tool with something open: the desk on the left, where the file or text lies, and its options in a white column on the
 * right. It reaches the edges of the page (<main> has that much padding), and on wide screens it's exactly as tall as the
 * screen below the page's header (3.5rem) and, below 1280px, the top bar (another 3.5rem). The options scroll down but never
 * sideways: a pop animation overshooting their edge would otherwise flash a scrollbar. On phones it's one column exactly the
 * screen's width (`grid-cols-1`), so a long line of code scrolls in its own box instead of widening the page. */
export const workbench =
  '-m-4 grid flex-1 scroll-mt-14 grid-cols-1 content-start *:p-4 md:-m-6 md:*:p-6 lg:h-[max(34rem,calc(100svh-7rem))] lg:flex-none lg:grid-cols-[minmax(0,1fr)_19rem] lg:content-stretch xl:h-[max(34rem,calc(100svh-3.5rem))] [&>aside]:border-t [&>aside]:bg-background lg:[&>aside]:overflow-x-hidden lg:[&>aside]:border-t-0 lg:[&>aside]:border-l lg:[&>aside]:p-5'

/** What a drop area or a tool looks like while a file is held over it. */
export const dropping = 'outline-2 -outline-offset-2 outline-ring'

/**
 * An image tool's preview box on phones: exactly as tall as the picture needs at the column's width (plus `pad` the tool
 * keeps around it), up to 60% of the screen, instead of a fixed box a landscape photo floats in. From lg it fills the
 * workbench as before. Its parent needs `@container`: that's the width it reads (as 100cqw).
 */
export const fitPreview = 'h-(--fit) max-h-[min(60svh,30rem)] min-h-40 flex-none lg:h-auto lg:max-h-none lg:min-h-0 lg:flex-1'
export const fitHeight = (ratio: number, pad = '0rem') => ({ '--fit': ratio > 0 ? `calc((100cqw - ${pad}) / ${ratio} + ${pad})` : '20rem' }) as CSSProperties

/** When `active` turns true (the first file or text is in), scrolls the header away so the whole workbench fits the screen. */
export function useFitScreen(root: RefObject<HTMLElement | null>, active: boolean) {
  const was = useRef(false)
  useEffect(() => {
    if (active && !was.current) root.current?.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' })
    was.current = active
  }, [active, root])
}

/**
 * A tool's main number, with what it means beside it: tinted with the accent when `on`, grey while there's nothing yet.
 * Text longer than a number gets smaller to stay on one line; the label wraps beside it, or goes underneath when even one
 * word won't fit.
 */
export function Figure({ on, value, label, className }: { on: boolean; value: ReactNode; label: ReactNode; className?: string }) {
  const length = typeof value === 'string' || typeof value === 'number' ? String(value).length : 0
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg px-4 py-3', on ? 'bg-accent text-accent-foreground' : 'bg-muted text-muted-foreground', className)}>
      <p data-anim="figure" className={cn(display, 'shrink-0 origin-left text-[1.75rem] leading-tight tabular-nums')}>
        {length > 8 ? <span style={{ fontSize: `${Math.max(0.6, 8 / length)}em` }}>{value}</span> : value}
      </p>
      <p className="ml-auto max-w-[10rem] min-w-min grow basis-0 text-right text-sm leading-snug">{label}</p>
    </div>
  )
}

/** A small "New" label for tools that came out lately (see isNew). */
export function NewTag({ className, children = 'New' }: { className?: string; children?: ReactNode }) {
  return <span className={cn('shrink-0 rounded-sm bg-accent px-1.5 py-0.5 text-xs leading-none font-medium whitespace-nowrap text-accent-foreground', className)}>{children}</span>
}
