import { useSyncExternalStore } from 'react'

// Everything the user can change, saved in this browser only. The theme itself is saved by next-themes.
export const ACCENTS = ['blue', 'violet', 'emerald', 'orange', 'rose', 'graphite'] as const

export type Settings = {
  accent: (typeof ACCENTS)[number]
  motion: 'system' | 'reduce' | 'full'
  image: { format: 'same' | 'jpeg' | 'png' | 'webp'; quality: number; maxWidth: string }
  qr: { format: 'png' | 'svg'; size: string; ecc: 'L' | 'M' | 'Q' | 'H' }
  json: { indent: '2' | '4' }
  /** Time zones the time zone converter shows, after your own. */
  zones: string[]
  /** Tool paths, in the order they were pinned. */
  pinned: string[]
  /** Tool paths, most recent first. */
  recent: string[]
}

export const DEFAULTS: Settings = {
  accent: 'blue',
  motion: 'system',
  image: { format: 'same', quality: 75, maxWidth: 'original' },
  qr: { format: 'png', size: '512', ecc: 'M' },
  json: { indent: '2' },
  zones: ['Europe/London', 'America/New_York', 'Asia/Tokyo'],
  pinned: [],
  recent: [],
}

const KEY = 'all-tools:settings'
const listeners = new Set<() => void>()

function load(): Settings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    // Merge one level deep so settings added in a later version get their defaults.
    return {
      ...DEFAULTS,
      ...saved,
      image: { ...DEFAULTS.image, ...saved.image },
      qr: { ...DEFAULTS.qr, ...saved.qr },
      json: { ...DEFAULTS.json, ...saved.json },
      accent: ACCENTS.includes(saved.accent) ? saved.accent : DEFAULTS.accent, // black was the old default, now gone
    }
  } catch {
    return DEFAULTS
  }
}

let current = load()

function apply() {
  // Runs before React's first render, so the page never flashes the default accent.
  document.documentElement.dataset.accent = current.accent
  listeners.forEach((l) => l())
}
apply()

export function getSettings() {
  return current
}

export function setSettings(change: Partial<Settings> | ((s: Settings) => Partial<Settings>)) {
  current = { ...current, ...(typeof change === 'function' ? change(current) : change) }
  localStorage.setItem(KEY, JSON.stringify(current))
  apply()
}

export function resetSettings() {
  localStorage.removeItem(KEY)
  current = DEFAULTS
  apply()
}

export function subscribeSettings(cb: () => void) {
  listeners.add(cb)
  return () => void listeners.delete(cb)
}

// Keep other open tabs in step.
addEventListener('storage', (e) => {
  if (e.key === KEY || e.key === null) {
    current = load()
    apply()
  }
})

export const useSettings = () => useSyncExternalStore(subscribeSettings, getSettings)

export function togglePin(path: string) {
  setSettings(({ pinned }) => ({ pinned: pinned.includes(path) ? pinned.filter((p) => p !== path) : [...pinned, path] }))
}

export function addRecent(path: string) {
  setSettings(({ recent }) => ({ recent: [path, ...recent.filter((p) => p !== path)].slice(0, 6) }))
}
