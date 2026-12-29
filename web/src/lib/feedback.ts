import { gsap } from '@/lib/gsap'

// Feedback every tool gets without wiring it up itself. Each is one short move in answer to something that just
// happened; nothing loops, and reduced motion makes them near-instant (see gsap.ts).
// - copyText() copies, then flashes the text that was copied and pops the button that copied it.
// - An error message (role="alert") shakes once when it appears.
// - A download button (one with the Download icon) pops once when it becomes usable: the result is ready.
// - A card for a file you added ([data-file]) drops into its place in the list.

const FLASH = 'rgba(25, 195, 125, 0.35)' // the "live" green, see-through
const squash = (s: string) => s.replace(/\s+/g, '')

/** What's showing `text` in the page: a box holding it, else the innermost element whose text it is (spacing aside). */
function showing(text: string): HTMLElement | null {
  const want = squash(text)
  if (!want) return null
  const main = document.querySelector('main') ?? document.body
  for (const box of main.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input')) if (squash(box.value) === want) return box
  let found: HTMLElement | null = null
  for (const el of main.querySelectorAll<HTMLElement>('*')) {
    const t = el.textContent ?? ''
    if (t.length >= want.length && squash(t) === want) found = el // document order puts children after their parent
  }
  return found
}

const pop = (el: Element, from = 0.92) => gsap.fromTo(el, { scale: from }, { scale: 1, duration: 0.35, ease: 'back.out(3)', clearProps: 'transform' })

/** navigator.clipboard.writeText, plus: the copied text flashes green where it's shown, and the Copy button pops. */
export function copyText(text: string) {
  const button = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
  return navigator.clipboard.writeText(text).then(() => {
    const el = showing(text)
    if (el) gsap.fromTo(el, { backgroundColor: FLASH }, { backgroundColor: 'rgba(25, 195, 125, 0)', duration: 0.9, ease: 'power2.out', clearProps: 'backgroundColor' })
    if (button) pop(button)
  })
}

/** Selects the word, quoted text or sign at `line`:`column` (counted from 1) in a text box and scrolls it to the middle,
 * so a reported mistake is in front of you. */
export function showSpot(box: HTMLTextAreaElement | null, line: number, column: number) {
  if (!box) return
  const lines = box.value.split('\n')
  // Text that stops too early is reported at its very end, often an empty line, or at column 0 of the line after: show
  // the last thing written instead.
  while (line > 1 && (column < 1 || !lines[line - 1]?.trim())) [line, column] = [line - 1, Infinity]
  const text = lines[line - 1] ?? ''
  // Columns count characters; an emoji is one of those but two in a JS string, hence the spread.
  const spot = [...text].slice(0, Math.max(0, column - 1)).join('').length
  let [from, to] = [spot, spot + 1]
  for (const m of text.matchAll(/"(?:[^"\\]+|\\.)*"?|[^\s",:{}[\]]+|\S/g)) {
    if (m.index > spot) break
    ;[from, to] = [m.index, m.index + m[0].length]
  }
  const start = lines.slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0)
  box.focus()
  box.setSelectionRange(start + from, start + to)
  // Long lines wrap, so how far down it is can't be told from the line number: measure a copy holding the text up to it.
  const copy = box.cloneNode() as HTMLTextAreaElement
  copy.style.cssText = `position: absolute; visibility: hidden; height: 0; width: ${box.offsetWidth}px`
  copy.value = box.value.slice(0, start + from + 1)
  box.after(copy)
  box.scrollTop = copy.scrollHeight - box.clientHeight / 2
  copy.remove()
}

const shake = (el: Element) => gsap.fromTo(el, { x: -6 }, { x: 0, duration: 0.45, ease: 'elastic.out(1.2, 0.35)', clearProps: 'transform' })

const downloadIcon = (el: Element) => (el.matches('button, a') ? el.querySelector('svg.lucide-download') : null)
function ready(el: Element, icon: Element) {
  pop(el, 0.9)
  gsap.fromTo(icon, { y: -5 }, { y: 0, duration: 0.5, ease: 'bounce.out', clearProps: 'transform' })
}

// From above only: the lists scroll, and anything sticking out below or to the right would flash a scrollbar.
const land = (cards: Element[]) => gsap.fromTo(cards, { y: -28 }, { y: 0, duration: 0.35, stagger: { amount: Math.min(0.2, cards.length * 0.04) }, clearProps: 'transform' })

// Elements that come with a page as it opens aren't news; ones that turn up after it has settled are.
let opened = performance.now()
addEventListener('popstate', () => (opened = performance.now())) // navigate() fires popstate too

new MutationObserver((records) => {
  const settled = performance.now() - opened > 800
  const moved = new Set(records.flatMap((r) => [...r.removedNodes])) // taken out and put back: only its place in a list changed
  const cards: Element[] = []
  for (const r of records) {
    if (r.type === 'attributes') {
      // A download button losing `disabled`: its result just arrived.
      const icon = r.oldValue !== null && !(r.target as Element).hasAttribute('disabled') && downloadIcon(r.target as Element)
      if (icon) ready(r.target as Element, icon)
      continue
    }
    if (!settled) continue
    for (const node of r.addedNodes) {
      if (!(node instanceof HTMLElement) || moved.has(node)) continue
      const all = [node, ...node.querySelectorAll<HTMLElement>('[role="alert"], [data-file], button, a')]
      // Tools that animate their own error ([data-anim="error"]) and the toasts are left alone.
      for (const el of all) if (el.matches('[role="alert"]') && !el.closest('[data-anim="error"], [data-sonner-toaster]')) shake(el)
      for (const el of all) if (el.matches('[data-file]')) cards.push(el)
      for (const el of all) {
        const icon = !el.hasAttribute('disabled') && downloadIcon(el)
        if (icon) ready(el, icon)
      }
    }
  }
  if (cards.length) land(cards)
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'], attributeOldValue: true })
