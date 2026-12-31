import { LoaderCircle } from 'lucide-react'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

/**
 * Upload bar that turns into a "working on it" state once the file is fully sent:
 * the bar fills, then a light runs along it while the server does its part.
 */
export function UploadProgress({ sent, working, className }: { sent: number; working: string; className?: string }) {
  const done = sent >= 1
  return (
    <div role="status" className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="flex items-center gap-1.5">
          <LoaderCircle className="size-3.5 animate-spin" />
          {done ? working : 'Uploading…'}
        </span>
        {!done && <span className="tabular-nums">{Math.round(sent * 100)}%</span>}
      </div>
      {done ? (
        <div aria-hidden className="working h-1 w-full" />
      ) : (
        <Progress value={sent * 100} className="h-1" aria-label="Upload progress" />
      )}
    </div>
  )
}
