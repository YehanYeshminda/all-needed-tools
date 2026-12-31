import { Forward } from 'lucide-react'
import type { ComponentProps } from 'react'
import { suggestTools } from '@/components/file-drop'
import { Button } from '@/components/ui/button'

// What a tool can do with its result: save it, or pass it on to another tool. Both take the same things, so one `run`
// does either: run(saveAs) or run(passOn).

export function saveAs(name: string, result: Blob) {
  const url = URL.createObjectURL(result)
  Object.assign(document.createElement('a'), { href: url, download: name }).click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf' }

/** Offers a result (or the blob: URL of one) to the other tools. A ZIP is opened first, so the files in it go on, not the ZIP. */
export async function passOn(name: string, result: Blob | string) {
  const blob = typeof result === 'string' ? await (await fetch(result)).blob() : result
  if (blob.type !== 'application/zip') return suggestTools([new File([blob], name, { type: blob.type })], location.pathname)
  const { unzipSync } = await import('fflate')
  const files = Object.entries(unzipSync(new Uint8Array(await blob.arrayBuffer())))
  suggestTools(files.map(([n, bytes]) => new File([bytes as Uint8Array<ArrayBuffer>], n, { type: TYPES[n.split('.').pop()!] })), location.pathname)
}

/** Puts "Use in another tool" under a tool's Download button, its child. */
export function UseIn({ children, ...props }: ComponentProps<typeof Button>) {
  return (
    <div className="grid gap-2">
      {children}
      <Button variant="outline" className="w-full" title="Open the result there, without saving it first" {...props}>
        <Forward />
        Use in another tool
      </Button>
    </div>
  )
}
