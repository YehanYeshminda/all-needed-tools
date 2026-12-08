export { cn } from "cn"

export function formatBytes(n: number) {
  if (n < 1024) return `${Math.round(n)} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return n < 1024 ** 3 ? `${(n / 1024 / 1024).toFixed(2).replace(/\.00$/, "")} MB` : `${(n / 1024 ** 3).toFixed(2).replace(/\.00$/, "")} GB`
}
