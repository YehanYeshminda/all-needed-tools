import { AppWindow, ArrowDownAZ, Binary, Braces, CalendarRange, CaseSensitive, Clock, Combine, Copyright, Crop, Diff, EyeOff, FileDown, FileImage, FileLock, Files, FileSpreadsheet, FileText, Fingerprint, Globe, HandCoins, Hash, IdCard, ImageDown, Images, ImageUp, KeyRound, Link, Link2, ListTree, LockKeyhole, MonitorSmartphone, MapPinOff, PenTool, Percent, Pilcrow, Pipette, QrCode, Regex, RotateCwSquare, Ruler, Scaling, ScanQrCode, Scissors, Send, Signature, Stamp, TextQuote, TicketCheck, Webhook, WholeWord, type LucideIcon } from 'lucide-react'
import { lazy, type ComponentType } from 'react'
import type { Limits } from '@/lib/api'
import { ANY_FILE, IMAGES, JSON_FILES, PDFS, PHOTOS, SVGS, TABLES, TEXT_FILES, YAML_FILES } from '@/lib/formats'
import { formatBytes } from '@/lib/utils'

// Each tool's page is its own download, fetched when it's first opened, so the home page doesn't carry all of them.
// `preload` fetches it early: when a link to it is pointed at, or it's picked in a search.
// Once fetched, the page renders straight away instead of sitting a turn in Suspense first, as React.lazy would.
const lazyPage = (load: () => Promise<{ default: ComponentType }>) => {
  let Page: ComponentType | undefined
  let loading: Promise<unknown> | undefined
  const preload = () =>
    (loading ??= load().then(
      (m) => void (Page = m.default),
      (e) => {
        loading = undefined // let a later try fetch it again
        throw e
      },
    ))
  const Lazy = lazy(() => preload().then(() => ({ default: Page! })))
  return Object.assign(() => (Page ? <Page /> : <Lazy />), { preload })
}
const Base64 = lazyPage(() => import('@/tools/base64'))
const BlurImage = lazyPage(() => import('@/tools/blur-image'))
const Clipboard = lazyPage(() => import('@/tools/clipboard'))
const CaseConverter = lazyPage(() => import('@/tools/case-converter'))
const ColorPicker = lazyPage(() => import('@/tools/color-picker'))
const CombineImages = lazyPage(() => import('@/tools/combine-images'))
const CompressPdf = lazyPage(() => import('@/tools/compress-pdf'))
const DateCalculator = lazyPage(() => import('@/tools/date-calculator'))
const ExtractPdfImages = lazyPage(() => import('@/tools/extract-pdf-images'))
const FaviconMaker = lazyPage(() => import('@/tools/favicon-maker'))
const HashGenerator = lazyPage(() => import('@/tools/hash-generator'))
const ImageCompressor = lazyPage(() => import('@/tools/image-compressor'))
const ImageCropper = lazyPage(() => import('@/tools/image-cropper'))
const ImageResizer = lazyPage(() => import('@/tools/image-resizer'))
const ImagesToPdf = lazyPage(() => import('@/tools/images-to-pdf'))
const JsonFormatter = lazyPage(() => import('@/tools/json-formatter'))
const JwtDecoder = lazyPage(() => import('@/tools/jwt-decoder'))
const LoanCalculator = lazyPage(() => import('@/tools/loan-calculator'))
const LockPdf = lazyPage(() => import('@/tools/lock-pdf'))
const LoremIpsum = lazyPage(() => import('@/tools/lorem-ipsum'))
const MarkdownPreview = lazyPage(() => import('@/tools/markdown-preview'))
const MetadataRemover = lazyPage(() => import('@/tools/metadata-remover'))
const NumberBase = lazyPage(() => import('@/tools/number-base'))
const PdfMerger = lazyPage(() => import('@/tools/pdf-merger'))
const OneTimeSecret = lazyPage(() => import('@/tools/one-time-secret'))
const PasswordGenerator = lazyPage(() => import('@/tools/password-generator'))
const PercentageCalculator = lazyPage(() => import('@/tools/percentage-calculator'))
const PdfOrganizer = lazyPage(() => import('@/tools/pdf-organizer'))
const PdfSplitter = lazyPage(() => import('@/tools/pdf-splitter'))
const PdfStamp = lazyPage(() => import('@/tools/pdf-stamp'))
const PdfToImages = lazyPage(() => import('@/tools/pdf-to-images'))
const PdfToText = lazyPage(() => import('@/tools/pdf-to-text'))
const QrGenerator = lazyPage(() => import('@/tools/qr-generator'))
const QrReader = lazyPage(() => import('@/tools/qr-reader'))
const RegexTester = lazyPage(() => import('@/tools/regex-tester'))
const SendFiles = lazyPage(() => import('@/tools/send-files'))
const ShortLinks = lazyPage(() => import('@/tools/short-links'))
const SignPdf = lazyPage(() => import('@/tools/sign-pdf'))
const SortLines = lazyPage(() => import('@/tools/sort-lines'))
const SvgToPng = lazyPage(() => import('@/tools/svg-to-png'))
const TableConverter = lazyPage(() => import('@/tools/table-converter'))
const TextCompare = lazyPage(() => import('@/tools/text-compare'))
const TimestampConverter = lazyPage(() => import('@/tools/timestamp-converter'))
const TimezoneConverter = lazyPage(() => import('@/tools/timezone-converter'))
const UnitConverter = lazyPage(() => import('@/tools/unit-converter'))
const UrlEncoder = lazyPage(() => import('@/tools/url-encoder'))
const UuidGenerator = lazyPage(() => import('@/tools/uuid-generator'))
const WebhookInspector = lazyPage(() => import('@/tools/webhook-inspector'))
const WatermarkImage = lazyPage(() => import('@/tools/watermark-image'))
const WordCounter = lazyPage(() => import('@/tools/word-counter'))
const YamlJson = lazyPage(() => import('@/tools/yaml-json'))

export const APP_NAME = 'All Tools'

// Each category has a color (see [data-cat] in index.css), used for its icons, tiles and active states.
export const categories = ['Images', 'Documents', 'Text', 'Developer', 'Everyday', 'Share'] as const

export type Tool = {
  path: string
  name: string
  description: string
  icon: LucideIcon
  category: (typeof categories)[number]
  /** Extra words people might search for. */
  keywords: string
  /** Files this tool opens, as an <input accept> string. Files dropped or pasted anywhere in the app, and other tools' results, are offered to matching tools. */
  accept?: string
  /** What it takes, shown in the tool lists. */
  formats: string
  /** Its upload limit in words, from the server's /api/config. */
  limit?: (l: Limits) => string
  page: ComponentType & { preload: () => Promise<unknown> }
  /** The day it was added (YYYY-MM-DD). Set it on new tools: they're marked New for two weeks after. */
  added?: string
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
    path: '/combine-images',
    name: 'Combine images',
    description: 'Put pictures side by side, one above the other, or in a grid, as one picture.',
    icon: Combine,
    category: 'Images',
    keywords: 'combine merge join stitch collage side by side stack grid before after screenshots photos together one image jpg png',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => `${l.watermark_max_photos} pictures, ${formatBytes(l.pdf_total_bytes)}`,
    page: CombineImages,
  },
  {
    path: '/blur-image',
    name: 'Blur & hide',
    description: 'Pixelate, blur or black out faces, names and numbers in a photo or screenshot before you share it.',
    icon: EyeOff,
    category: 'Images',
    keywords: 'blur pixelate censor redact hide black out face name number plate screenshot privacy mosaic obscure cover',
    accept: IMAGES,
    formats: 'JPG PNG WebP GIF',
    limit: (l) => formatBytes(l.image_bytes),
    page: BlurImage,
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
    path: '/svg-to-png',
    name: 'SVG to PNG',
    description: 'Turn an SVG into a PNG, JPG or WebP picture at any width, see-through or on a colour.',
    icon: PenTool,
    category: 'Images',
    keywords: 'svg to png jpg jpeg webp convert vector rasterize export icon logo picture size scale transparent',
    accept: SVGS,
    formats: 'SVG',
    limit: (l) => formatBytes(l.image_bytes),
    page: SvgToPng,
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
    path: '/extract-pdf-images',
    name: 'Extract images from PDF',
    description: 'Take every photo, logo and scan out of a PDF as its own file, as sharp as it was put in.',
    icon: ImageUp,
    category: 'Documents',
    keywords: 'pdf extract images pictures photos save get pull out export embedded jpg png original quality',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: ExtractPdfImages,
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
    path: '/lock-pdf',
    name: 'Lock & unlock PDF',
    description: 'Add a password a PDF asks for when it opens, or take it off one you have the password for.',
    icon: FileLock,
    category: 'Documents',
    keywords: 'pdf password protect lock unlock encrypt decrypt secure remove password restrictions aes permissions print copy',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: LockPdf,
  },
  {
    path: '/sign-pdf',
    name: 'Sign PDF',
    description: 'Draw your signature or use a picture of it, and put it on a page of a PDF.',
    icon: Signature,
    category: 'Documents',
    keywords: 'sign pdf signature e-sign esign fill draw initials autograph contract form add signature',
    accept: PDFS,
    formats: 'PDF',
    limit: (l) => formatBytes(l.pdf_total_bytes),
    page: SignPdf,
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
    path: '/sort-lines',
    name: 'Sort & clean lines',
    description: 'Sort a list A to Z or by number, and drop blank lines, repeats and stray spaces.',
    icon: ArrowDownAZ,
    category: 'Text',
    keywords: 'sort lines alphabetical order a-z z-a natural numeric reverse remove duplicates dedupe unique blank empty lines trim list',
    accept: TEXT_FILES,
    formats: 'Text, TXT',
    limit: (l) => formatBytes(l.text_bytes),
    page: SortLines,
  },
  {
    path: '/lorem-ipsum',
    name: 'Lorem ipsum',
    description: 'Placeholder text by the paragraph, sentence or word, plain or in <p> tags.',
    icon: TextQuote,
    category: 'Text',
    keywords: 'lorem ipsum placeholder dummy filler text generator latin paragraphs mockup design',
    formats: 'Settings only',
    page: LoremIpsum,
  },
  {
    path: '/markdown-preview',
    name: 'Markdown preview',
    description: 'See Markdown as it will look, with tables and task lists, and copy or save it as HTML.',
    icon: Pilcrow,
    category: 'Text',
    keywords: 'markdown md preview render html convert readme github gfm table viewer editor',
    accept: TEXT_FILES,
    formats: 'Text, MD',
    limit: (l) => formatBytes(l.text_bytes),
    page: MarkdownPreview,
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
    path: '/yaml-json',
    name: 'YAML ⇄ JSON',
    description: 'Paste YAML to get JSON, or JSON to get YAML, with the line of any mistake.',
    icon: ListTree,
    category: 'Developer',
    keywords: 'yaml yml json convert converter config kubernetes docker compose validate',
    accept: YAML_FILES,
    formats: 'YAML, JSON',
    limit: (l) => formatBytes(l.text_bytes),
    page: YamlJson,
  },
  {
    path: '/jwt-decoder',
    name: 'JWT decoder',
    description: 'See what a JSON Web Token holds and when it runs out, and check its signature with the secret.',
    icon: TicketCheck,
    category: 'Developer',
    keywords: 'jwt json web token decode decoder debugger bearer auth claims exp expiry verify signature hs256 oauth',
    formats: 'Tokens',
    page: JwtDecoder,
  },
  {
    path: '/regex-tester',
    name: 'Regex tester',
    description: 'Try a regular expression on your text, see every match and group, and replace them.',
    icon: Regex,
    category: 'Developer',
    keywords: 'regex regexp regular expression test match find replace pattern groups capture debug',
    formats: 'Text',
    limit: (l) => formatBytes(l.text_bytes),
    page: RegexTester,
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
    path: '/uuid-generator',
    name: 'UUID generator',
    description: 'Random version 4 UUIDs, or time-ordered version 7 ones for database keys, up to 100 at a time.',
    icon: IdCard,
    category: 'Developer',
    keywords: 'uuid guid generator random unique id identifier v4 v7 ulid database key',
    formats: 'Settings only',
    page: UuidGenerator,
  },
  {
    path: '/number-base',
    name: 'Number bases',
    description: 'Write a number in binary, octal, decimal, hex or any base up to 36.',
    icon: Hash,
    category: 'Developer',
    keywords: 'binary hex hexadecimal octal decimal base convert converter radix number bits 0x 0b',
    formats: 'Numbers',
    page: NumberBase,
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
    path: '/webhook-inspector',
    name: 'Webhook inspector',
    description: 'Get a URL that catches webhooks and shows each request live, and set what it answers to use it as a mock API.',
    icon: Webhook,
    category: 'Developer',
    keywords: 'webhook inspector request bin catcher endpoint test debug http post callback stripe github slack payload headers live url mock api fake response status delay stub json server',
    formats: 'HTTP requests',
    page: WebhookInspector,
    added: '2026-12-09',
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
    path: '/percentage-calculator',
    name: 'Percentage calculator',
    description: 'Work out a percent of a number, what percent one is of another, the change between two, or a number plus a percent.',
    icon: Percent,
    category: 'Everyday',
    keywords: 'percent percentage calculator increase decrease change difference discount tip tax markup share ratio',
    formats: 'Numbers',
    page: PercentageCalculator,
  },
  {
    path: '/loan-calculator',
    name: 'Loan calculator',
    description: 'See the monthly payment and total interest on a loan or mortgage, and how much paying extra saves.',
    icon: HandCoins,
    category: 'Everyday',
    keywords: 'loan mortgage calculator monthly payment emi interest amortization schedule car home repayment overpay',
    formats: 'Numbers',
    page: LoanCalculator,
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
  {
    path: '/send-files',
    name: 'Send files',
    description: 'Get a link to any file, locked in your browser first. It stops working after a set number of downloads or days.',
    icon: Send,
    category: 'Share',
    keywords: 'send share file transfer upload link download expire encrypted private large wetransfer drop',
    accept: ANY_FILE,
    formats: 'Any file',
    limit: (l) => formatBytes(l.share_bytes),
    page: SendFiles,
    added: '2026-12-09',
  },
  {
    path: '/one-time-secret',
    name: 'One-time secret',
    description: 'Send a password or key as a link that shows it once, then deletes it.',
    icon: LockKeyhole,
    category: 'Share',
    keywords: 'secret password share once burn after reading self destruct note encrypted private link api key credentials',
    formats: 'Text',
    page: OneTimeSecret,
    added: '2026-12-09',
  },
  {
    path: '/clipboard',
    name: 'Clipboard',
    description: 'Move text and files between your phone and computer. Open the same room on both, and whatever you paste on one shows up on the other.',
    icon: MonitorSmartphone,
    category: 'Share',
    keywords: 'clipboard copy paste phone computer sync between devices transfer text link airdrop send to phone room live share qr',
    formats: 'Text, any file',
    limit: (l) => `${formatBytes(l.share_bytes)} a file`,
    page: Clipboard,
    added: '2026-12-09',
  },
  {
    path: '/short-links',
    name: 'Short links & QR',
    description: 'Make a short link with a QR code, see how often it’s opened, and change where it goes any time, even after the code is printed.',
    icon: Link2,
    category: 'Share',
    keywords: 'short link url shortener shorten tiny bitly redirect qr code dynamic editable change destination clicks count analytics track custom slug vanity',
    formats: 'Web addresses',
    page: ShortLinks,
    added: '2026-12-09',
  },
]

/** Whether a tool came out in the last two weeks. */
export const isNew = (t: Tool) => !!t.added && Date.now() - Date.parse(t.added) < 14 * 86_400_000

/** Starts fetching the page of the tool at `path`, if it is one, so opening it is instant. */
export const preload = (path: string) => void tools.find((t) => t.path === path)?.page.preload().catch(() => {})

export const toolsByCategory = categories
  .map((category) => ({ category, tools: tools.filter((t) => t.category === category) }))
  .filter((g) => g.tools.length > 0)

const ordered = toolsByCategory.flatMap((g) => g.tools)
/** "01", "02"… in the order the tool lists show them. */
export const toolNumber = (t: Tool) => String(ordered.indexOf(t) + 1).padStart(2, '0')
/** What a tool takes, and its upload limit once the server has said, e.g. "PDF · up to 30 files, 50 MB". */
export const toolMeta = (t: Tool, limits: Limits | null) => `${t.formats}${t.limit && limits ? ` · up to ${t.limit(limits)}` : ''}`
