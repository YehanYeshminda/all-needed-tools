import { FileUp } from 'lucide-react'
import { NewTag } from '@/components/editorial'
import { suggestTools } from '@/components/file-drop'
import { Button } from '@/components/ui/button'
import { Link } from '@/lib/router'
import { useSettings } from '@/lib/settings'
import { isNew, tools, type Tool } from '@/tools'

/** The home page: start with a file, or with what you need to do. */
export function Home() {
  const { recent } = useSettings()
  const last = recent.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined)
  return (
    <main className="flex-1 space-y-7 p-4 md:p-8 lg:px-10">
      <section className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4 rounded-lg border bg-sidebar px-5 py-5 md:px-7 md:py-6">
        <div className="space-y-1">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.01em] text-balance">Open a file to see what you can do with it</h1>
          <p className="text-muted-foreground">You can also drop or paste one anywhere in this window. Files are worked on in memory and never kept.</p>
        </div>
        <Button size="lg" asChild>
          <label className="cursor-pointer focus-within:ring-3 focus-within:ring-ring/50">
            <FileUp />
            Open file
            <input
              type="file"
              multiple
              className="sr-only"
              onChange={(e) => {
                suggestTools([...(e.target.files ?? [])])
                e.target.value = ''
              }}
            />
          </label>
        </Button>
      </section>

      <section aria-labelledby="tasks">
        <h2 id="tasks" className="pb-2.5 text-lg font-semibold">
          What do you need to do?
        </h2>
        {last.length > 0 && <Row title="Used lately" tools={last} />}
        {rows.map((r) => (
          <Row key={r.title} title={r.title} tools={r.tools} />
        ))}
      </section>
    </main>
  )
}

/** One job and the tools that do it. */
function Row({ title, tools }: { title: string; tools: Tool[] }) {
  return (
    <div className="grid gap-x-6 gap-y-1.5 border-t py-2.5 md:grid-cols-[11rem_minmax(0,1fr)]">
      <h3 className="py-0.5 font-semibold">{title}</h3>
      <ul className="flex flex-wrap gap-x-1.5 gap-y-0.5 max-md:-ml-2">
        {tools.map((t) => (
          <li key={t.path}>
            <Link href={t.path} title={t.description} className="flex items-center gap-2 rounded-md px-2 py-0.5 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2">
              <t.icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              {t.name}
              {isNew(t) && <NewTag />}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

// What people come here to do, each with the tools that do it. A tool that does more than one job sits in each of its
// rows; one that's in no row yet lands in "Everything else", so a newly added tool never goes missing from the page.
const TASKS: { title: string; paths: string[] }[] = [
  { title: 'Make it smaller', paths: ['/image-compressor', '/compress-pdf', '/resize-image'] },
  { title: 'Change the format', paths: ['/svg-to-png', '/pdf-to-images', '/images-to-pdf', '/pdf-to-text', '/csv-json-excel', '/yaml-json', '/base64'] },
  { title: 'Combine or split', paths: ['/merge-pdf', '/split-pdf', '/combine-images', '/extract-pdf-images', '/organize-pdf'] },
  { title: 'Edit a picture', paths: ['/crop-image', '/resize-image', '/blur-image', '/watermark-image', '/color-picker'] },
  { title: 'Finish a PDF', paths: ['/sign-pdf', '/pdf-page-numbers', '/organize-pdf', '/lock-pdf'] },
  { title: 'Keep it private', paths: ['/blur-image', '/remove-photo-metadata', '/lock-pdf', '/one-time-secret', '/password-generator'] },
  { title: 'Work with text', paths: ['/word-counter', '/text-compare', '/case-converter', '/sort-lines', '/markdown-preview', '/lorem-ipsum'] },
  { title: 'Check or decode', paths: ['/json-formatter', '/jwt-decoder', '/regex-tester', '/base64', '/url-encoder', '/hash-generator', '/qr-code-reader', '/webhook-inspector'] },
  { title: 'Make something new', paths: ['/qr-code-generator', '/favicon-maker', '/password-generator', '/uuid-generator', '/lorem-ipsum', '/short-links'] },
  { title: 'Work it out', paths: ['/unit-converter', '/percentage-calculator', '/loan-calculator', '/date-calculator', '/time-zone-converter', '/number-base', '/timestamp-converter'] },
  { title: 'Send and share', paths: ['/send-files', '/one-time-secret', '/clipboard', '/short-links'] },
]

const rows = (() => {
  const placedRows = TASKS.map((r) => ({ ...r, tools: r.paths.map((p) => tools.find((t) => t.path === p)).filter((t) => t !== undefined) }))
  const placed = new Set(TASKS.flatMap((r) => r.paths))
  const rest = tools.filter((t) => !placed.has(t.path))
  return rest.length ? [...placedRows, { title: 'Everything else', paths: [], tools: rest }] : placedRows
})()
