# All Tools

Everyday tools in one web app: image compressor, QR code generator, PDF merger and JSON formatter, with more on the way.

- **Backend:** Rust ([Axum](https://github.com/tokio-rs/axum)) in [`server/`](server). Files are processed in memory and never stored.
- **Frontend:** React, TypeScript, Vite, Tailwind and [shadcn/ui](https://ui.shadcn.com) in [`web/`](web).

## Run it locally

Needs Rust and Node.js 20+.

```sh
# Terminal 1: API on http://localhost:3000
cd server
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
| `GET /api/health` | `{status, version, uptime_secs}`. The sidebar's status light polls it. |
| `GET /api/config` | Upload limits. The UI reads them from here instead of keeping its own copy. |
| `POST /api/json/format?indent=2` | Body: JSON text. |
| `POST /api/qr` | Body: `{text, format, size, ecc}`. |
| `POST /api/image/compress?format=webp&quality=75&max_width=1920` | Body: the image file. |
| `POST /api/pdf/merge` | Multipart form, one `files` part per PDF. |

Errors come back as `{"error": "..."}`.

## Adding a tool

1. Add an endpoint in `server/src/` and register it in `main.rs`. If it has an upload limit, add it to `/api/config` too.
2. Add a page in `web/src/tools/` and one entry in `web/src/tools.tsx`. The Tools menu, search and home page pick it up from there. Give the entry an `accept` string if the tool opens files, so files dropped anywhere in the app are offered to it; the page receives them with `useIncomingFiles`.

User settings (accent, motion, tool defaults, pinned and recent tools) live in the browser's localStorage, in `web/src/lib/settings.ts`.
