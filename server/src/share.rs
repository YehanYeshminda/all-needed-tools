//! Files and secrets shared by link, kept in Supabase (the `shares` table and the private `shares` bucket). The browser
//! encrypts them before upload and keeps the key in the link's #fragment, which browsers never send, so this server and
//! Supabase only ever hold ciphertext and its size.

use std::{sync::OnceLock, time::Duration};

use axum::{
    Json,
    body::Bytes,
    extract::{Path, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

/// Largest encrypted upload: Supabase's free plan takes files up to 50 MB.
pub const MAX_BYTES: usize = 50 * 1024 * 1024;
/// New shares are turned away once live ones reach this, leaving room under the free plan's 1 GB of storage.
const TOTAL_CAP: usize = 900 * 1024 * 1024;
const BUCKET: &str = "shares";
const GONE: &str = "This link has expired, or it has been opened as many times as it allows.";

type Error = (StatusCode, Json<Value>);
fn err(status: StatusCode, msg: &str) -> Error {
    (status, Json(json!({ "error": msg })))
}
fn upstream() -> Error {
    err(StatusCode::BAD_GATEWAY, "Couldn't reach storage. Try again.")
}

struct Supabase {
    url: String,
    key: String,
    http: reqwest::Client,
}

/// From SUPABASE_URL and SUPABASE_SECRET_KEY (or a .env file). Without them sharing is off and says so.
fn supabase() -> Result<&'static Supabase, Error> {
    static S: OnceLock<Option<Supabase>> = OnceLock::new();
    S.get_or_init(|| {
        let url = std::env::var("SUPABASE_URL").ok()?.trim_end_matches('/').to_string();
        let key = std::env::var("SUPABASE_SECRET_KEY").ok().filter(|k| !k.is_empty())?;
        let http = reqwest::Client::builder().timeout(Duration::from_secs(120)).build().ok()?;
        Some(Supabase { url, key, http })
    })
    .as_ref()
    .ok_or_else(|| err(StatusCode::SERVICE_UNAVAILABLE, "Sharing isn't set up on this server."))
}

/// `{url, key}` for the browser to reach Supabase Realtime with the publishable key, which is public by design.
pub fn realtime() -> Value {
    match (std::env::var("SUPABASE_URL"), std::env::var("SUPABASE_PUBLISHABLE_KEY")) {
        (Ok(url), Ok(key)) if !key.is_empty() => json!({ "url": url.trim_end_matches('/'), "key": key }),
        _ => Value::Null,
    }
}

impl Supabase {
    fn req(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        let r = self.http.request(method, format!("{}{path}", self.url)).header("apikey", &self.key);
        // Legacy service_role keys are JWTs and go in Authorization too; the newer sb_secret_ keys must not.
        if self.key.starts_with("eyJ") { r.bearer_auth(&self.key) } else { r }
    }

    fn json(&self, method: Method, path: &str, body: Value) -> reqwest::RequestBuilder {
        self.req(method, path).header(header::CONTENT_TYPE, "application/json").body(body.to_string())
    }

    /// Sends, and turns a failed answer into its text (logged here, since the user only sees a general message).
    async fn call(&self, rb: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        let res = rb.send().await.map_err(|e| e.to_string())?;
        if res.status().is_success() {
            return Ok(res);
        }
        let msg = format!("{}: {}", res.status(), res.text().await.unwrap_or_default());
        eprintln!("supabase {msg}");
        Err(msg)
    }

    async fn rows(&self, rb: reqwest::RequestBuilder) -> Result<Vec<Value>, Error> {
        let text = self.call(rb).await.map_err(|_| upstream())?.text().await.map_err(|_| upstream())?;
        serde_json::from_str(&text).map_err(|_| upstream())
    }

    /// Object first, then the row: a row left without its object is swept at expiry, an object without its row never would be.
    async fn remove(&self, ids: &[String]) {
        let objects = self.json(Method::DELETE, &format!("/storage/v1/object/{BUCKET}"), json!({ "prefixes": ids }));
        if self.call(objects).await.is_ok() {
            let _ = self.call(self.req(Method::DELETE, &format!("/rest/v1/shares?id=in.({})", ids.join(",")))).await;
        }
    }
}

/// 128 random bits, as 22 URL-safe characters.
fn new_id() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 16]>())
}

/// Checked before an id goes into any URL or filter.
fn valid_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

#[derive(Deserialize)]
pub struct NewShare {
    kind: String,
    views: Option<i32>,
    hours: Option<i32>,
}

/// POST /api/share?kind=file&views=1&hours=24. Body: the encrypted bytes. `{id, expires_at}`.
pub async fn create(Query(p): Query<NewShare>, body: Bytes) -> Result<Json<Value>, Error> {
    let s = supabase()?;
    let (views, hours) = (p.views.unwrap_or(1), p.hours.unwrap_or(24));
    if !matches!(p.kind.as_str(), "file" | "secret") || !(1..=100).contains(&views) || ![1, 24, 168].contains(&hours) {
        return Err(err(StatusCode::BAD_REQUEST, "kind is file or secret, views 1–100, hours 1, 24 or 168."));
    }
    // AES-GCM output is at least its 12-byte IV and 16-byte tag; anything shorter wasn't encrypted by the app.
    if body.len() < 28 {
        return Err(err(StatusCode::BAD_REQUEST, "Nothing to share."));
    }

    let id = new_id();
    let args = json!({ "p_id": id, "p_kind": p.kind, "p_size": body.len(), "p_views": views, "p_hours": hours, "p_cap": TOTAL_CAP });
    let res = s.call(s.json(Method::POST, "/rest/v1/rpc/create_share", args)).await.map_err(|e| {
        if e.contains("shares full") {
            err(StatusCode::INSUFFICIENT_STORAGE, "Too much is being shared right now. Try again later, or send something smaller.")
        } else {
            upstream()
        }
    })?;
    let expires: Value = serde_json::from_str(&res.text().await.map_err(|_| upstream())?).map_err(|_| upstream())?;

    let object = s.req(Method::POST, &format!("/storage/v1/object/{BUCKET}/{id}")).header(header::CONTENT_TYPE, "application/octet-stream").body(body);
    if s.call(object).await.is_err() {
        let _ = s.call(s.req(Method::DELETE, &format!("/rest/v1/shares?id=eq.{id}"))).await;
        return Err(upstream());
    }
    Ok(Json(json!({ "id": id, "expires_at": expires })))
}

/// GET /api/share/{id}: `{kind, size, views_left, expires_at}` without using up an opening, so link previews in chat apps
/// don't burn a one-time link.
pub async fn info(Path(id): Path<String>) -> Result<Json<Value>, Error> {
    let s = supabase()?;
    if !valid_id(&id) {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }
    // `now` is a timestamp Postgres reads as the current time.
    let path = format!("/rest/v1/shares?id=eq.{id}&expires_at=gt.now&select=kind,size,views,max_views,expires_at");
    let rows = s.rows(s.req(Method::GET, &path)).await?;
    let row = rows.first().filter(|r| r["views"].as_i64() < r["max_views"].as_i64()).ok_or_else(|| err(StatusCode::NOT_FOUND, GONE))?;
    let left = row["max_views"].as_i64().unwrap_or(0) - row["views"].as_i64().unwrap_or(0);
    Ok(Json(json!({ "kind": row["kind"], "size": row["size"], "views_left": left, "expires_at": row["expires_at"] })))
}

/// POST /api/share/{id}/open: uses up one opening and sends the encrypted bytes, with `X-Views-Left`. The last opening deletes it.
pub async fn open(Path(id): Path<String>) -> Result<Response, Error> {
    let s = supabase()?;
    if !valid_id(&id) {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }
    let rows = s.rows(s.json(Method::POST, "/rest/v1/rpc/claim_share", json!({ "p_id": id }))).await?;
    let row = rows.first().ok_or_else(|| err(StatusCode::NOT_FOUND, GONE))?;
    let left = row["max_views"].as_i64().unwrap_or(0) - row["views"].as_i64().unwrap_or(0);

    let object = s.call(s.req(Method::GET, &format!("/storage/v1/object/authenticated/{BUCKET}/{id}"))).await.map_err(|_| upstream())?;
    let bytes = object.bytes().await.map_err(|_| upstream())?;
    if left <= 0 {
        tokio::spawn(async move { s.remove(&[id]).await });
    }
    Ok(([(header::CONTENT_TYPE, "application/octet-stream".to_string()), (header::HeaderName::from_static("x-views-left"), left.to_string())], bytes).into_response())
}

/// Every hour: deletes shares past their expiry.
pub async fn sweep_forever() {
    let Ok(s) = supabase() else { return };
    let mut tick = tokio::time::interval(Duration::from_secs(3600));
    loop {
        tick.tick().await;
        let Ok(rows) = s.rows(s.req(Method::GET, "/rest/v1/shares?expires_at=lt.now&select=id&limit=500")).await else { continue };
        let ids: Vec<String> = rows.iter().filter_map(|r| r["id"].as_str().map(String::from)).collect();
        if !ids.is_empty() {
            s.remove(&ids).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{new_id, valid_id};

    #[test]
    fn ids_are_url_safe_and_checked() {
        for _ in 0..100 {
            assert!(valid_id(&new_id()));
        }
        assert!(!valid_id("short"));
        assert!(!valid_id("aaaaaaaaaaaaaaaaaaaa/."));
        assert!(!valid_id("aaaaaaaaaaaaaaaaaaaa,b"));
    }
}
