//! Short links: /go/{id} sends people on to a target the creator can change later, so a printed QR code can point
//! somewhere new. Each opening is counted, per day. Editing takes the token only the creator's browser holds.

use axum::{
    Json,
    extract::Path,
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
};
use chrono::{Days, NaiveDate, Utc};
use rand::RngExt;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::supabase::{Error, err, hash, new_id, supabase, upstream};

const GONE: &str = "This short link doesn't exist, or you can't change it from here.";
/// Days of clicks the chart shows, today included.
const DAYS: u64 = 30;

/// Any id the database takes: a random one, or a chosen ending.
fn valid_id(id: &str) -> bool {
    (3..=40).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

/// A chosen ending: lowercase letters, digits and inner hyphens, so it reads the same said out loud.
fn valid_slug(slug: &str) -> bool {
    valid_id(slug) && !slug.starts_with('-') && !slug.ends_with('-') && slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// 7 random letters and digits: 3.5 trillion of them.
fn random_id() -> String {
    const CHARS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let mut rng = rand::rng();
    (0..7).map(|_| CHARS[rng.random_range(0..CHARS.len())] as char).collect()
}

/// An http(s) address with a host, as the browser would write it. Not one of our own short links, which would loop.
fn check_target(raw: &str, own_host: &str) -> Result<String, &'static str> {
    let url = url::Url::parse(raw.trim()).map_err(|_| "That doesn't look like a web address. It should start with https://")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty) {
        return Err("Short links can only go to http:// or https:// addresses.");
    }
    if url.host_str() == Some(own_host) && url.path().starts_with("/go/") {
        return Err("That's a short link already.");
    }
    let out = url.to_string();
    if out.len() > 2000 { Err("That address is too long; the limit is 2,000 characters.") } else { Ok(out) }
}

fn own_host(headers: &HeaderMap) -> &str {
    headers.get(header::HOST).and_then(|h| h.to_str().ok()).map_or("", |h| h.split(':').next().unwrap_or(""))
}

#[derive(Deserialize)]
pub struct NewLink {
    target: String,
    slug: Option<String>,
}

/// POST /api/links. Body: `{target, slug?}`. `{id, token}`; the link is /go/{id}, and the token changes or deletes it.
pub async fn create(headers: HeaderMap, Json(p): Json<NewLink>) -> Result<Json<Value>, Error> {
    let target = check_target(&p.target, own_host(&headers)).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    let slug = p.slug.map(|s| s.trim().to_lowercase()).filter(|s| !s.is_empty());
    if slug.as_deref().is_some_and(|s| !valid_slug(s)) {
        return Err(err(StatusCode::BAD_REQUEST, "An ending is 3–40 lowercase letters, digits and hyphens, like spring-menu."));
    }
    let s = supabase()?;
    let token = new_id();
    // A random id that's taken (rare) gets another try; a chosen one that's taken is the user's to change.
    for _ in 0..3 {
        let id = slug.clone().unwrap_or_else(random_id);
        let row = json!({ "id": id, "target": target, "token_hash": hash(&token) });
        match s.call(s.json(Method::POST, "/rest/v1/links", row)).await {
            Ok(_) => return Ok(Json(json!({ "id": id, "token": token }))),
            Err(e) if e.contains("23505") && slug.is_some() => return Err(err(StatusCode::CONFLICT, "That ending is taken. Try another.")),
            Err(e) if e.contains("23505") => continue,
            Err(_) => return Err(upstream()),
        }
    }
    Err(upstream())
}

#[derive(Deserialize)]
pub struct Owned {
    id: String,
    token: String,
}

#[derive(Deserialize)]
pub struct Mine {
    links: Vec<Owned>,
}

/// POST /api/links/mine. Body: `{links: [{id, token}]}` (up to 200), the links this browser made.
/// `{links: [{id, target, clicks, created_at, disabled, days}]}` for each whose token fits, `days` the clicks on each of
/// the last 30 days (UTC), oldest first.
pub async fn mine(Json(p): Json<Mine>) -> Result<Json<Value>, Error> {
    let s = supabase()?;
    let asked: Vec<&Owned> = p.links.iter().filter(|l| valid_id(&l.id)).take(200).collect();
    if asked.is_empty() {
        return Ok(Json(json!({ "links": [] })));
    }
    let ids = asked.iter().map(|l| l.id.as_str()).collect::<Vec<_>>().join(",");
    let rows = s.rows(s.req(Method::GET, &format!("/rest/v1/links?id=in.({ids})&select=id,target,token_hash,clicks,disabled,created_at&order=created_at.desc"))).await?;
    let mut owned: Vec<Value> = rows.into_iter().filter(|r| asked.iter().any(|l| r["id"] == l.id.as_str() && r["token_hash"] == hash(&l.token))).collect();
    if owned.is_empty() {
        return Ok(Json(json!({ "links": [] })));
    }

    let first = Utc::now().date_naive() - Days::new(DAYS - 1);
    let ids = owned.iter().filter_map(|r| r["id"].as_str()).collect::<Vec<_>>().join(",");
    let clicks = s.rows(s.req(Method::GET, &format!("/rest/v1/link_clicks?link_id=in.({ids})&day=gte.{first}&select=link_id,day,clicks"))).await?;
    for link in &mut owned {
        let mut days = vec![0i64; DAYS as usize];
        for c in clicks.iter().filter(|c| c["link_id"] == link["id"]) {
            let day = c["day"].as_str().and_then(|d| NaiveDate::parse_from_str(d, "%Y-%m-%d").ok());
            if let Some(i) = day.map(|d| (d - first).num_days()).filter(|i| (0..DAYS as i64).contains(i)) {
                days[i as usize] += c["clicks"].as_i64().unwrap_or(0);
            }
        }
        let o = link.as_object_mut().expect("rows are objects");
        o.remove("token_hash");
        o.insert("days".into(), json!(days));
    }
    Ok(Json(json!({ "links": owned })))
}

/// The link, if `X-Token` is its token.
async fn authorize(id: &str, headers: &HeaderMap) -> Result<(), Error> {
    let s = supabase()?;
    let token = headers.get("x-token").and_then(|t| t.to_str().ok()).unwrap_or("");
    if !valid_id(id) {
        return Err(err(StatusCode::NOT_FOUND, GONE));
    }
    let rows = s.rows(s.req(Method::GET, &format!("/rest/v1/links?id=eq.{id}&select=token_hash"))).await?;
    if rows.iter().any(|r| r["token_hash"] == hash(token)) { Ok(()) } else { Err(err(StatusCode::NOT_FOUND, GONE)) }
}

#[derive(Deserialize)]
pub struct NewTarget {
    target: String,
}

/// PATCH /api/links/{id} with `X-Token`. Body: `{target}`. Where it goes from now on; its clicks are kept.
pub async fn update(Path(id): Path<String>, headers: HeaderMap, Json(p): Json<NewTarget>) -> Result<Json<Value>, Error> {
    let target = check_target(&p.target, own_host(&headers)).map_err(|m| err(StatusCode::BAD_REQUEST, m))?;
    authorize(&id, &headers).await?;
    let s = supabase()?;
    s.call(s.json(Method::PATCH, &format!("/rest/v1/links?id=eq.{id}"), json!({ "target": target }))).await.map_err(|_| upstream())?;
    Ok(Json(json!({ "target": target })))
}

/// DELETE /api/links/{id} with `X-Token`. The link stops working, and its ending can be taken again.
pub async fn remove(Path(id): Path<String>, headers: HeaderMap) -> Result<StatusCode, Error> {
    authorize(&id, &headers).await?;
    let s = supabase()?;
    s.call(s.req(Method::DELETE, &format!("/rest/v1/links?id=eq.{id}"))).await.map_err(|_| upstream())?;
    Ok(StatusCode::NO_CONTENT)
}

/// GET /go/{id}: on to the link's target, counting the click. Never cached, so a changed target takes effect at once.
pub async fn go(Path(id): Path<String>) -> Response {
    let missing = || (StatusCode::NOT_FOUND, Html("<!doctype html><meta name=viewport content=\"width=device-width\"><title>Link not found</title><p style=\"font:16px system-ui;margin:2rem\">This short link doesn't exist, or it was removed. <a href=\"/\">All Tools</a></p>")).into_response();
    let Ok(s) = supabase() else { return missing() };
    if !valid_id(&id) {
        return missing();
    }
    let Ok(res) = s.call(s.json(Method::POST, "/rest/v1/rpc/follow_link", json!({ "p_id": id }))).await else {
        return upstream().into_response();
    };
    match res.text().await.ok().and_then(|t| serde_json::from_str::<Option<String>>(&t).ok().flatten()) {
        Some(target) => (StatusCode::FOUND, [(header::LOCATION, target), (header::CACHE_CONTROL, "no-store".into())]).into_response(),
        None => missing(),
    }
}

#[cfg(test)]
mod tests {
    use super::{check_target, random_id, valid_id, valid_slug};

    #[test]
    fn ids_and_targets() {
        assert!((0..50).map(|_| random_id()).all(|id| id.len() == 7 && valid_id(&id)));
        assert!(valid_slug("spring-menu") && valid_slug("q4-2026"));
        assert!(!valid_slug("ab") && !valid_slug("-menu") && !valid_slug("Menu") && !valid_slug("a/b") && !valid_slug("a.b"));

        assert_eq!(check_target(" https://example.com ", "tools.test").unwrap(), "https://example.com/");
        assert!(check_target("example.com", "tools.test").is_err());
        assert!(check_target("javascript:alert(1)", "tools.test").is_err());
        assert!(check_target("ftp://example.com/x", "tools.test").is_err());
        assert!(check_target("https://tools.test/go/abc", "tools.test").is_err(), "would loop");
        assert!(check_target("https://tools.test/send-files", "tools.test").is_ok());
        assert!(check_target(&format!("https://example.com/{}", "a".repeat(2000)), "x").is_err());
    }
}
