//! Files and secrets shared by link, kept in Supabase (the `shares` table and the private `shares` bucket). The browser
//! encrypts them before upload and keeps the key in the link's #fragment, which browsers never send, so this server and
//! Supabase only ever hold ciphertext and its size.

use axum::{
    Json,
    body::Bytes,
    extract::{Path, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::supabase::{Error, Supabase, err, new_id, supabase, upstream, valid_id};

/// Largest encrypted upload: Supabase's free plan takes files up to 50 MB.
pub const MAX_BYTES: usize = 50 * 1024 * 1024;
/// New shares are turned away once live ones reach this, leaving room under the free plan's 1 GB of storage.
const TOTAL_CAP: usize = 900 * 1024 * 1024;
const BUCKET: &str = "shares";
const GONE: &str = "This link has expired, or it has been opened as many times as it allows.";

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
        tokio::spawn(async move { remove(s, &[id]).await });
    }
    Ok(([(header::CONTENT_TYPE, "application/octet-stream".to_string()), (header::HeaderName::from_static("x-views-left"), left.to_string())], bytes).into_response())
}

/// Deletes shares past their expiry (called hourly).
pub async fn sweep(s: &Supabase) {
    let Ok(rows) = s.rows(s.req(Method::GET, "/rest/v1/shares?expires_at=lt.now&select=id&limit=500")).await else { return };
    let ids: Vec<String> = rows.iter().filter_map(|r| r["id"].as_str().map(String::from)).collect();
    if !ids.is_empty() {
        remove(s, &ids).await;
    }
}

/// Object first, then the row: a row left without its object is swept at expiry, an object without its row never would be.
async fn remove(s: &Supabase, ids: &[String]) {
    let objects = s.json(Method::DELETE, &format!("/storage/v1/object/{BUCKET}"), json!({ "prefixes": ids }));
    if s.call(objects).await.is_ok() {
        let _ = s.call(s.req(Method::DELETE, &format!("/rest/v1/shares?id=in.({})", ids.join(",")))).await;
    }
}
