import { AppWindow, Binary, Braces, CalendarRange, CaseSensitive, Clock, Copyright, Crop, Diff, FileDown, FileImage, Files, FileSpreadsheet, FileText, Fingerprint, Globe, ImageDown, Images, KeyRound, Link, MapPinOff, Pipette, QrCode, RotateCwSquare, Ruler, Scaling, ScanQrCode, Scissors, Stamp, WholeWord, type LucideIcon } from 'lucide-react'
import type { ComponentType } from 'react'
import type { Limits } from '@/lib/api'
import { formatBytes } from '@/lib/utils'
import Base64 from '@/tools/base64'
import CaseConverter from '@/tools/case-converter'
import ColorPicker from '@/tools/color-picker'
import CompressPdf from '@/tools/compress-pdf'
import DateCalculator from '@/tools/date-calculator'
import FaviconMaker from '@/tools/favicon-maker'
import HashGenerator from '@/tools/hash-generator'
import ImageCompressor, { ACCEPT as IMAGES } from '@/tools/image-compressor'
import ImageCropper from '@/tools/image-cropper'
import ImageResizer from '@/tools/image-resizer'
import ImagesToPdf from '@/tools/images-to-pdf'
import JsonFormatter, { ACCEPT as JSON_FILES } from '@/tools/json-formatter'
import MetadataRemover, { ACCEPT as PHOTOS } from '@/tools/metadata-remover'
import PdfMerger, { ACCEPT as PDFS } from '@/tools/pdf-merger'
import PasswordGenerator from '@/tools/password-generator'
import PdfOrganizer from '@/tools/pdf-organizer'
import PdfSplitter from '@/tools/pdf-splitter'
import PdfStamp from '@/tools/pdf-stamp'
import PdfToImages from '@/tools/pdf-to-images'
import PdfToText from '@/tools/pdf-to-text'
import QrGenerator from '@/tools/qr-generator'
import QrReader from '@/tools/qr-reader'
import TableConverter, { ACCEPT as TABLES } from '@/tools/table-converter'
import TextCompare from '@/tools/text-compare'
import TimestampConverter from '@/tools/timestamp-converter'
import TimezoneConverter from '@/tools/timezone-converter'
import UnitConverter from '@/tools/unit-converter'
import UrlEncoder from '@/tools/url-encoder'
import WatermarkImage from '@/tools/watermark-image'
import WordCounter, { ACCEPT as TEXT_FILES } from '@/tools/word-counter'

export const APP_NAME = 'All Tools'

// Each category has a color (see [data-cat] in index.css), used for its icons, tiles and active states.
export const categories = ['Images', 'Documents', 'Text', 'Developer', 'Everyday'] as const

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
  /** What it takes, shown in the tool lists. */
  formats: string
  /** Its upload limit in words, from the server's /api/config. */
  limit?: (l: Limits) => string
  page: ComponentType
}

// The single list the sidebar, tool lists, search and routing all read from.
export const tools: Tool[] = [
  {
    path: '/image-compressor',
    name: 'Image compressor',
    description: 'Shrink JPEG, PNG and WebP files without visible quality loss.',
    icon: ImageDown,
    category: 'Images',
    keywords: 'compress optimize shrink reduce resize jpg jpeg png webp photo batch zip',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => `${formatBytes(l.image_bytes)} each`,
    page: ImageCompressor,
  },
  {
    path: '/resize-image',
    name: 'Resize & convert',
    description: 'Set an image to an exact size, crop it to fit, or turn it into JPG, PNG or WebP.',
    icon: Scaling,
    category: 'Images',
    keywords: 'resize scale crop convert dimensions width height pixels enlarge shrink jpg jpeg png webp format change',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: ImageResizer,
  },
  {
    path: '/crop-image',
    name: 'Crop, rotate & flip',
    description: 'Crop an image freely or to a shape like 1:1 or 16:9, turn it, mirror it, and save it in any format.',
    icon: Crop,
    category: 'Images',
    keywords: 'crop cut trim rotate turn flip mirror square aspect ratio 16:9 4:3 instagram straighten jpg png webp',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: ImageCropper,
  },
  {
    path: '/remove-photo-metadata',
    name: 'Remove photo metadata',
    description: 'See where, when and with what camera a photo was taken, then download it without those details.',
    icon: MapPinOff,
    category: 'Images',
    keywords: 'exif metadata gps location geotag remove strip clean privacy photo camera date time xmp iptc',
    accept: PHOTOS,
    formats: 'JPG PNG WebP',
    limit: (l) => `${formatBytes(l.image_bytes)} each`,
    page: MetadataRemover,
  },
  {
    path: '/qr-code-generator',
    name: 'QR code generator',
    description: 'Turn any link or text into a QR code you can download as PNG or SVG.',
    icon: QrCode,
    category: 'Images',
    keywords: 'qr barcode link url',
    formats: 'Text, links',
    page: QrGenerator,
  },
  {
    path: '/qr-code-reader',
    name: 'QR code reader',
    description: 'Read the link, Wi-Fi password or text in a QR code from a photo or screenshot.',
    icon: ScanQrCode,
    category: 'Images',
    keywords: 'qr scan scanner read decode reader barcode screenshot photo wifi password link camera',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: QrReader,
  },
  {
    path: '/watermark-image',
    name: 'Watermark photos',
    description: 'Put your name, a © line or your logo on photos, in a corner or repeated all over.',
    icon: Copyright,
    category: 'Images',
    keywords: 'watermark copyright logo text stamp photo image protect brand overlay batch tile sign name',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => `${l.watermark_max_photos} photos, ${formatBytes(l.pdf_total_bytes)}`,
    page: WatermarkImage,
  },
  {
    path: '/favicon-maker',
    name: 'Favicon maker',
    description: 'Turn a logo into every website icon: favicon.ico, Apple and Android icons, and the HTML to add them.',
    icon: AppWindow,
    category: 'Images',
    keywords: 'favicon icon ico website browser tab apple touch icon android manifest logo png generator',
    accept: IMAGES,
    formats: 'PNG JPG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: FaviconMaker,
  },
  {
    path: '/color-picker',
    name: 'Color picker',
    description: 'Pick colours from a picture or the screen, see its main colours, and copy them as HEX, RGB, HSL or CMYK.',
    icon: Pipette,
    category: 'Images',
    keywords: 'color colour picker eyedropper hex rgb hsl cmyk palette convert code image contrast pick',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: ColorPicker,
  },
  {
    path: '/merge-pdf',
    name: 'Merge PDF',
    description: 'Combine several PDFs into one file, in the order you choose.',
    icon: Files,
    category: 'Documents',
    keywords: 'pdf combine join merge append documents',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => `${l.pdf_max_files} files, ${formatBytes(l.pdf_total_bytes)}`,
    page: PdfMerger,
  },
  {
    path: '/split-pdf',
    name: 'Split PDF',
    description: 'Pull pages out of a PDF, or split it into several files.',
    icon: Scissors,
    category: 'Documents',
    keywords: 'pdf split extract pages separate divide cut remove',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: PdfSplitter,
  },
  {
    path: '/pdf-to-images',
    name: 'PDF to images',
    description: 'Turn PDF pages into JPG, PNG or WebP images, at screen or print resolution.',
    icon: FileImage,
    category: 'Documents',
    keywords: 'pdf to jpg jpeg png webp image picture convert export pages render dpi',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: PdfToImages,
  },
  {
    path: '/organize-pdf',
    name: 'Rotate & organize PDF',
    description: 'Turn pages the right way up, take some out and drag the rest into a new order.',
    icon: RotateCwSquare,
    category: 'Documents',
    keywords: 'pdf rotate turn reorder rearrange sort organize delete remove pages upside down sideways',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: PdfOrganizer,
  },
  {
    path: '/images-to-pdf',
    name: 'Images to PDF',
    description: 'Turn photos, scans or screenshots into one PDF, a page each, in the order you choose.',
    icon: Images,
    category: 'Documents',
    keywords: 'jpg to pdf jpeg png webp image picture photo scan screenshot convert combine make create a4 letter',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => `${l.pdf_max_images} pictures, ${formatBytes(l.pdf_total_bytes)}`,
    page: ImagesToPdf,
  },
  {
    path: '/compress-pdf',
    name: 'Compress PDF',
    description: 'Make a PDF smaller for email or upload by shrinking the pictures inside it.',
    icon: FileDown,
    category: 'Documents',
    keywords: 'pdf compress shrink reduce smaller size optimize email upload limit mb',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: CompressPdf,
  },
  {
    path: '/pdf-page-numbers',
    name: 'Page numbers & watermark',
    description: 'Number the pages of a PDF, or stamp a word like DRAFT across every page.',
    icon: Stamp,
    category: 'Documents',
    keywords: 'pdf page numbers numbering paginate footer header watermark stamp draft confidential copy text overlay',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: PdfStamp,
  },
  {
    path: '/pdf-to-text',
    name: 'PDF to text',
    description: 'Pull the text out of a PDF, page by page, to copy or save as a .txt file.',
    icon: FileText,
    category: 'Documents',
    keywords: 'pdf to text txt extract copy words content convert read plain',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: PdfToText,
  },
  {
    path: '/word-counter',
    name: 'Word counter',
    description: 'Count words, characters, sentences and reading time as you type.',
    icon: WholeWord,
    category: 'Text',
    keywords: 'word count character letter sentence paragraph reading time essay length',
    accept: TEXT_FILES,
    formats: 'Text, TXT',
    limit: (l) => formatBytes(l.text_bytes),
    page: WordCounter,
  },
  {
    path: '/text-compare',
    name: 'Text compare',
    description: 'See every line that differs between two versions of a text, with the changed words marked.',
    icon: Diff,
    category: 'Text',
    keywords: 'compare diff difference text versions changes checker side by side document',
    accept: TEXT_FILES,
    formats: 'Text, TXT',
    limit: (l) => formatBytes(l.text_bytes),
    page: TextCompare,
  },
  {
    path: '/case-converter',
    name: 'Case converter',
    description: 'Change text to UPPER, lower, Title or Sentence case, or into names for code like camelCase and snake_case.',
    icon: CaseSensitive,
    category: 'Text',
    keywords: 'case convert uppercase lowercase capitalize title sentence camel pascal snake kebab constant caps letters',
    accept: TEXT_FILES,
    formats: 'Text, TXT',
    limit: (l) => formatBytes(l.text_bytes),
    page: CaseConverter,
  },
  {
    path: '/json-formatter',
    name: 'JSON formatter',
    description: 'Format, validate and minify JSON, with exact error locations.',
    icon: Braces,
    category: 'Developer',
    keywords: 'json beautify prettify validate minify lint',
    accept: JSON_FILES,
    formats: 'JSON',
    limit: (l) => formatBytes(l.text_bytes),
    page: JsonFormatter,
  },
  {
    path: '/base64',
    name: 'Base64 encoder',
    description: 'Turn text or files into Base64 and back, and see what Base64 holds: a picture, a PDF, any attachment.',
    icon: Binary,
    category: 'Developer',
    keywords: 'base64 encode decode data url uri binary b64 attachment pdf image file viewer',
    formats: 'Text, any file',
    limit: (l) => formatBytes(l.base64_bytes),
    page: Base64,
  },
  {
    path: '/password-generator',
    name: 'Password generator',
    description: 'Strong random passwords, or passphrases of random words that are easier to remember.',
    icon: KeyRound,
    category: 'Developer',
    keywords: 'password passphrase generator random secure strong diceware eff words pin secret',
    formats: 'Settings only',
    page: PasswordGenerator,
  },
  {
    path: '/hash-generator',
    name: 'Hash generator',
    description: 'Get the SHA-256, MD5 and other checksums of text or a file, and check a download against the one published.',
    icon: Fingerprint,
    category: 'Developer',
    keywords: 'hash checksum sha256 sha-256 sha512 sha1 md5 crc32 digest verify download file integrity',
    formats: 'Text, any file',
    limit: (l) => formatBytes(l.hash_bytes),
    page: HashGenerator,
  },
  {
    path: '/url-encoder',
    name: 'URL encoder',
    description: 'Encode text for a link (spaces to %20) or decode it back, and see a link taken apart.',
    icon: Link,
    category: 'Developer',
    keywords: 'url encode decode percent escape uri link query string parameters %20 parse',
    formats: 'Text, links',
    page: UrlEncoder,
  },
  {
    path: '/timestamp-converter',
    name: 'Timestamp converter',
    description: 'Turn a Unix timestamp into a date and back, in seconds or milliseconds, UTC or your time.',
    icon: Clock,
    category: 'Developer',
    keywords: 'unix timestamp epoch time date convert seconds milliseconds iso 8601 utc rfc 2822 now',
    formats: 'Numbers, dates',
    page: TimestampConverter,
  },
  {
    path: '/unit-converter',
    name: 'Unit converter',
    description: 'Convert length, weight, temperature, volume, area, speed, data and time between metric, US and UK units.',
    icon: Ruler,
    category: 'Everyday',
    keywords: 'unit convert conversion metric imperial km miles kg lbs pounds celsius fahrenheit cups litres gallons inches cm feet mph mb gb',
    formats: 'Numbers',
    page: UnitConverter,
  },
  {
    path: '/date-calculator',
    name: 'Date calculator',
    description: 'Count the days, weeks or weekdays between two dates, or find the date a number of days or months from another.',
    icon: CalendarRange,
    category: 'Everyday',
    keywords: 'date calculator days between count difference duration age add subtract weeks months years business working weekdays deadline countdown',
    formats: 'Dates',
    page: DateCalculator,
  },
  {
    path: '/time-zone-converter',
    name: 'Time zone converter',
    description: 'See a time in cities around the world at once, and find hours that suit everyone for a call.',
    icon: Globe,
    category: 'Everyday',
    keywords: 'time zone converter world clock meeting planner utc gmt est pst ist city country call daylight saving',
    formats: 'Times, places',
    page: TimezoneConverter,
  },
  {
    path: '/csv-json-excel',
    name: 'CSV, JSON & Excel',
    description: 'Turn a CSV into JSON or an Excel file, or the other way round, checking the table on the way.',
    icon: FileSpreadsheet,
    category: 'Everyday',
    keywords: 'csv json excel xlsx xls tsv convert spreadsheet table export import comma separated semicolon sheet data',
    accept: TABLES,
    formats: 'CSV TSV JSON XLSX XLS',
    limit: (l) => formatBytes(l.table_bytes),
    page: TableConverter,
  },
]

export const toolsByCategory = categories
  .map((category) => ({ category, tools: tools.filter((t) => t.category === category) }))
  .filter((g) => g.tools.length > 0)

const ordered = toolsByCategory.flatMap((g) => g.tools)
/** "01", "02"… in the order the tool lists show them. */
export const toolNumber = (t: Tool) => String(ordered.indexOf(t) + 1).padStart(2, '0')
/** What a tool takes, and its upload limit once the server has said, e.g. "PDF · up to 30 files, 50 MB". */
export const toolMeta = (t: Tool, limits: Limits | null) => `${t.formats}${t.limit && limits ? ` · up to ${t.limit(limits)}` : ''}`
