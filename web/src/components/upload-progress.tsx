import { LoaderCircle } from 'lucide-react'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

/** Upload bar that turns into a "working on it" state once the file is fully sent. */
export function UploadProgress({ sent, working, className }: { sent: number; working: string; className?: string }) {
  const done = sent >= 1
  return (
    <div role="status" className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <LoaderCircle className="size-3 animate-spin" />
          {done ? working : 'Uploading…'}
        </span>
        {!done && <span className="tabular-nums">{Math.round(sent * 100)}%</span>}
      </div>
      <Progress value={sent * 100} className={cn(done && 'animate-pulse')} aria-label={done ? working : 'Upload progress'} />
    </div>
  )
}
