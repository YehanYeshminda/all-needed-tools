//! Webhook inspector: /h/{id} (and any path under it) records every request sent to it in Supabase, and pings the
//! Realtime channel `hook:{id}` so an open inspector fetches it at once. Seeing the requests takes the token that only
//! the browser which made the URL holds; the URL alone (which you hand to other services) can only send.

use std::collections::HashMap;

use axum::{
    Json,
    body::Bytes,
    extract::Path,
    http::{HeaderMap, HeaderValue, Method, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::supabase::{Error, err, new_id, supabase, upstream, valid_id};

/// Largest body taken; the first STORED_BODY bytes of it are kept.
pub const MAX_BODY: usize = 1024 * 1024;
const STORED_BODY: usize = 256 * 1024;
/// Requests kept per URL, newest first.
const KEEP: i64 = 50;
/// New requests are turned away once stored bodies reach this, well under the free plan's 500 MB database.
const TOTAL_CAP: i64 = 200 * 1024 * 1024;
const GONE: &str = "This webhook URL has expired, or it doesn't exist.";

fn hash(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// POST /api/hooks: a new URL for 7 days. `{id, token, expires_at}`; send requests to /h/{id}, read them with the token.
pub async fn create() -> Result<Json<Value>, Error> {
    let s = supabase()?;
    let (id, token) = (new_id(), new_id());
    let insert = s.json(reqwest::Method::POST, "/rest/v1/hooks", json!({ "id": id, "token_hash": hash(&token) })).header("Prefer", "return=representation");
    let rows = s.rows(insert).await?;
    Ok(Json(json!({ "id": id, "token": token, "expires_at": rows.first().map(|r| r["expires_at"].clone()) })))
}

/// The hook's row if it's live and `X-Token` is its token. A wrong token looks the same as no hook at all.
async fn authorize(id: &str, headers: &HeaderMap) -> Result<Value, Error> {
    let s = supabase()?;
    let token = headers.get("x-token").and_then(|t| t.to_str().ok()).unwrap_or("");
    if !valid_id(id) {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }
    let rows = s.rows(s.req(reqwest::Method::GET, &format!("/rest/v1/hooks?id=eq.{id}&expires_at=gt.now&select=token_hash,expires_at"))).await?;
    rows.into_iter().find(|r| r["token_hash"] == hash(token)).ok_or_else(|| err(StatusCode::NOT_FOUND, GONE))
}

/// GET /api/hooks/{id} with `X-Token`: `{expires_at, requests}`, the newest 50 first.
pub async fn list(Path(id): Path<String>, headers: HeaderMap) -> Result<Json<Value>, Error> {
    let hook = authorize(&id, &headers).await?;
    let s = supabase()?;
    let path = format!("/rest/v1/hook_requests?hook_id=eq.{id}&order=id.desc&limit={KEEP}&select=id,method,path,query,headers,body,body_base64,size,ip,created_at");
    let requests = s.rows(s.req(reqwest::Method::GET, &path)).await?;
    Ok(Json(json!({ "expires_at": hook["expires_at"], "requests": requests })))
}

/// DELETE /api/hooks/{id}/requests with `X-Token`: forgets them all.
pub async fn clear(Path(id): Path<String>, headers: HeaderMap) -> Result<StatusCode, Error> {
    authorize(&id, &headers).await?;
    let s = supabase()?;
    s.call(s.req(reqwest::Method::DELETE, &format!("/rest/v1/hook_requests?hook_id=eq.{id}"))).await.map_err(|_| upstream())?;
    Ok(StatusCode::NO_CONTENT)
}

/// A body as Postgres text: UTF-8 cut at a character boundary, or Base64 (true) for anything else, NUL bytes included.
fn encode_body(body: &[u8]) -> (String, bool) {
    match std::str::from_utf8(body) {
        Ok(text) if !text.contains('\0') => {
            let mut n = text.len().min(STORED_BODY);
            while !text.is_char_boundary(n) {
                n -= 1;
            }
            (text[..n].to_string(), false)
        }
        _ => (STANDARD.encode(&body[..body.len().min(STORED_BODY)]), true),
    }
}

/// ANY /h/{id} and /h/{id}/{*rest}: records the request and answers `{"ok": true}`. Browsers may call it from any site.
pub async fn capture(method: Method, Path(params): Path<HashMap<String, String>>, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
    let mut res = record(&method, &params, &uri, &headers, &body).await.unwrap_or_else(|e| e.into_response());
    let h = res.headers_mut();
    h.insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    if method == Method::OPTIONS {
        h.insert(header::ACCESS_CONTROL_ALLOW_METHODS, HeaderValue::from_static("*"));
        h.insert(header::ACCESS_CONTROL_ALLOW_HEADERS, HeaderValue::from_static("*"));
    }
    res
}

async fn record(method: &Method, params: &HashMap<String, String>, uri: &Uri, headers: &HeaderMap, body: &[u8]) -> Result<Response, Error> {
    let s = supabase()?;
    let id = params.get("id").map(String::as_str).unwrap_or("");
    if !valid_id(id) {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }
    let list: Vec<[String; 2]> = headers.iter().map(|(k, v)| [k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned()]).collect();
    // Behind a proxy the sender is the first address it lists.
    let ip = ["cf-connecting-ip", "x-forwarded-for", "x-real-ip"]
        .iter()
        .find_map(|h| headers.get(*h)?.to_str().ok()?.split(',').next().map(|v| v.trim().to_string()));
    let (text, base64) = encode_body(body);
    let args = json!({
        "p_hook": id,
        "p_method": method.as_str(),
        "p_path": format!("/{}", params.get("rest").map(String::as_str).unwrap_or("")),
        "p_query": uri.query().unwrap_or(""),
        "p_headers": list,
        "p_body": text,
        "p_base64": base64,
        "p_size": body.len(),
        "p_ip": ip,
        "p_keep": KEEP,
        "p_cap": TOTAL_CAP,
    });
    let res = s.call(s.json(reqwest::Method::POST, "/rest/v1/rpc/log_hook_request", args)).await.map_err(|e| {
        if e.contains("hooks full") { err(StatusCode::INSUFFICIENT_STORAGE, "The inspector is full right now. Try again later.") } else { upstream() }
    })?;
    if res.text().await.map_err(|_| upstream())?.trim() == "null" {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }

    // Tells an open inspector to fetch; it carries nothing, so the requests themselves only ever leave through `list`.
    let ping = json!({ "messages": [{ "topic": format!("hook:{id}"), "event": "request", "payload": {}, "private": false }] });
    tokio::spawn(async move {
        let _ = s.call(s.json(reqwest::Method::POST, "/realtime/v1/api/broadcast", ping)).await;
    });
    Ok(Json(json!({ "ok": true })).into_response())
}

#[cfg(test)]
mod tests {
    use super::{STORED_BODY, encode_body};

    #[test]
    fn bodies_become_text_or_base64() {
        assert_eq!(encode_body(br#"{"a":1}"#), (r#"{"a":1}"#.to_string(), false));
        assert_eq!(encode_body(&[0xff, 0x00]), ("/wA=".to_string(), true));
        assert!(encode_body(b"a\0b").1, "Postgres text can't hold NUL");
        // Cut short at a character boundary, never inside "é".
        let long = "é".repeat(STORED_BODY);
        let (kept, b64) = encode_body(long.as_bytes());
        assert!(!b64 && kept.len() <= STORED_BODY && kept.chars().all(|c| c == 'é'));
    }
}
