import { toast } from 'sonner'

/** A text file's words, whatever it was saved as: UTF-8, Notepad's "Unicode" (UTF-16), or the one-byte kind that Excel and
 * older Windows programs write, whose accents come out broken when it's read as UTF-8. */
export async function readText(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** Whether a GIF has a second picture, found by stepping over its blocks. */
function moves(b: Uint8Array) {
  const table = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0)
  let at = 13 + table(b[10])
  for (let pictures = 0; at < b.length; ) {
    if (b[at] === 0x2c) {
      if (++pictures > 1) return true
      at += 11 + table(b[at + 9])
    } else if (b[at] === 0x21) at += 2
    else return false
    while (b[at]) at += b[at] + 1 // its data comes in runs, each starting with its length
    at++
  }
  return false
}

/** Says so when a GIF being opened is an animation: the picture tools work on its first picture only. */
export async function noteMoving(files: File[]) {
  for (const f of files) if (f.type === 'image/gif' && moves(new Uint8Array(await f.arrayBuffer()))) return void toast(`${f.name} is animated. Only its first picture is used here.`)
}
