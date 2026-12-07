import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { Flip } from 'gsap/Flip'

gsap.registerPlugin(useGSAP, Flip)
gsap.defaults({ duration: 0.3, ease: 'power3.out' })

// People who ask their OS for less motion get every animation finished almost instantly.
// Looping animations check `motionOK` themselves, since speeding a loop up makes it worse.
export const MOTION_OK = '(prefers-reduced-motion: no-preference)'
gsap.matchMedia().add('(prefers-reduced-motion: reduce)', () => {
  gsap.globalTimeline.timeScale(20)
  return () => gsap.globalTimeline.timeScale(1)
})

// Rule for this app: never hide or delay content. Animate only in response to something the
// user did or a result arriving, keep it around 0.3s, and start from a visible state.
export { Flip, gsap, useGSAP }
