import { useRef } from 'react'
import { gsap, useGSAP } from '@/lib/gsap'

type Props = { value: number; format: (n: number) => string; className?: string }

/** Shows `value`, counting from the previously shown number whenever it changes. */
export function CountUp({ value, format, className }: Props) {
  const el = useRef<HTMLSpanElement>(null)
  const shown = useRef({ n: 0 })

  // GSAP owns this span's text (React renders it empty), so the two never overwrite each other,
  // and we write to the DOM each frame instead of re-rendering React 60 times a second.
  useGSAP(
    () => {
      const write = () => {
        if (el.current) el.current.textContent = format(shown.current.n)
      }
      write() // runs before paint, so the span is never blank
      gsap.to(shown.current, { n: value, duration: 0.9, ease: 'power2.out', overwrite: true, onUpdate: write })
    },
    { dependencies: [value] },
  )

  return <span ref={el} className={className} />
}
