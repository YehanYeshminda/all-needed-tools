import { Upload } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { dropping } from '@/components/editorial'
import { MOD } from '@/components/search-command'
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
  const take = (list: FileList | null) => {
    const files = [...(list ?? [])]
    if (files.length) onFiles(multiple ? files : files.slice(0, 1))
  }

  return (
    <label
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
      className={cn('group/drop relative flex min-h-80 flex-1 cursor-pointer flex-col items-center justify-center gap-5 rounded-lg p-8 text-center', over && [dropping, 'bg-accent text-accent-foreground'])}
    >
      <Upload aria-hidden className="size-7 text-muted-foreground" strokeWidth={1.5} />
      <div className="space-y-1.5">
        <p className="text-xl font-semibold tracking-[-0.01em]">{over ? 'Drop to add' : title}</p>
        <p className="max-w-md text-pretty text-muted-foreground">{hint}</p>
      </div>
      {/* The whole area is the click target; this just makes that obvious. */}
      <span className="flex flex-col items-center gap-2">
        <span aria-hidden className={cn(buttonVariants({ size: 'lg' }), 'group-focus-within/drop:ring-3 group-focus-within/drop:ring-ring/50')}>
          Browse files
        </span>
        {/* The app-wide paste (FileDrop) gives them to the tool that's open. */}
        <span className="text-sm text-muted-foreground pointer-coarse:hidden">or paste with {MOD} V</span>
      </span>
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
