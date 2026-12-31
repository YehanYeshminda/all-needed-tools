import { Check, Copy, Download, Eraser, FileUp, Sparkles } from 'lucide-react'
import { type MouseEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import { dropping, Head, useFitScreen, workbench } from '@/components/editorial'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useAnswer, useLimits } from '@/lib/api'
import { copyText } from '@/lib/feedback'
import { readText } from '@/lib/files'
import { accepts, useDropTarget, useIncomingFiles } from '@/lib/incoming-files'
import { cn, formatBytes } from '@/lib/utils'
import { TEXT_FILES as ACCEPT } from '@/lib/formats'

const EXAMPLE = `# Trip notes

Leaving **Friday at 7**, back *Sunday*. ~~Hotel~~ Cabin booked.

## To pack

- [x] Boots
- [ ] Rain jacket
- [ ] Charger

## Costs

| What    | Who  | Cost |
| ------- | ---- | ---: |
| Cabin   | Sam  | 240  |
| Fuel    | Alex |  60  |

> Check the road is open before leaving.[^1]

\`\`\`
gate code: 4417
\`\`\`

[Map of the area](https://www.openstreetmap.org)

[^1]: The pass shuts after snow.
`

type View = 'preview' | 'html'

export default function MarkdownPreview() {
  const limits = useLimits()
  const [text, setText] = useState('')
  const [name, setName] = useState('') // the file it came from, if it did
  const [view, setView] = useState<View>('preview')
  const [copied, setCopied] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useFitScreen(root, !!text)
  const { data, error } = useAnswer<{ html: string }>('/api/markdown', text ? text : null)
  const html = text ? (data?.html ?? '') : ''

  async function open([file]: File[]) {
    if (!file || !accepts(ACCEPT, file)) return toast.error('Open a Markdown or text file, like .md or .txt.')
    if (limits && file.size > limits.text_bytes) return toast.error(`That file is ${formatBytes(file.size)}. The limit is ${formatBytes(limits.text_bytes)}.`)
    setText(await readText(file))
    setName(file.name)
  }
  useIncomingFiles(open)
  const drop = useDropTarget(open)

  function copy() {
    copyText(html).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  function save() {
    const title = name.replace(/\.[^.]+$/, '') || 'document'
    const page = `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${title.replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'))}</title>\n</head>\n<body>\n${html}</body>\n</html>\n`
    const url = URL.createObjectURL(new Blob([page], { type: 'text/html' }))
    Object.assign(document.createElement('a'), { href: url, download: `${title}.html` }).click()
    setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }
  // Links in the preview open in a new tab instead of leaving the app; ones within the page (footnotes) do nothing.
  function follow(e: MouseEvent) {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    e.preventDefault()
    const href = a.getAttribute('href') ?? ''
    if (!href.startsWith('#')) window.open(a.href, '_blank', 'noopener,noreferrer')
  }

  return (
    // Exactly a screen tall on wide screens: the Markdown beside how it looks on the left, what to do with it on the right.
    <div ref={root} {...drop.props} className={cn(workbench, drop.over && dropping)}>
      <section className="grid h-[min(85svh,44rem)] min-h-0 grid-cols-1 grid-rows-2 gap-5 lg:h-auto lg:grid-cols-2 lg:grid-rows-1">
        <div className="flex min-h-0 flex-col gap-3">
          <Head label="Markdown">
            <span className="min-w-0 truncate" title={name || undefined}>
              {name}
            </span>
            {!text && (
              <Button variant="ghost" size="xs" onClick={() => setText(EXAMPLE)}>
                <Sparkles />
                Example
              </Button>
            )}
          </Head>
          <Textarea aria-label="Markdown" placeholder={'# A heading\n\nSome **bold** and *italic* text, a [link](https://example.com), and a list:\n\n- one\n- two'} className="field-sizing-fixed min-h-0 flex-1 resize-none font-mono text-sm leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
        </div>
        <div className="flex min-h-0 flex-col gap-3">
          <Head label={view === 'preview' ? 'Preview' : 'HTML'}>
            <Button size="xs" disabled={!html} onClick={copy}>
              {copied ? <Check /> : <Copy />}
              {copied ? 'Copied' : 'Copy HTML'}
            </Button>
          </Head>
          {!html ? (
            <p className="min-h-0 flex-1 rounded-lg border border-dashed border-input/70 px-4 py-3 text-sm text-muted-foreground">How your Markdown looks appears here.</p>
          ) : view === 'preview' ? (
            <div onClick={follow} className="markdown min-h-0 flex-1 overflow-y-auto rounded-lg border bg-background px-4 py-3 md:px-6 md:py-5" dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <output className="min-h-0 flex-1 overflow-y-auto rounded-lg border bg-background px-3 py-2 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap">{html}</output>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
      </section>

      <aside className="flex min-h-0 flex-col gap-5 lg:overflow-y-auto">
        <section className="space-y-3">
          <Head label="Show" />
          <ToggleGroup type="single" variant="outline" spacing={0} className="w-full" value={view} onValueChange={(v) => v && setView(v as View)} aria-label="Show">
            <ToggleGroupItem value="preview" className="flex-1">Preview</ToggleGroupItem>
            <ToggleGroupItem value="html" className="flex-1">HTML code</ToggleGroupItem>
          </ToggleGroup>
          <Button variant="outline" className="w-full" disabled={!html} onClick={save}>
            <Download />
            Download .html
          </Button>
        </section>
        <section className="space-y-2 text-xs text-muted-foreground">
          <Head label="Works with" />
          <p>Headings, bold, italic, links, pictures, lists, quotes and code, plus GitHub’s tables, task lists, strikethrough and footnotes.</p>
          <p>HTML typed into the Markdown shows as text, and links that would run a script are taken out, so it’s safe to preview anything.</p>
        </section>

        <div className="mt-auto grid grid-cols-2 gap-2">
          <Button variant="outline" asChild>
            <label className="relative cursor-pointer">
              <FileUp />
              Open file
              <input
                type="file"
                accept={ACCEPT}
                className="sr-only"
                onChange={(e) => {
                  open([...(e.target.files ?? [])])
                  e.target.value = ''
                }}
              />
            </label>
          </Button>
          <Button variant="outline" disabled={!text} onClick={() => (setText(''), setName(''))}>
            <Eraser />
            Clear
          </Button>
        </div>
      </aside>
    </div>
  )
}
