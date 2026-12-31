mod b64;
mod dev;
mod everyday;
mod hooks;
mod img;
mod imgtools;
mod json;
mod links;
mod meta;
mod office;
mod password;
mod pdf;
mod pdfedit;
mod pdfextra;
mod pdftext;
mod qr;
mod share;
mod supabase;
mod slides;
mod table;
mod text;
mod time;

use std::{sync::OnceLock, time::Instant};

use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    http::{HeaderValue, Uri, header},
    middleware::map_response,
    response::Response,
    routing::{any, delete, get, patch, post, put},
};
use serde_json::{Value, json};
use tower::Layer;
use tower_http::{
    compression::{CompressionLayer, Predicate, predicate::{NotForContentType, SizeAbove}},
    services::{ServeDir, ServeFile},
};

/// Request size limit for the tools that take text: JSON formatter, QR generator, word counter, text compare and the rest.
const BODY_LIMIT: usize = 5 * 1024 * 1024;
static STARTED: OnceLock<Instant> = OnceLock::new();

/// GET /api/health: the UI's status light polls this.
async fn health() -> Json<Value> {
    let uptime = STARTED.get().map_or(0, |t| t.elapsed().as_secs());
    Json(json!({ "status": "ok", "version": env!("CARGO_PKG_VERSION"), "uptime_secs": uptime }))
}

/// GET /api/config: limits the UI shows and checks before uploading.
/// They come from the same constants that enforce them below, so the two can't drift apart.
async fn config() -> Json<Value> {
    Json(json!({
        "limits": {
            "text_bytes": BODY_LIMIT,
            "hash_bytes": dev::MAX_HASH_BYTES,
            "table_bytes": table::MAX_BYTES,
            "base64_bytes": b64::MAX_BYTES,
            "image_bytes": img::MAX_UPLOAD_BYTES,
            "pdf_total_bytes": pdf::MAX_TOTAL_BYTES,
            "pdf_max_files": pdf::MAX_FILES,
            "pdf_max_images": pdfedit::MAX_IMAGES,
            "watermark_max_photos": imgtools::MAX_PHOTOS,
            "share_bytes": share::MAX_BYTES,
        },
        // For the browser's live Clipboard; null leaves it off.
        "realtime": supabase::realtime(),
    }))
}

/// Built files have a hash in their names, so browsers can keep them for good. Everything else, the page itself above all, is
/// checked on each visit: a page cached from before an update would ask for built files that are gone.
async fn cache(uri: Uri, mut res: Response) -> Response {
    let html = res.headers().get(header::CONTENT_TYPE).is_some_and(|t| t.as_bytes().starts_with(b"text/html"));
    let rule = if uri.path().starts_with("/assets/") && !html { "public, max-age=31536000, immutable" } else { "no-cache" };
    res.headers_mut().entry(header::CACHE_CONTROL).or_insert(HeaderValue::from_static(rule));
    res
}

#[tokio::main]
async fn main() {
    STARTED.get_or_init(Instant::now);
    dotenvy::dotenv().ok(); // SUPABASE_URL and SUPABASE_SECRET_KEY for sharing, if they're in a .env file
    tokio::spawn(supabase::sweep_forever());
    let dist = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../web/dist".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());

    // The site's own files go out compressed, about a quarter of the size. Fonts and pictures already are.
    let packs_well = SizeAbove::new(1024).and(NotForContentType::IMAGES).and(NotForContentType::const_new("font/"));

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/config", get(config))
        .route("/api/json/format", post(json::handler))
        .route("/api/qr", post(qr::handler))
        .route("/api/text/stats", post(text::stats))
        .route("/api/text/diff", post(text::diff))
        .route("/api/password", get(password::handler))
        .route("/api/text/case", post(dev::case))
        .route("/api/text/lines", post(text::lines))
        .route("/api/uuid", get(dev::uuid))
        .route("/api/regex", post(dev::regex))
        .route("/api/jwt", post(dev::jwt))
        .route("/api/yaml", post(dev::yaml))
        .route("/api/markdown", post(text::markdown))
        .route("/api/percent", post(everyday::percent))
        .route("/api/loan", post(everyday::loan))
        .route("/api/base", post(dev::base))
        .route("/api/lorem", post(text::lorem))
        .route("/api/url", post(dev::url))
        .route("/api/time", post(time::handler))
        .route("/api/units", post(everyday::units))
        .route("/api/dates/between", post(everyday::between))
        .route("/api/dates/add", post(everyday::add))
        .route("/api/timezones", get(everyday::zones).post(everyday::convert_zones))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        // Routes added after .layer() skip it, so these upload routes get only their own larger limits.
        // The hash generator reads the body as it arrives and stops at its own 2 GB limit.
        .route("/api/hash", post(dev::hash))
        .route("/api/table", post(table::handler).layer(DefaultBodyLimit::max(table::MAX_BYTES)))
        .route("/api/base64/encode", post(b64::encode).layer(DefaultBodyLimit::max(b64::MAX_BYTES)))
        .route("/api/base64/decode", post(b64::decode).layer(DefaultBodyLimit::max(b64::MAX_BYTES)))
        .route("/api/document/preview", post(office::preview).layer(DefaultBodyLimit::max(b64::MAX_BYTES)))
        .route("/api/image/compress", post(img::handler).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/resize", post(img::resize_handler).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/edit", post(img::edit_handler).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/metadata", post(meta::inspect).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/strip", post(meta::strip).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/qr-read", post(imgtools::qr_read).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/palette", post(imgtools::palette).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/favicon", post(imgtools::favicon).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/blur", post(imgtools::blur).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/svg", post(imgtools::svg).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/image/combine", post(imgtools::combine).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/image/watermark", post(imgtools::watermark).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/merge", post(pdf::handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/info", post(pdf::info).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/split", post(pdf::split_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/images", post(pdf::images_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/organize", post(pdf::organize_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/from-images", post(pdfedit::from_images).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/compress", post(pdfedit::compress_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/stamp", post(pdfedit::stamp_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/signature", post(pdfedit::signature).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/pdf/sign", post(pdfedit::sign_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/text", post(pdftext::handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/lock-state", post(pdfextra::lock_state).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/lock", post(pdfextra::lock_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/unlock", post(pdfextra::unlock_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/pdf/extract-images", post(pdfextra::extract_handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .route("/api/share", post(share::create).layer(DefaultBodyLimit::max(share::MAX_BYTES)))
        .route("/api/share/{id}", get(share::info))
        .route("/api/share/{id}/open", post(share::open))
        .route("/api/hooks", post(hooks::create))
        .route("/api/hooks/{id}", get(hooks::list))
        .route("/api/hooks/{id}/requests", delete(hooks::clear))
        .route("/api/hooks/{id}/response", put(hooks::set_response))
        .route("/api/links", post(links::create))
        .route("/api/links/mine", post(links::mine))
        .route("/api/links/{id}", patch(links::update).delete(links::remove))
        .route("/go/{id}", get(links::go))
        .route("/h/{id}", any(hooks::capture).layer(DefaultBodyLimit::max(hooks::MAX_BODY)))
        .route("/h/{id}/{*rest}", any(hooks::capture).layer(DefaultBodyLimit::max(hooks::MAX_BODY)))
        .fallback_service(CompressionLayer::new().compress_when(packs_well).layer(ServeDir::new(&dist).fallback(ServeFile::new(format!("{dist}/index.html")))))
        .layer(map_response(cache));

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.unwrap();
    println!("listening on http://localhost:{port}");
    axum::serve(listener, app).await.unwrap();
}
