import { useSyncExternalStore, type ComponentProps } from 'react'

// Tiny History API router: enough for flat tool URLs, no library needed.
const subscribe = (cb: () => void) => {
  addEventListener('popstate', cb)
  return () => removeEventListener('popstate', cb)
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname)

export function navigate(to: string) {
  if (to === location.pathname) return
  history.pushState(null, '', to)
  dispatchEvent(new PopStateEvent('popstate'))
  scrollTo(0, 0)
}

/** <a> that navigates without a page reload; modifier-clicks still open new tabs. */
export function Link({ href, onClick, ...props }: ComponentProps<'a'> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        onClick?.(e)
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(href)
      }}
      {...props}
    />
  )
}
