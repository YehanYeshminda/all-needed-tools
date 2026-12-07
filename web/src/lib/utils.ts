export { cn } from "cn"

export function formatBytes(n: number) {
  if (n < 1024) return `${Math.round(n)} B`
  return n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(2).replace(/\.00$/, "")} MB`
}
