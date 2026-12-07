import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { Flip } from 'gsap/Flip'
import { getSettings, subscribeSettings } from '@/lib/settings'

gsap.registerPlugin(useGSAP, Flip)
gsap.defaults({ duration: 0.3, ease: 'power3.out' })

// Reduced motion comes from the Settings page, or from the OS when that's left on "System".
const osReduce = matchMedia('(prefers-reduced-motion: reduce)')
export function reducedMotion() {
  const { motion } = getSettings()
  return motion === 'reduce' || (motion === 'system' && osReduce.matches)
}

// With reduced motion, every GSAP animation finishes almost instantly and CSS loops stop
// (see .reduce-motion in index.css). Looping GSAP animations check reducedMotion() themselves,
// since speeding a loop up makes it worse.
function applyMotion() {
  const reduce = reducedMotion()
  gsap.globalTimeline.timeScale(reduce ? 20 : 1)
  document.documentElement.classList.toggle('reduce-motion', reduce)
}
applyMotion()
osReduce.addEventListener('change', applyMotion)
subscribeSettings(applyMotion)

/** The category colour in effect on an element (see [data-cat] in index.css), or its text colour outside one. */
export const catColor = (el: Element) => getComputedStyle(el).getPropertyValue('--cat').trim() || getComputedStyle(el).color

/** "Your result is here": the element jumps up-left onto a hard shadow in its category colour, then settles. */
export function stamp(targets: gsap.TweenTarget) {
  return gsap.fromTo(
    targets,
    { x: -5, y: -5, boxShadow: (_: number, el: Element) => `5px 5px 0 0 ${catColor(el)}` },
    { x: 0, y: 0, boxShadow: (_: number, el: Element) => `0px 0px 0 0 ${catColor(el)}`, duration: 0.5, clearProps: 'transform,boxShadow' },
  )
}

// Rule for this app: never hide or delay content. Animate only in response to something the
// user did or a result arriving, keep it around 0.3s, and start from a visible state.
export { Flip, gsap, useGSAP }
