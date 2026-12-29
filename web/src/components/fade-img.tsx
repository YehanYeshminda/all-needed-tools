import { useLayoutEffect, useRef, type ComponentProps } from 'react'
import { gsap, reducedMotion } from '@/lib/gsap'

/**
 * An <img> that fades from one picture to the next instead of snapping to it. A copy of the old picture, as it was on
 * screen, lies on top until the new one has loaded, then fades out; or goes at once if the new one has another shape, as
 * the two would only show through each other. Its parent has to be positioned. Give it a `key` that changes when the
 * picture is of something else altogether: then there's no fade either.
 */
export function FadeImg({ src, ...props }: Omit<ComponentProps<'img'>, 'src'> & { src: string }) {
  const ref = useRef<HTMLImageElement>(null)
  useLayoutEffect(() => {
    // `src` is set here rather than by React, so at this point the element still shows the old picture.
    const img = ref.current!
    if (img.src === src) return
    const [w, h] = [img.offsetWidth, img.offsetHeight]
    let old: HTMLCanvasElement | null = null
    if (img.getAttribute('src') && img.complete && img.naturalWidth && w && h && !reducedMotion()) {
      const { background, opacity } = getComputedStyle(img)
      old = document.createElement('canvas')
      old.width = Math.round(w * devicePixelRatio)
      old.height = Math.round(h * devicePixelRatio)
      old.getContext('2d')!.drawImage(img, 0, 0, old.width, old.height)
      old.ariaHidden = 'true'
      Object.assign(old.style, { position: 'absolute', background, opacity, pointerEvents: 'none' })
      img.after(old)
    }
    // Over the middle of the picture under it. In (nearly) the same shape it takes that one's size too, so the two line up.
    // Says whether it did.
    const place = () => {
      if (!old) return false
      const [nw, nh] = [img.offsetWidth, img.offsetHeight]
      const same = Math.abs(nw / nh / (w / h) - 1) < 0.1
      const [ow, oh] = same ? [nw, nh] : [w, h]
      Object.assign(old.style, { left: `${img.offsetLeft + (nw - ow) / 2}px`, top: `${img.offsetTop + (nh - oh) / 2}px`, width: `${ow}px`, height: `${oh}px` })
      return same
    }
    img.src = src
    place()
    img
      .decode()
      .catch(() => {}) // it can't be shown: the old one goes all the same
      .then(() => {
        if (place()) gsap.to(old, { opacity: 0, duration: 0.25, ease: 'none', onComplete: () => old!.remove() })
        else old?.remove()
      })
    return () => old?.remove()
  }, [src])
  return <img ref={ref} {...props} />
}
