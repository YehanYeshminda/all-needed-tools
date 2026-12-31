import { Textarea } from '@/components/ui/textarea'

/** The most characters shown at once. Browsers freeze while they lay out a very long text: 5 MB of JSON took 12 seconds. */
const MOST = 100_000

/** A tool's text result, to read and copy from. Of a very long one only the start shows; Copy and Download still take it all. */
export function ResultText({ value, ...props }: { value: string; id?: string; 'aria-label': string; placeholder: string; className: string }) {
  const long = value.length > MOST
  return (
    <>
      <Textarea readOnly spellCheck={false} {...props} value={long ? value.slice(0, value.lastIndexOf('\n', MOST) + 1 || MOST) : value} />
      {long && <p className="text-sm text-muted-foreground">This is the start of {value.length.toLocaleString()} characters. Copy or download it to get them all.</p>}
    </>
  )
}
