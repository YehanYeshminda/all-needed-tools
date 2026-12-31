import { Upload } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { MOD } from '@/components/search-command'
import { gsap, useGSAP } from '@/lib/gsap'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type Props = {
  accept: string
  multiple?: boolean
  title: string
  hint: ReactNode
  onFiles: (files: File[]) => void
}

/** Click or drag-and-drop file picker built on a native <input type="file">. */
export function Dropzone({ accept, multiple, title, hint, onFiles }: Props) {
  const [over, setOver] = useState(false)
  const root = useRef<HTMLLabelElement>(null)
  const take = (list: FileList | null) => {
    const files = [...(list ?? [])]
    if (files.length) onFiles(multiple ? files : files.slice(0, 1))
  }

  // Dragging files over: the icon jumps up and grows, the rings ripple out. Nothing runs until the first drag: tweening
  // the hidden rings back to hidden on load would flash them for a moment.
  const dragged = useRef(false)
  useGSAP(
    () => {
      dragged.current ||= over
      if (!dragged.current) return
      gsap.to('[data-anim="icon"]', { scale: over ? 1.25 : 1, y: over ? -6 : 0, duration: 0.4, ease: over ? 'back.out(3)' : 'power2.out' })
      gsap.to('[data-anim="ring"]', { scale: over ? 1 : 0.6, autoAlpha: over ? 1 : 0, stagger: 0.08, duration: 0.45 })
    },
    { dependencies: [over], scope: root },
  )

  return (
    <label
      ref={root}
      data-dropzone // the app-wide drop handler leaves drops here to us
      data-over={over || undefined}
      onDragOver={(e) => {
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={(e) => {
        // Also fires when moving onto our own icon/text; only count leaving the whole zone.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer.files)
      }}
      className={cn(
        'relative flex min-h-80 cursor-pointer flex-col items-center justify-center gap-6 border-2 border-foreground p-10 text-center transition-colors duration-200',
        'hover:bg-muted focus-within:outline-2 focus-within:outline-offset-4 focus-within:outline-foreground',
        // Dragging over: the zone fills with the tool's category colour.
        over && 'bg-[var(--cat,var(--foreground))] text-[var(--cat-fg,var(--background))] hover:bg-[var(--cat,var(--foreground))]',
      )}
    >
      <div className="relative">
        <span data-anim="ring" className="invisible absolute -inset-3 border-2 border-current/40" />
        <span data-anim="ring" className="invisible absolute -inset-6 border-2 border-current/20" />
        <div data-anim="icon" className="relative flex size-12 items-center justify-center border-2 border-foreground bg-background text-foreground">
          <Upload className="size-5" />
        </div>
      </div>
      <div className="space-y-2">
        <p className="text-2xl font-black uppercase font-stretch-125%">{over ? 'Drop to add' : title}</p>
        <p className="max-w-md text-sm text-pretty">{hint}</p>
      </div>
      {/* The whole zone is the click target; this just makes that obvious. */}
      <span aria-hidden className={cn(buttonVariants({ variant: 'outline' }), 'border-2 font-bold')}>
        Browse files
      </span>
      {/* The app-wide paste (FileDrop) gives them to the tool that's open. */}
      <span className="-mt-3 text-xs text-muted-foreground pointer-coarse:hidden">or paste with {MOD} V</span>
      <input
        type="file"
        className="sr-only"
        accept={accept}
        multiple={multiple}
        onChange={(e) => {
          take(e.target.files)
          e.target.value = '' // allow picking the same file again
        }}
      />
    </label>
  )
}
