import { useRef } from 'react'
import { gsap, useGSAP } from '@/lib/gsap'

type Props = { value: number; format: (n: number) => string; className?: string }

/** Shows `value` right away; when it changes later, counts from the old number to the new one. */
export function CountUp({ value, format, className }: Props) {
  const el = useRef<HTMLSpanElement>(null)
  const shown = useRef<{ n: number } | null>(null)

  // GSAP owns this span's text (React renders it empty), so the two never overwrite each other,
  // and we write to the DOM each frame instead of re-rendering React 60 times a second.
  useGSAP(
    () => {
      if (!shown.current) {
        // First render: just show it (runs before paint, so there's no blank or 0 flash).
        shown.current = { n: value }
        if (el.current) el.current.textContent = format(value)
        return
      }
      const counter = shown.current
      gsap.to(counter, {
        n: value,
        duration: 0.5,
        ease: 'power2.out',
        overwrite: true,
        onUpdate: () => {
          if (el.current) el.current.textContent = format(counter.n)
        },
      })
    },
    { dependencies: [value] },
  )

  return <span ref={el} className={className} />
}
