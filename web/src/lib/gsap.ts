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

/** "Your result is here": a soft ring around the element that fades. */
export const stamp = (targets: gsap.TweenTarget) =>
  gsap.fromTo(targets, { boxShadow: '0 0 0 4px rgba(120, 140, 170, 0.55)' }, { boxShadow: '0 0 0 4px rgba(120, 140, 170, 0)', duration: 0.6, clearProps: 'boxShadow' })

// Rule for this app: never hide or delay content. Animate only in response to something the
// user did or a result arriving, keep it around 0.3s, and start from a visible state.
export { Flip, gsap, useGSAP }
