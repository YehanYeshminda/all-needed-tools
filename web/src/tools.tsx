import { Braces, Files, ImageDown, QrCode, type LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import ImageCompressor, { ACCEPT as IMAGES } from '@/tools/image-compressor'
import JsonFormatter, { ACCEPT as JSON_FILES } from '@/tools/json-formatter'
import PdfMerger, { ACCEPT as PDFS } from '@/tools/pdf-merger'
import QrGenerator from '@/tools/qr-generator'

export const APP_NAME = 'All Tools'

// Each category has a color (see [data-cat] in index.css), used for its icons, tiles and active states.
export const categories = ['Images', 'Documents', 'Developer'] as const

export type Tool = {
  path: string
  name: string
  description: string
  icon: LucideIcon
  category: (typeof categories)[number]
  /** Extra words people might search for. */
  keywords: string
  /** Files this tool opens, as an <input accept> string. Files dropped anywhere in the app are offered to matching tools. */
  accept?: string
  page: ComponentType
}

// The single list the sidebar, search, home page and routing all read from.
export const tools: Tool[] = [
  {
    path: '/image-compressor',
    name: 'Image compressor',
    description: 'Shrink JPEG, PNG and WebP files without visible quality loss.',
    icon: ImageDown,
    category: 'Images',
    keywords: 'compress optimize shrink reduce resize jpg jpeg png webp photo batch zip',
    accept: IMAGES,
    page: ImageCompressor,
  },
  {
    path: '/qr-code-generator',
    name: 'QR code generator',
    description: 'Turn any link or text into a QR code you can download as PNG or SVG.',
    icon: QrCode,
    category: 'Images',
    keywords: 'qr barcode link url',
    page: QrGenerator,
  },
  {
    path: '/merge-pdf',
    name: 'Merge PDF',
    description: 'Combine several PDFs into one file, in the order you choose.',
    icon: Files,
    category: 'Documents',
    keywords: 'pdf combine join merge append documents',
    accept: PDFS,
    page: PdfMerger,
  },
  {
    path: '/json-formatter',
    name: 'JSON formatter',
    description: 'Format, validate and minify JSON, with exact error locations.',
    icon: Braces,
    category: 'Developer',
    keywords: 'json beautify prettify validate minify lint',
    accept: JSON_FILES,
    page: JsonFormatter,
  },
]

export const toolsByCategory = categories
  .map((category) => ({ category, tools: tools.filter((t) => t.category === category) }))
  .filter((g) => g.tools.length > 0)
