import { Star } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { gsap, useGSAP } from '@/lib/gsap'
import { togglePin, useSettings } from '@/lib/settings'
import { cn } from '@/lib/utils'
import type { Tool } from '@/tools'

/** Star that pins a tool to the top of the tools sidebar. */
export function PinButton({ tool, className }: { tool: Tool; className?: string }) {
  const pinned = useSettings().pinned.includes(tool.path)
  const ref = useRef<HTMLButtonElement>(null)
  const { contextSafe } = useGSAP({ scope: ref })
  const toggle = contextSafe(() => {
    togglePin(tool.path)
    gsap.fromTo('svg', { scale: 0.5, rotate: -45 }, { scale: 1, rotate: 0, ease: 'back.out(3)' })
  })
  const label = pinned ? `Unpin ${tool.name}` : `Pin ${tool.name}`
  return (
    <Button ref={ref} variant="ghost" size="icon-sm" aria-pressed={pinned} aria-label={label} title={label} onClick={toggle} className={className}>
      <Star className={cn('text-muted-foreground', pinned && 'fill-primary text-primary dark:fill-ring dark:text-ring')} />
    </Button>
  )
}
