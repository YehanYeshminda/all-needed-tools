import { useEffect, useRef, useState } from 'react'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

// Thousands, not 1,024s: "under 1 MB" then fits whichever of the two an upload form means.
const UNITS = { KB: 1000, MB: 1_000_000 }
type Unit = keyof typeof UNITS

const read = (bytes: number): { text: string; unit: Unit } => (bytes < UNITS.MB ? { text: String(bytes / UNITS.KB), unit: 'KB' } : { text: String(bytes / UNITS.MB), unit: 'MB' })
/** A limit as it was typed: "500 KB", "2.5 MB". */
export const limitName = (bytes: number) => Object.values(read(bytes)).join(' ')

/** The size a file has to stay under, typed in KB or MB. Passed on once typing stops for a moment. */
export function SizeLimit({ value, onChange }: { value: number; onChange: (bytes: number) => void }) {
  // `of` is the limit this text stands for. When the limit is another one (another image's), that shows instead.
  const [typed, setTyped] = useState({ ...read(value), of: value })
  const { text, unit } = typed.of === value ? typed : read(value)
  const bytesOf = (text: string, unit: Unit) => Math.round(Number(text.trim().replace(',', '.')) * UNITS[unit])
  const ok = bytesOf(text, unit) >= 1000

  const pass = useRef(onChange)
  useEffect(() => {
    pass.current = onChange
  })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [value])

  function type(text: string, unit: Unit) {
    clearTimeout(timer.current)
    setTyped({ text, unit, of: value })
    const bytes = bytesOf(text, unit)
    if (!(bytes >= 1000) || bytes === value) return
    timer.current = setTimeout(() => {
      setTyped({ text, unit, of: bytes })
      pass.current(bytes)
    }, 600)
  }

  return (
    <div className="flex items-center gap-2">
      <Input inputMode="decimal" autoComplete="off" aria-label="Stay under" aria-invalid={!ok} value={text} onChange={(e) => type(e.target.value, unit)} className="h-8 flex-1 tabular-nums" />
      <ToggleGroup type="single" variant="outline" spacing={0} size="sm" value={unit} onValueChange={(v) => v && type(text, v as Unit)} aria-label="Unit">
        <ToggleGroupItem value="KB">KB</ToggleGroupItem>
        <ToggleGroupItem value="MB">MB</ToggleGroupItem>
      </ToggleGroup>
    </div>
  )
}
