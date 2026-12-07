import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { Flip } from 'gsap/Flip'
import { SplitText } from 'gsap/SplitText'

gsap.registerPlugin(useGSAP, Flip, SplitText)
gsap.defaults({ duration: 0.45, ease: 'power3.out' })

// People who ask their OS for less motion get every animation finished almost instantly.
// Looping animations check `motionOK` themselves, since speeding a loop up makes it worse.
export const MOTION_OK = '(prefers-reduced-motion: no-preference)'
gsap.matchMedia().add('(prefers-reduced-motion: reduce)', () => {
  gsap.globalTimeline.timeScale(20)
  return () => gsap.globalTimeline.timeScale(1)
})

export { Flip, gsap, SplitText, useGSAP }
