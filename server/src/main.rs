mod img;
mod json;
mod pdf;
mod qr;

use std::{sync::OnceLock, time::Instant};

use axum::{
    Json, Router,
    extract::DefaultBodyLimit,
    routing::{get, post},
};
use serde_json::{Value, json};
use tower_http::services::{ServeDir, ServeFile};

/// Request size limit for the JSON formatter and QR generator.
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
            "json_bytes": BODY_LIMIT,
            "image_bytes": img::MAX_UPLOAD_BYTES,
            "pdf_total_bytes": pdf::MAX_TOTAL_BYTES,
            "pdf_max_files": pdf::MAX_FILES,
        }
    }))
}

#[tokio::main]
async fn main() {
    STARTED.get_or_init(Instant::now);
    let dist = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../web/dist".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/config", get(config))
        .route("/api/json/format", post(json::handler))
        .route("/api/qr", post(qr::handler))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        // Routes added after .layer() skip it, so these upload routes get only their own larger limits.
        .route("/api/image/compress", post(img::handler).layer(DefaultBodyLimit::max(img::MAX_UPLOAD_BYTES)))
        .route("/api/pdf/merge", post(pdf::handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .fallback_service(ServeDir::new(&dist).fallback(ServeFile::new(format!("{dist}/index.html"))));

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.unwrap();
    println!("listening on http://localhost:{port}");
    axum::serve(listener, app).await.unwrap();
}
