import { ArrowRight, FileUp } from 'lucide-react'
import { useEffect, useState } from 'react'
import { DropCritters } from '@/components/critters'
import { dropFormats } from '@/components/tools-page'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { accepts, openWithFiles } from '@/lib/incoming-files'
import { cn } from '@/lib/utils'
import { tools } from '@/tools'

let show: (files: File[]) => void = () => {}
/** Opens the "which tool?" dialog for these files. */
export const suggestTools = (files: File[]) => files.length && show(files)

/**
 * Lets people drop files anywhere in the app, then suggests the tools that can open them.
 * Drop zones inside tools (marked data-dropzone) keep handling their own drops.
 */
export function FileDrop() {
  const [dragging, setDragging] = useState(false)
  const [files, setFiles] = useState<File[] | null>(null)
  const [gulps, setGulps] = useState(0) // files dropped on the page, for the critters

  useEffect(() => {
    show = setFiles
    const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files')
    // dragenter/leave fire for every element crossed; count them to know when the drag leaves the window.
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth++
      setDragging(!(e.target as Element).closest?.('[data-dropzone]'))
    }
    const leave = (e: DragEvent) => {
      if (hasFiles(e) && --depth <= 0) setDragging(false)
    }
    const over = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault() // allow dropping, instead of the browser opening the file
    }
    const drop = (e: DragEvent) => {
      depth = 0
      setDragging(false)
      if (!hasFiles(e) || e.defaultPrevented) return // a tool's own drop zone took it
      e.preventDefault()
      suggestTools([...e.dataTransfer!.files])
      setGulps((g) => g + 1)
    }
    const events = { dragenter: enter, dragleave: leave, dragover: over, drop } as const
    for (const [name, fn] of Object.entries(events)) addEventListener(name, fn as EventListener)
    return () => {
      show = () => {}
      for (const [name, fn] of Object.entries(events)) removeEventListener(name, fn as EventListener)
    }
  }, [])

  const all = files ?? []
  const matches = tools
    .filter((t) => t.accept)
    .map((tool) => ({ tool, files: all.filter((f) => accepts(tool.accept!, f)) }))
    .filter((m) => m.files.length > 0)
    .sort((a, b) => b.files.length - a.files.length)
  const unsupported = all.filter((f) => !matches.some((m) => m.files.includes(f)))

  return (
    <>
      {dragging && (
        <div className="pointer-events-none fixed inset-0 z-50 flex animate-in items-center justify-center bg-background/70 p-6 backdrop-blur-sm fade-in duration-150">
          <div className="flex flex-col items-center gap-4 border-2 border-foreground bg-background px-14 py-12 text-center">
            <div className="flex size-12 items-center justify-center bg-foreground text-background">
              <FileUp className="size-5" />
            </div>
            <p className="text-3xl leading-none font-black uppercase font-stretch-125%">Drop to find the right tool</p>
            <p className="font-mono text-xs uppercase">{dropFormats}</p>
          </div>
        </div>
      )}
      <DropCritters dragging={dragging} gulps={gulps} />
      <Dialog open={!!files} onOpenChange={(open) => !open && setFiles(null)}>
        <DialogContent className={cn('max-h-[calc(100svh-2rem)] overflow-y-auto', matches.length > 2 ? 'sm:max-w-4xl' : 'sm:max-w-xl')}>
          <DialogHeader>
            <DialogTitle>{matches.length ? 'Open with' : 'No tool for these files yet'}</DialogTitle>
            <DialogDescription className="truncate">{all.length === 1 ? all[0].name : `${all.length} files`}</DialogDescription>
          </DialogHeader>
          <div className={cn('grid gap-2', matches.length > 2 && 'sm:grid-cols-2')}>
            {matches.map(({ tool, files: fits }) => (
              <button
                key={tool.path}
                data-cat={tool.category}
                onClick={() => {
                  setFiles(null)
                  openWithFiles(tool.path, fits)
                }}
                className="group flex items-center gap-3 border-2 border-foreground p-3 text-left outline-none hover:bg-muted focus-visible:bg-muted"
              >
                <div className="flex size-10 shrink-0 items-center justify-center bg-(--cat) text-(--cat-fg)">
                  <tool.icon className="size-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{tool.name}</p>
                  <p className="text-sm text-muted-foreground">
                    {fits.length < all.length ? `${fits.length} of ${all.length} files. ` : ''}
                    {tool.description}
                  </p>
                </div>
                <ArrowRight className="size-5 shrink-0 transition-transform group-hover:translate-x-1" />
              </button>
            ))}
          </div>
          {unsupported.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {matches.length ? 'Skipped' : 'Not supported'}: {unsupported.map((f) => f.name).join(', ')}
            </p>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
