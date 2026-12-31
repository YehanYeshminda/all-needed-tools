// What the tools open, as <input accept> strings. Kept out of the tools' own files so the tool list (and one tool
// borrowing another's) doesn't pull in every tool's code: each tool page loads on its own when it's opened.

export const IMAGES = 'image/jpeg,image/png,image/webp,image/gif'
/** Pictures that carry camera details (no GIF). */
export const PHOTOS = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'
export const PDFS = 'application/pdf,.pdf'
export const JSON_FILES = '.json,application/json'
export const TEXT_FILES = '.txt,.md,text/plain,text/markdown'
export const SVGS = '.svg,image/svg+xml'
export const YAML_FILES = '.yaml,.yml,.json,application/yaml,text/yaml,application/json'
export const TABLES = '.csv,.tsv,.txt,.json,.xlsx,.xls,text/csv,text/tab-separated-values,application/json,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel'

export const ANY_FILE = '*'

export const isPdf = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)

/** The image compressor's "Max width" choices, also offered as its default in Settings. */
export const WIDTHS = ['3840', '2560', '1920', '1280', '800']
