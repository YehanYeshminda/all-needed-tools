import { useRef } from 'react'
import { categories } from '@/tools'
import { gsap, useGSAP } from '@/lib/gsap'
import { cn } from '@/lib/utils'

// Characters made of the category colours. Like the rest of the app they only move when you do something: point,
// type, drag a file, drop it, click. Nothing runs on its own, and reduced motion makes every move near-instant.

type Nudge = 'type' | 'one' | 'empty'
// What it turns its head to on the home page: a tool's link, or a row of them.
const AIM = 'main a[data-cat], [aria-labelledby="tasks-title"] > ol > li'

const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')

/** Tells the home page's mascot what the search just did: a keystroke with results, one that found just the one tool, or
 * one that found nothing. */
export const nudgeMascot = (what: Nudge) => dispatchEvent(new CustomEvent('mascot', { detail: what }))

/** Pupils (a group inside `svg`) that turn toward a point, from an eye line `eyeY` of the way down the drawing. */
function pupils(svg: SVGSVGElement, target: Element, reach: number, eyeY: number) {
  const x = gsap.quickTo(target, 'x', { duration: 0.25 })
  const y = gsap.quickTo(target, 'y', { duration: 0.25 })
  return {
    at(px: number, py: number) {
      const r = svg.getBoundingClientRect()
      const dx = px - (r.left + r.width / 2)
      const dy = py - (r.top + r.height * eyeY)
      const d = Math.hypot(dx, dy) || 1
      const k = Math.min(d / 80, 1) * reach
      x((dx / d) * k)
      y((dy / d) * k)
    },
    set(px: number, py: number) {
      x(px)
      y(py)
    },
  }
}

/**
 * A blocky figure stacked from the six category colours, standing beside the headline. Its eyes follow the mouse and its
 * head turns to the tool you point at or tab to. It reads along while you type in the search, gives a thumbs up when one
 * tool is left and shrugs when nothing matches, gapes while a file is dragged over the page
 * and jumps when it's dropped. Click it and it squashes and blinks. Decoration only, so screen readers skip it.
 */
export function Mascot({ className }: { className?: string }) {
  const root = useRef<SVGSVGElement>(null)

  const { contextSafe } = useGSAP(
    () => {
      const svg = root.current!
      const eyes = pupils(svg, svg.querySelector('[data-pupils]')!, 6, 0.2)
      let readingUntil = 0
      let last = ''
      let aimed: Element | null = null

      // Turn the head toward a tool, further the further away it is, or straight again.
      const aim = (to: Element | null) => {
        if (to === aimed) return
        aimed = to
        const [me, it] = [svg.getBoundingClientRect(), to?.getBoundingClientRect()]
        const away = it ? it.left + it.width / 2 - (me.left + me.width / 2) : 0
        gsap.to('[data-head]', { rotation: gsap.utils.clamp(-9, 9, away / 80), y: 0, transformOrigin: '50% 100%', duration: 0.3, overwrite: true })
      }
      const look = (e: PointerEvent) => {
        if (e.pointerType !== 'mouse' || performance.now() < readingUntil) return
        eyes.at(e.clientX, e.clientY)
        aim((e.target as Element).closest?.(AIM) ?? null)
      }
      const focus = (e: FocusEvent) => {
        const to = (e.target as Element).closest?.(AIM) ?? null
        aim(to)
        const r = to?.getBoundingClientRect()
        if (r) eyes.at(r.left + r.width / 2, r.top + r.height / 2)
      }
      const nudge = (e: Event) => {
        const what = (e as CustomEvent<Nudge>).detail
        aimed = null
        if (what === 'empty') {
          if (last !== 'empty') shrug()
        } else {
          // Glance down at the search box (below and to the left) and bob along with the typing.
          readingUntil = performance.now() + 900
          eyes.set(-5, 6)
          gsap.fromTo('[data-head]', { rotation: 0, y: 0 }, { rotation: -5, y: 3, duration: 0.12, yoyo: true, repeat: 1, transformOrigin: '50% 100%', overwrite: true })
          if (what === 'one' && last !== 'one') thumbsUp()
        }
        last = what
      }
      const shrug = () =>
        gsap
          .timeline()
          .to('[data-arm="l"]', { rotation: 50, y: -8, transformOrigin: '100% 0%', duration: 0.18 }, 0)
          .to('[data-arm="r"]', { rotation: -50, y: -8, transformOrigin: '0% 0%', duration: 0.18 }, 0)
          .to('[data-head]', { rotation: 8, transformOrigin: '50% 100%', duration: 0.18 }, 0)
          .to('[data-mouth]', { scaleX: 0.5, transformOrigin: '50% 50%', duration: 0.18 }, 0)
          .to(['[data-arm]', '[data-head]', '[data-mouth]'], { rotation: 0, y: 0, scaleX: 1, duration: 0.3 }, 0.6)
      const thumbsUp = () =>
        gsap
          .timeline()
          .to('[data-arm="r"]', { rotation: -90, transformOrigin: '0% 0%', duration: 0.2, ease: 'back.out(2)' }, 0)
          .fromTo('[data-thumb]', { scaleX: 0, autoAlpha: 1 }, { scaleX: 1, transformOrigin: '0% 50%', duration: 0.15 }, 0.12)
          .to('[data-thumb]', { scaleX: 0, duration: 0.12 }, 1)
          .set('[data-thumb]', { autoAlpha: 0 })
          .to('[data-arm="r"]', { rotation: 0, duration: 0.25 }, 1.05)
      const gape = (on: boolean) => {
        gsap.to('[data-eye]', { scaleY: on ? 1.25 : 1, transformOrigin: '50% 50%', duration: 0.2 })
        gsap.to('[data-mouth]', { scaleY: on ? 3.5 : 1, transformOrigin: '50% 0%', duration: 0.2 })
      }
      const enter = (e: DragEvent) => hasFiles(e) && gape(true)
      const leave = (e: DragEvent) => hasFiles(e) && !e.relatedTarget && gape(false) // left the window
      const drop = (e: DragEvent) => {
        if (!hasFiles(e)) return
        gape(false)
        // Up with its arms raised, then down onto the ground with a bounce; its shadow shrinks while it's in the air.
        gsap
          .timeline()
          .to('[data-body]', { y: -34, duration: 0.22, ease: 'power2.out', transformOrigin: '50% 100%' }, 0)
          .to('[data-arm="l"]', { rotation: 150, transformOrigin: '100% 0%', duration: 0.22 }, 0)
          .to('[data-arm="r"]', { rotation: -150, transformOrigin: '0% 0%', duration: 0.22 }, 0)
          .to('[data-shadow]', { scaleX: 0.55, transformOrigin: '50% 50%', duration: 0.22 }, 0)
          .to('[data-body]', { y: 0, duration: 0.45, ease: 'bounce.out' }, 0.22)
          .to('[data-shadow]', { scaleX: 1, duration: 0.45, ease: 'bounce.out' }, 0.22)
          .to('[data-arm]', { rotation: 0, duration: 0.3 }, 0.5)
      }

      addEventListener('pointermove', look)
      addEventListener('focusin', focus)
      addEventListener('mascot', nudge)
      addEventListener('dragenter', enter)
      addEventListener('dragleave', leave)
      addEventListener('drop', drop)
      return () => {
        removeEventListener('pointermove', look)
        removeEventListener('focusin', focus)
        removeEventListener('mascot', nudge)
        removeEventListener('dragenter', enter)
        removeEventListener('dragleave', leave)
        removeEventListener('drop', drop)
      }
    },
    { scope: root },
  )

  const poke = contextSafe(() => {
    gsap.fromTo('[data-body]', { scaleX: 1, scaleY: 1 }, { scaleX: 1.08, scaleY: 0.88, transformOrigin: '50% 100%', duration: 0.1, yoyo: true, repeat: 1 })
    gsap.fromTo('[data-eye]', { scaleY: 1 }, { scaleY: 0.1, transformOrigin: '50% 50%', duration: 0.08, yoyo: true, repeat: 1 })
  })

  return (
    // Overflow shows: an arm held out to the side is wider than the figure standing still.
    <svg ref={root} viewBox="0 0 120 172" aria-hidden onClick={poke} className={cn('overflow-visible', className)}>
      <rect data-shadow x="22" y="166" width="76" height="5" className="fill-foreground/20" />
      <g data-body>
        <rect data-cat="Share" x="36" y="128" width="18" height="38" className="fill-(--cat)" />
        <rect data-cat="Share" x="66" y="128" width="18" height="38" className="fill-(--cat)" />
        <rect data-arm="l" x="12" y="68" width="16" height="44" className="fill-foreground" />
        <g data-arm="r" className="fill-foreground">
          <rect x="92" y="68" width="16" height="44" />
          <rect data-thumb x="108" y="98" width="12" height="8" className="invisible" />
        </g>
        {categories.slice(1, 5).map((c, i) => (
          <rect key={c} data-cat={c} x="28" y={64 + i * 16} width="64" height="16" className="fill-(--cat)" />
        ))}
        <g data-head>
          <rect data-cat="Images" x="14" y="2" width="92" height="62" className="fill-(--cat)" />
          <rect data-eye x="28" y="16" width="26" height="26" className="fill-white" />
          <rect data-eye x="66" y="16" width="26" height="26" className="fill-white" />
          <g data-pupils>
            <rect x="36" y="24" width="10" height="10" className="fill-neutral-950" />
            <rect x="74" y="24" width="10" height="10" className="fill-neutral-950" />
          </g>
          <rect data-mouth x="48" y="49" width="24" height="5" className="fill-white" />
        </g>
      </g>
    </svg>
  )
}

/**
 * A row of hungry block creatures, one per category, that rise from the bottom of the screen while a file is dragged
 * over the app, watch it with open mouths, and gulp it down when it's dropped. Hidden below the screen otherwise.
 */
export function DropCritters({ dragging, gulps }: { dragging: boolean; gulps: number }) {
  const root = useRef<HTMLDivElement>(null)
  const seen = useRef(gulps)
  const was = useRef(false) // whether a file was being dragged at the last render

  // Their eyes follow the file while it's dragged.
  useGSAP(
    () => {
      if (!dragging) return
      const all = gsap.utils.toArray<SVGSVGElement>('svg', root.current).map((svg) => pupils(svg, svg.querySelector('[data-pupils]')!, 4, 0.3))
      const over = (e: DragEvent) => all.forEach((p) => p.at(e.clientX, e.clientY))
      addEventListener('dragover', over)
      return () => removeEventListener('dragover', over)
    },
    { dependencies: [dragging], scope: root },
  )

  // Start out of sight with mouths shut.
  useGSAP(
    () => {
      gsap.set('[data-mouth]', { scaleY: 0.1, transformOrigin: '50% 0%' })
      gsap.set('[data-critter]', { yPercent: 110 })
    },
    { scope: root },
  )

  useGSAP(
    () => {
      const fed = gulps !== seen.current
      seen.current = gulps
      const wasDragging = was.current
      was.current = dragging
      if (dragging) {
        gsap.fromTo('[data-critter]', { yPercent: 110 }, { yPercent: 22, duration: 0.35, ease: 'back.out(2)', stagger: 0.04 })
        gsap.to('[data-mouth]', { scaleY: 1, transformOrigin: '50% 0%', duration: 0.2, delay: 0.15 })
      } else if (!wasDragging) {
        // Nothing to put away (the first render, or React running the effect twice in development).
      } else if (fed) {
        // Snap shut, a happy hop each, then back down out of sight.
        gsap
          .timeline()
          .to('[data-mouth]', { scaleY: 0.1, transformOrigin: '50% 0%', duration: 0.08 })
          .to('[data-critter]', { yPercent: 8, duration: 0.12, yoyo: true, repeat: 1, stagger: 0.03 })
          .to('[data-critter]', { yPercent: 110, duration: 0.3, ease: 'power2.in', stagger: 0.03 })
      } else {
        gsap.to('[data-mouth]', { scaleY: 0.1, transformOrigin: '50% 0%', duration: 0.1 })
        gsap.to('[data-critter]', { yPercent: 110, duration: 0.25, ease: 'power2.in', stagger: 0.03 })
      }
    },
    { dependencies: [dragging, gulps], scope: root },
  )

  return (
    // Above the drop overlay and the "Open with" dialog, so the gulp shows as the dialog opens.
    <div ref={root} aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex justify-center gap-2 overflow-hidden px-4 sm:gap-4">
      {categories.map((c) => (
        <div key={c} data-critter data-cat={c} className="w-[min(7rem,14vw)]">
          <svg viewBox="0 0 60 72" className="block w-full">
            <rect width="60" height="72" className="fill-(--cat)" />
            <rect x="9" y="9" width="16" height="16" className="fill-white" />
            <rect x="35" y="9" width="16" height="16" className="fill-white" />
            <g data-pupils>
              <rect x="14" y="14" width="6" height="6" className="fill-neutral-950" />
              <rect x="40" y="14" width="6" height="6" className="fill-neutral-950" />
            </g>
            <g data-mouth>
              <rect x="12" y="32" width="36" height="24" className="fill-neutral-950" />
              <rect x="17" y="32" width="6" height="6" className="fill-white" />
              <rect x="37" y="32" width="6" height="6" className="fill-white" />
            </g>
          </svg>
        </div>
      ))}
    </div>
  )
}
