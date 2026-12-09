import { useSyncExternalStore, type ComponentProps } from 'react'
import { flushSync } from 'react-dom'
import { reducedMotion } from '@/lib/gsap'

// Tiny History API router: enough for flat tool URLs, no library needed.
const subscribe = (cb: () => void) => {
  addEventListener('popstate', cb)
  return () => removeEventListener('popstate', cb)
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname)

/** Goes to `to`. Given `from`, the element clicked, that element grows into the new page's strip ([data-grow-to]): the
 * browser's View Transition, with both named "grow" (see index.css). The new page itself is there at once. A name may
 * be on one element at a time, so the link has it before the switch and the new strip after; the old strip never. */
export function navigate(to: string, from?: HTMLElement) {
  if (to === location.pathname) return
  const go = () => {
    history.pushState(null, '', to)
    dispatchEvent(new PopStateEvent('popstate'))
    scrollTo(0, 0)
  }
  if (!from || !document.startViewTransition || reducedMotion()) return go()
  from.style.viewTransitionName = 'grow'
  let strip: HTMLElement | null = null
  document
    .startViewTransition(() => {
      flushSync(go)
      from.style.viewTransitionName = '' // a sidebar link is still on the page
      strip = document.querySelector('[data-grow-to]')
      strip?.style.setProperty('view-transition-name', 'grow')
    })
    .finished.finally(() => strip?.style.removeProperty('view-transition-name'))
}

/** <a> that navigates without a page reload; modifier-clicks still open new tabs. `grow`: it grows into the page it opens. */
export function Link({ href, onClick, grow, ...props }: ComponentProps<'a'> & { href: string; grow?: boolean }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e)
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(href, grow ? e.currentTarget : undefined)
      }}
      {...props}
    />
  )
}
