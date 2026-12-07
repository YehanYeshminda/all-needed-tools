import { LoaderCircle } from 'lucide-react'
import { Progress } from '@/components/ui/progress'
import { cn } from '@/lib/utils'

/**
 * Upload bar that turns into a "working on it" state once the file is fully sent:
 * the bar fills, then black stripes run along it while the server does its part.
 */
export function UploadProgress({ sent, working, className }: { sent: number; working: string; className?: string }) {
  const done = sent >= 1
  return (
    <div role="status" className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2 font-mono text-xs uppercase">
        <span className="flex items-center gap-1.5">
          <LoaderCircle className="size-3 animate-spin" />
          {done ? working : 'Uploading…'}
        </span>
        {!done && <span className="tabular-nums">{Math.round(sent * 100)}%</span>}
      </div>
      {done ? (
        <div aria-hidden className="stripes h-2 w-full" />
      ) : (
        <Progress value={sent * 100} className="h-2 rounded-none" aria-label="Upload progress" />
      )}
    </div>
  )
}
