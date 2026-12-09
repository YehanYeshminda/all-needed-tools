//! The app server's Supabase client, with the secret key: it alone reaches the tables and storage behind sharing and
//! the webhook inspector (row level security is on with no policies, so the publishable key reaches none of it).

use std::{sync::OnceLock, time::Duration};

use axum::{
    Json,
    http::{StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::Method;
use serde_json::{Value, json};

pub type Error = (StatusCode, Json<Value>);
pub fn err(status: StatusCode, msg: &str) -> Error {
    (status, Json(json!({ "error": msg })))
}
pub fn upstream() -> Error {
    err(StatusCode::BAD_GATEWAY, "Couldn't reach storage. Try again.")
}

pub struct Supabase {
    url: String,
    key: String,
    http: reqwest::Client,
}

/// From SUPABASE_URL and SUPABASE_SECRET_KEY (or a .env file). Without them the tools that need it say so.
pub fn supabase() -> Result<&'static Supabase, Error> {
    static S: OnceLock<Option<Supabase>> = OnceLock::new();
    S.get_or_init(|| {
        let url = std::env::var("SUPABASE_URL").ok()?.trim_end_matches('/').to_string();
        let key = std::env::var("SUPABASE_SECRET_KEY").ok().filter(|k| !k.is_empty())?;
        let http = reqwest::Client::builder().timeout(Duration::from_secs(120)).build().ok()?;
        Some(Supabase { url, key, http })
    })
    .as_ref()
    .ok_or_else(|| err(StatusCode::SERVICE_UNAVAILABLE, "This needs Supabase, which isn't set up on this server."))
}

/// `{url, key}` for the browser to reach Supabase Realtime with the publishable key, which is public by design.
pub fn realtime() -> Value {
    match (std::env::var("SUPABASE_URL"), std::env::var("SUPABASE_PUBLISHABLE_KEY")) {
        (Ok(url), Ok(key)) if !key.is_empty() => json!({ "url": url.trim_end_matches('/'), "key": key }),
        _ => Value::Null,
    }
}

impl Supabase {
    pub fn req(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        let r = self.http.request(method, format!("{}{path}", self.url)).header("apikey", &self.key);
        // Legacy service_role keys are JWTs and go in Authorization too; the newer sb_secret_ keys must not.
        if self.key.starts_with("eyJ") { r.bearer_auth(&self.key) } else { r }
    }

    pub fn json(&self, method: Method, path: &str, body: Value) -> reqwest::RequestBuilder {
        self.req(method, path).header(header::CONTENT_TYPE, "application/json").body(body.to_string())
    }

    /// Sends, and turns a failed answer into its text (logged here, since the user only sees a general message).
    pub async fn call(&self, rb: reqwest::RequestBuilder) -> Result<reqwest::Response, String> {
        let res = rb.send().await.map_err(|e| e.to_string())?;
        if res.status().is_success() {
            return Ok(res);
        }
        let msg = format!("{}: {}", res.status(), res.text().await.unwrap_or_default());
        eprintln!("supabase {msg}");
        Err(msg)
    }

    pub async fn rows(&self, rb: reqwest::RequestBuilder) -> Result<Vec<Value>, Error> {
        let text = self.call(rb).await.map_err(|_| upstream())?.text().await.map_err(|_| upstream())?;
        serde_json::from_str(&text).map_err(|_| upstream())
    }
}

/// 128 random bits, as 22 URL-safe characters.
pub fn new_id() -> String {
    URL_SAFE_NO_PAD.encode(rand::random::<[u8; 16]>())
}

/// How an access token is kept: its SHA-256, in hex, so a leaked table can't be used to read or edit anything.
pub fn hash(token: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(token.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// Checked before an id goes into any URL or filter.
pub fn valid_id(id: &str) -> bool {
    id.len() == 22 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Every hour: deletes expired shares and webhook URLs (their requests go with them).
pub async fn sweep_forever() {
    let Ok(s) = supabase() else { return };
    let mut tick = tokio::time::interval(Duration::from_secs(3600));
    loop {
        tick.tick().await;
        crate::share::sweep(s).await;
        let _ = s.call(s.req(Method::DELETE, "/rest/v1/hooks?expires_at=lt.now")).await;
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
