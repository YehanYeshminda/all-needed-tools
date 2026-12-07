mod img;
mod json;
mod pdf;
mod qr;

use axum::{Router, extract::DefaultBodyLimit, routing::post};
use tower_http::services::{ServeDir, ServeFile};

#[tokio::main]
async fn main() {
    let dist = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../web/dist".into());
    let port = std::env::var("PORT").unwrap_or_else(|_| "3000".into());

    let app = Router::new()
        .route("/api/json/format", post(json::handler))
        .route("/api/qr", post(qr::handler))
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        // Routes added after .layer() skip it, so these upload routes get only their own larger limits.
        .route("/api/image/compress", post(img::handler).layer(DefaultBodyLimit::max(25 * 1024 * 1024)))
        .route("/api/pdf/merge", post(pdf::handler).layer(DefaultBodyLimit::max(pdf::MAX_TOTAL_BYTES)))
        .fallback_service(ServeDir::new(&dist).fallback(ServeFile::new(format!("{dist}/index.html"))));

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{port}")).await.unwrap();
    println!("listening on http://localhost:{port}");
    axum::serve(listener, app).await.unwrap();
}
