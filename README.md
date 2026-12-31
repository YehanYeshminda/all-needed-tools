# All Tools

Everyday tools in one web app, with more on the way:

- **Images:** image compressor, resize & convert, crop, rotate & flip, combine images, blur & hide, remove photo metadata, QR code generator, QR code reader, watermark photos, SVG to PNG, favicon maker, color picker
- **Documents:** merge PDF, split PDF, PDF to images, extract images from PDF, rotate & organize PDF, images to PDF, compress PDF, lock & unlock PDF, sign PDF, page numbers & watermark, PDF to text
- **Text:** word counter, text compare, case converter, sort & clean lines, lorem ipsum, Markdown preview
- **Developer:** JSON formatter, YAML ⇄ JSON, JWT decoder, regex tester, webhook inspector & mock API, Base64 encoder, password generator, UUID generator, hash generator, URL encoder, number bases, timestamp converter
- **Everyday:** unit converter, percentage calculator, loan calculator, date calculator, time zone converter, CSV, JSON & Excel
- **Share:** send files, one-time secret, clipboard, short links & QR

- **Backend:** Rust ([Axum](https://github.com/tokio-rs/axum)) in [`server/`](server). Files are processed in memory and never stored, except what you choose to share (below).
- **Sharing:** [Supabase](https://supabase.com) keeps shared files and secrets (the `shares` table and private `shares` bucket, from [`supabase/migrations`](supabase/migrations)) until their last opening or expiry, swept hourly. The browser encrypts them first (AES-256-GCM) and the key lives only in the link after `#`, so neither the server nor Supabase can read them. The Clipboard's rooms are Supabase Realtime channels the browser joins with the publishable key; messages are encrypted with the room key from the link the same way, and nothing is stored. The webhook inspector keeps the requests sent to `/h/{id}` in Supabase (the newest 50 per URL, for 7 days) and pings a Realtime channel so an open inspector shows each one at once. Short links (`/go/{id}`) and their daily click counts live there too.
- **Frontend:** React, TypeScript, Vite, Tailwind and [shadcn/ui](https://ui.shadcn.com) in [`web/`](web).

## Run it locally

Needs Rust and Node.js 20+.

```sh
# Terminal 1: API on http://localhost:3000
cd server
cp .env.example .env   # then add the Supabase secret key, for the Share tools
cargo run

# Terminal 2: UI on http://localhost:5173 (forwards /api to the server)
cd web
npm install
npm run dev
```

## Production

```sh
cd web && npm run build          # outputs web/dist
cd ../server && cargo run --release
```

The server serves both the API and the built UI on one port (`PORT`, default 3000). Set `STATIC_DIR` if `web/dist` lives elsewhere.

## Tests

```sh
cd server && cargo test
```

## API

| Endpoint | |
| --- | --- |
| `GET /api/health` | `{status, version, uptime_secs}`. The app polls it, and says so on every page while the server can't be reached. |
| `GET /api/config` | Upload limits, which the UI reads from here instead of keeping its own copy, and `realtime: {url, key}` for the Clipboard (null without `SUPABASE_PUBLISHABLE_KEY`). |
| `POST /api/json/format?indent=2` | Body: JSON text. |
| `POST /api/qr` | Body: `{text, format, size, ecc}`. |
| `POST /api/text/stats` | Body: text. Words, characters, sentences, paragraphs, lines, reading and speaking time. |
| `POST /api/document/preview` | Body: a .docx, .xlsx, .xlsb, .xls or .pptx file. `{kind: "document", blocks}` (headings, paragraphs with bold/italic/underline/strikethrough, numbered and bulleted lists, tables, pictures as `data:` URLs), `{kind: "spreadsheet", sheets: [{name, first_row, first_col, rows}]}` (the first 500 rows and 50 columns of up to 20 sheets) or `{kind: "slides", ratio, slides: [{background, shapes}]}` (each slide's text, pictures, tables and filled shapes, placed as percentages of the slide, with what its layout, master and theme give it). Plain data, so nothing in the file runs. |
| `POST /api/text/lines` | Body: `{text, order, unique, trim, drop_empty, ignore_case}` with `order` `keep`, `az`, `za`, `natural` (numbers by value), `length` or `reverse`. `{text, before, after}`: trimmed, blank lines and repeats dropped (the first kept), then sorted. |
| `POST /api/markdown` | Body: Markdown. `{html}`, with GitHub tables, task lists, strikethrough and footnotes. Raw HTML comes out as text and links with any scheme but `http`, `https`, `mailto` and `tel` become `#`, so the HTML is safe to show. |
| `GET /api/uuid?version=7&count=10` | `{uuids}`: version 4 (random) or 7 (time-ordered), 1–500 at a time, lowercase with hyphens. |
| `POST /api/regex` | Body: `{pattern, text, flags, replace}`, `flags` any of `imsx`. `{count, matches: [{start, end, text, groups}], names, replaced}`, the first 1,000 matches with positions in UTF-16 units (as JavaScript counts them). Rust regex syntax, so no pattern can run away. |
| `POST /api/text/case` | Body: `{text}`. `{upper, lower, title, sentence, camel, pascal, snake, kebab, constant, dot}`; the code-style cases work line by line. |
| `POST /api/hash` | Body: text or any file up to 2 GB, hashed as it arrives. `{size, md5, sha1, sha256, sha512, crc32}` in lowercase hex. |
| `POST /api/url` | Body: `{text}`. `{component, whole, decoded, decoded_plus, parts}`: percent-encoded as a value inside a link or as a whole link, decoded with `+` kept or read as a space, and for a link (encoded or not), `{protocol, username, host, port, path, query: [[name, value]], fragment}`. |
| `POST /api/time` | Body: `{input, zone}`. Reads Unix time (seconds, ms, µs or ns, by length), `now`, ISO 8601, RFC 2822, or a date and time without an offset as the time in `zone` (IANA), also as `31/12/2026 2:30 pm` (day first unless it can't be; `read_as` says which). `{read_as, unix, unix_ms, iso, rfc2822, local, local_iso, zone, offset, relative, weekday, week, day_of_year}`. |
| `POST /api/jwt` | Body: `{token, secret}`. `{header, payload, alg, times: [{claim, at, secs}], expired, early, verified}`. `verified` checks HS256/384/512 signatures with `secret`; null without one or for public-key algorithms. |
| `POST /api/yaml` | Body: JSON or YAML. `{from, result, documents}`: JSON becomes YAML, YAML becomes JSON (several documents become a list). Text starting with `{` or `[` is read as JSON. Errors carry `line` and `column`. |
| `POST /api/percent` | Body: `{of, is, change, add}`, each a pair of numbers as text. `{of, is, change, add}`: p% of n, a as a % of b, the % change from a to b, n plus p%; null where there's no answer. Here, in loans and in units, `1,250.5`, `1.250,5`, `1 250,5`, `12,5` and `250,000` all read as they look. |
| `POST /api/base` | Body: `{value, from, to}`, bases 2–36. `{bin, oct, dec, hex, other, bits}`: the number in bases 2, 8, 10, 16 and `to`. Up to 2¹²⁸ − 1, with a minus, spaces, `_` and 0x/0o/0b allowed. |
| `POST /api/lorem` | Body: `{count, unit, classic, html}`, `unit` `paragraphs`, `sentences` or `words`. `{text, words}`: placeholder Latin, optionally starting "Lorem ipsum dolor sit amet" and in `<p>` tags. |
| `POST /api/loan` | Body: `{amount, rate, years, extra}` as text, `rate` yearly in %. `{payment, monthly, interest, total, months, saved_months, years: [{year, principal, interest, balance}]}`, interest charged monthly. |
| `POST /api/units` | Body: `{kind, unit, value}`. `{kinds: [{id, name}], units: [{id, name, value}]}`: the value in every unit of its kind (length, weight, temperature, volume, area, speed, data, time). |
| `POST /api/dates/between` | Body: `{from, to, include_end}` as YYYY-MM-DD. `{days, years, months, days_part, weeks, weeks_days, business_days, weekend_days, hours, minutes, from_weekday, to_weekday}`. |
| `POST /api/dates/add` | Body: `{from, amount, unit}` with `unit` `days`, `weeks`, `months`, `years` or `business_days`; a negative `amount` goes back. `{date, weekday, week, day_of_year, from_today}`. |
| `GET /api/timezones` | `{zones: [{name, offset}]}`: every IANA time zone and its UTC offset now. |
| `POST /api/timezones` | Body: `{date, time, from, zones}`. `{rows: [{zone, city, date, time, weekday, offset, abbreviation, shift, hours}]}`, `from` first; `hours` is the time there at each hour of the `from` day, as `[HH:MM, day shift]`. Daylight saving follows the date. |
| `POST /api/table?to=preview&sheet=0&header=true&delimiter=,` | Body: CSV or TSV text (separator found by looking; UTF-8, UTF-16 or Windows-1252, which Excel writes), JSON (a list of objects or of lists), or an .xlsx or .xls file. `to=preview` gives `{kind, sheets, delimiter, columns, total_rows, rows}` with the first 200 rows; `json`, `csv` or `xlsx` give the whole table as that file. |
| `POST /api/text/diff` | Body: `{before, after, ignore_case, ignore_whitespace}`. `{lines: [{kind: same/removed/added, old, new, parts: [[text, changed], …]}, …], same, removed, added}`: a line-by-line comparison, with the changed words of edited lines marked. |
| `POST /api/base64/encode?url_safe=true` | Body: any bytes. Add `mime=image/png` for a `data:` URL. |
| `GET /api/password?kind=password&length=20&count=6` | Random passwords (`lower`, `upper`, `digits`, `symbols`, `avoid_look_alikes`) or, with `kind=passphrase`, words from the [EFF long word list](https://www.eff.org/dice) (CC BY 3.0; `words`, `separator`, `capitalize`, `number`). `{passwords, bits}`; never cached or stored. |
| `POST /api/base64/decode` | Body: Base64 (either alphabet, padding optional) or a `data:` URL. Responds with the bytes, typed by what they are (pictures, PDFs, Office files, archives, audio, video and more, by their first bytes; the `data:` URL's type for text like CSV or JSON) and named `decoded.<ext>` in `Content-Disposition`. |
| `POST /api/image/compress?format=webp&quality=75&max_width=1920` | Body: the image file. PNGs come out with up to 256 colours, dithered (every colour kept at `quality=100`); WebP is lossless when that is smaller. `max_bytes=500000` instead of `quality` gives the best quality that fits in that many bytes, with fewer pixels if it takes that. |
| `POST /api/image/resize?width=800&height=600&fit=cover&format=webp` | Body: the image file. One side keeps the shape; both use `fit`: `contain`, `cover` or `stretch`. |
| `POST /api/image/edit?rotate=90&flip_h=true&crop=0,200,600,600&format=jpeg` | Body: the image file. Turns clockwise, then mirrors (`flip_h`, `flip_v`), then crops to `x,y,width,height` of the turned image. |
| `POST /api/image/metadata` | Body: a JPEG, PNG or WebP. `{found, fields, location, exif_fields, size, cleaned_size}`: the metadata it carries (camera, date, GPS position as `[lat, lon]`). |
| `POST /api/image/strip` | Body: a JPEG, PNG or WebP. The same picture, bytes untouched, without EXIF, XMP, IPTC, comments or text chunks; keeps the colour profile and orientation. |
| `POST /api/image/qr-read` | Body: an image. `{width, height, codes: [{text, corners: [[x, y] ×4]}]}` for each QR code found. |
| `POST /api/image/palette?count=6` | Body: an image. `{colors: [{hex, share}]}`: its main colours, most used first. |
| `POST /api/image/favicon?padding=0.1&background=%23ffffff&shape=rounded` | Body: a logo. A ZIP of favicon.ico (16, 32, 48), PNGs at 16, 32, 180 (Apple), 192 and 512, and site.webmanifest. `shape` is `square`, `rounded` or `circle`; no `background` keeps it see-through. |
| `POST /api/image/watermark?text=©%20Ann&place=bottom-right&size=0.3&opacity=0.6&color=%23ffffff` | Multipart: `files` (up to 20 photos) and an optional `logo` to use instead of text. `place` is a corner, an edge, `center` or `tile`; `size` is the mark's share of the photo's width. One photo comes back as an image in its own format, several as a ZIP, photos with the same name numbered. |
| `POST /api/image/blur?boxes=10,20,300,40;0,0,50,50&style=pixelate&strength=30` | Body: the image. Each `x,y,width,height` box (up to 100) is pixelated, blurred or blacked out (`style`); `strength` 1–100 sets the squares' size or the blur. Same format back, without metadata. |
| `POST /api/image/svg?width=1024&background=%23ffffff&format=png` | Body: an SVG. It drawn as a PNG (default), JPG or WebP at that width (its own size without one). Only embedded `data:` pictures are drawn: it never opens files or links. |
| `POST /api/image/combine?layout=grid&columns=2&gap=16&background=%23ffffff` | Multipart: `files` (2–20 pictures), in order. `layout` is `row` (all as tall as the shortest), `column` or `grid` (as wide as the narrowest); none is enlarged. No `background` keeps it see-through. Comes back in the first picture's format unless `format` says otherwise. |
| `POST /api/share?kind=file&views=5&hours=24` | Body: bytes encrypted in the browser (`kind` `file` or `secret`, `views` 1–100, `hours` 1, 24 or 168). `{id, expires_at}`. 503 when `SUPABASE_URL` and `SUPABASE_SECRET_KEY` aren't set. |
| `GET /api/share/{id}` | `{kind, size, views_left, expires_at}`, without using up an opening (so chat-app link previews don't). |
| `POST /api/share/{id}/open` | Uses up one opening: the encrypted bytes, with `X-Views-Left`. The last one deletes the share. |
| `POST /api/hooks` | A webhook URL for 7 days: `{id, token, expires_at}`. Send requests to `/h/{id}`; read them with the token. |
| `ANY /h/{id}` and `/h/{id}/…` | Records the request (method, path, query, headers, first 256 KB of a body up to 1 MB) and answers with what's set for the URL (at first 200 `{"ok": true}`), with CORS open to every site; a preflight (`OPTIONS`) always gets 204. 404 for an unknown or expired URL. |
| `GET /api/hooks/{id}` | With `X-Token`: `{expires_at, requests}`, the newest 50 first, bodies as text or Base64 (`body_base64`). |
| `DELETE /api/hooks/{id}/requests` | With `X-Token`: forgets them all. |
| `PUT /api/hooks/{id}/response` | With `X-Token`. Body: `{status, type, body, delay_ms}` (status 200–599, body up to 64 KB, delay up to 10 s): what the URL answers from now on, which makes it a mock API. `GET /api/hooks/{id}` returns it as `response`. |
| `POST /api/links` | Body: `{target, slug?}`, an http(s) address and an optional ending (3–40 lowercase letters, digits, hyphens). `{id, token}`: the link is `/go/{id}` (7 random characters without an ending); the token edits it. 409 if the ending is taken. |
| `POST /api/links/mine` | Body: `{links: [{id, token}]}`, up to 200. `{links: [{id, target, clicks, created_at, disabled, days}]}` for those whose token fits; `days` is the clicks on each of the last 30 days (UTC), oldest first. |
| `PATCH /api/links/{id}` | With `X-Token`. Body: `{target}`: where it goes from now on, clicks kept. `DELETE` removes it. |
| `GET /go/{id}` | 302 to the link's target (never cached, so a new target counts at once), counting the click; 404 page if there's none. Set `disabled` on a row in Supabase to stop an abused link. |
| `POST /api/pdf/merge` | Multipart form, one `files` part per PDF. |
| `POST /api/pdf/info?thumbs=1` | Body: a PDF. `{pages: [[width, height], …], thumbs: ["data:image/webp;base64,…" or null, …]}`: sizes in points, and a small picture of each page (only the first `thumbs` pages if given). |
| `POST /api/pdf/split?ranges=1-3;4-6&name=report` | Body: a PDF. One file per `;`-separated range list; one comes back as a PDF, several as a ZIP. |
| `POST /api/pdf/images?pages=1-3&format=jpeg&dpi=150&quality=85&name=report` | Body: a PDF. Each page as a JPEG, PNG or WebP at 36–600 DPI (all pages if `pages` is left out); one comes back as an image, several as a ZIP. |
| `POST /api/pdf/organize?order=3,1:90,2` | Body: a PDF. A PDF of just the listed pages, in that order, each turned clockwise by its `:degrees`. |
| `POST /api/pdf/from-images?paper=a4&margin=18` | Multipart form, one `files` part per picture (JPEG, PNG, WebP, GIF), a page each in the order sent. `paper` is `fit` (the picture's size), `a4` or `letter`; `margin` is in points. JPEGs and PNGs without transparency go in unchanged. |
| `POST /api/pdf/compress?level=balanced` | Body: a PDF. Pictures brought down to 200, 150 or 100 DPI at the size they're drawn (`light`, `balanced` or `strong`) and re-saved as JPEGs, grey ones kept grey; repeated pictures and fonts stored once, thumbnails dropped, the rest packed into object streams. The same file back if it can't be made smaller. `max_bytes=5000000` instead of `level` is as gentle as fits in that many bytes, or as small as the PDF gets. |
| `POST /api/pdf/stamp?numbers=2-&place=bottom-center&label=Page%20{n}%20of%20{total}&watermark=DRAFT` | Body: a PDF. Page numbers on the listed pages (all if empty, none if left out) and/or a watermark on every page, upright on turned pages. Also `start`, `opacity`, `span`, `diagonal`, `color`. |
| `POST /api/pdf/signature` | Body: a picture of a signature. It as a PNG trimmed to its ink, with white paper made see-through when it has no transparency of its own. |
| `POST /api/pdf/sign?pages=3&x=0.6&y=0.85&width=0.25` | Multipart: the PDF, then the signature picture. The signature (prepared as above) on each listed page, its top-left corner at `x`, `y` and its width `width`, all as shares of the page as it shows. |
| `POST /api/pdf/text` | Body: a PDF. `{pages: ["text", …]}`, in reading order with paragraphs kept; `""` for a page with no text (a scan). |
| `POST /api/pdf/lock-state` | Body: a PDF. `{state}`: `open`, `restricted` (opens without a password but limits printing, copying or editing) or `password`. |
| `POST /api/pdf/lock?print=true&copy=false&edit=false` | Body: a PDF; the password, percent-encoded, in the `X-Password` header. The PDF locked with AES-256: it asks for that password to open, and allows only what's set to `true`. |
| `POST /api/pdf/unlock` | Body: a locked PDF; its password in `X-Password` (none for one that's only restricted). The same PDF with no password or restrictions. |
| `POST /api/pdf/extract-images?pages=1-3&name=report` | Body: a PDF. The pictures on those pages (all if left out), each once: JPEG and JPEG 2000 byte for byte, the rest as PNG. One comes back as itself, several as a ZIP. |

Errors come back as `{"error": "..."}`.

## Adding a tool

1. Add an endpoint in `server/src/` and register it in `main.rs`. If it has an upload limit, add it to `/api/config` too.
2. Add a page in `web/src/tools/` and one entry in `web/src/tools.tsx`. The sidebar, tool lists and search pick it up from there. Give the entry an `accept` string if the tool opens files, so files dropped or pasted anywhere in the app, and other tools' results, are offered to it; the page receives them with `useIncomingFiles`. If it makes a file, wrap its Download button in `UseIn` (`web/src/components/use-in.tsx`) so the result can go on to another tool.

User settings (accent, motion, tool defaults, pinned and recent tools) live in the browser's localStorage, in `web/src/lib/settings.ts`.
