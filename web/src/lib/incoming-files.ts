import { useEffect, useEffectEvent, useState, type DragEvent } from 'react'
import { navigate, usePath } from '@/lib/router'

// Hands files dropped anywhere in the app to the tool the user picked.
let pending: { path: string; files: File[] } | null = null
const listeners = new Set<() => void>()

export function openWithFiles(path: string, files: File[]) {
  pending = { path, files }
  listeners.forEach((l) => l()) // the tool is already open
  navigate(path) // or it picks them up when it mounts
}

/** Calls `onFiles` when files are sent to the tool on the current page. */
export function useIncomingFiles(onFiles: (files: File[]) => void) {
  const path = usePath()
  const receive = useEffectEvent(onFiles)
  useEffect(() => {
    const check = () => {
      if (pending?.path !== path) return
      const { files } = pending
      pending = null
      receive(files)
    }
    check()
    listeners.add(check)
    return () => void listeners.delete(check)
  }, [path])
}

/** Whether a file matches an <input accept="…"> string such as "image/*,.pdf". */
export function accepts(accept: string, file: File) {
  const name = file.name.toLowerCase()
  return accept.split(',').some((a) => {
    a = a.trim().toLowerCase()
    if (a.startsWith('.')) return name.endsWith(a)
    if (a.endsWith('/*')) return file.type.startsWith(a.slice(0, -1))
    return file.type === a
  })
}

/** Makes an element take dropped files directly (instead of the app-wide "which tool?" dialog). */
export function useDropTarget(onFiles: (files: File[]) => void) {
  const [over, setOver] = useState(false)
  const props = {
    'data-dropzone': true,
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setOver(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
    },
    onDrop: (e: DragEvent) => {
      setOver(false)
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      onFiles([...e.dataTransfer.files])
    },
  }
  return { over, props }
}
