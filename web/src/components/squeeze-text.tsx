import { Fragment, useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { gsap, reducedMotion, useGSAP } from '@/lib/gsap'

type Letter = { el: HTMLElement; to: (width: number) => void }

/**
 * A heading whose letters squeeze narrower near the mouse (Archivo's width axis, from 125% down
 * to 65%) and spring back. Pass several lines to break it; `children` go after the last letter.
 * Screen readers get `label`. Give it a new `key` when the text changes.
 */
export function SqueezeText({ lines, label, className, children }: { lines: string[]; label: string; className?: string; children?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  const letters = useRef<Letter[]>([])
  const centres = useRef<[number, number][]>([])
  const reach = useRef(0)

  useGSAP(
    () => {
      letters.current = gsap.utils.toArray<HTMLElement>('[data-ch]').map((el) => ({ el, to: gsap.quickTo(el, '--w', { duration: 0.45 }) }))
    },
    { scope: ref },
  )

  // Measured when the pointer arrives (in page coordinates), so the squeeze itself doesn't move the targets.
  // The reach scales with the type, about two letters' height.
  const enter = () => {
    reach.current = parseFloat(getComputedStyle(ref.current!).fontSize) * 2
    centres.current = letters.current.map(({ el }) => {
      const r = el.getBoundingClientRect()
      return [r.left + r.width / 2 + scrollX, r.top + r.height / 2 + scrollY]
    })
  }
  const move = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse' || reducedMotion()) return
    letters.current.forEach(({ to }, i) => {
      const [x, y] = centres.current[i] ?? [0, 0]
      to(125 - 60 * Math.max(0, 1 - Math.hypot(e.pageX - x, e.pageY - y) / reach.current))
    })
  }
  const leave = () => letters.current.forEach(({ to }) => to(125))

  return (
    <h1 ref={ref} onPointerEnter={enter} onPointerMove={move} onPointerLeave={leave} className={className}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">
        {lines.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {[...line].map((ch, j) =>
              ch === ' ' ? (
                ' '
              ) : (
                <span key={j} data-ch style={{ '--w': 125, fontStretch: 'calc(var(--w) * 1%)' } as CSSProperties}>
                  {ch}
                </span>
              ),
            )}
          </Fragment>
        ))}
        {children}
      </span>
    </h1>
  )
}
