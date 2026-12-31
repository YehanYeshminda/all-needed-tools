//! Text and developer helpers: changing case, hashing, encoding links, making UUIDs, trying regular expressions,
//! reading JWTs, turning YAML into JSON and back, and writing numbers in other bases.

use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    Json,
    body::Body,
    extract::Query,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, SecondsFormat};
use futures_util::StreamExt;
use md5::Md5;
use regex::RegexBuilder;
use percent_encoding::{AsciiSet, CONTROLS, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use sha2::{Sha256, Sha384, Sha512};

use crate::pdf::error;

// ---- Case ----

#[derive(Deserialize)]
pub struct CaseRequest {
    text: String,
}

/// POST /api/text/case — body `{text}`. The text in every case at once:
/// `{upper, lower, title, sentence, camel, pascal, snake, kebab, constant, dot}`. The code-style cases work line by line.
pub async fn case(Json(r): Json<CaseRequest>) -> Json<Value> {
    let t = &r.text;
    let each_line = |f: &dyn Fn(&[String]) -> String| t.lines().map(|l| f(&words(l))).collect::<Vec<_>>().join("\n");
    let joined = |w: &[String], sep: &str, upper: bool| w.iter().map(|w| if upper { w.to_uppercase() } else { w.to_lowercase() }).collect::<Vec<_>>().join(sep);
    let camel = |w: &[String], first_big: bool| w.iter().enumerate().map(|(i, w)| if i == 0 && !first_big { w.to_lowercase() } else { capitalized(w) }).collect::<String>();
    Json(json!({
        "upper": t.to_uppercase(),
        "lower": t.to_lowercase(),
        "title": title(t),
        "sentence": sentence(t),
        "camel": each_line(&|w: &[String]| camel(w, false)),
        "pascal": each_line(&|w: &[String]| camel(w, true)),
        "snake": each_line(&|w: &[String]| joined(w, "_", false)),
        "kebab": each_line(&|w: &[String]| joined(w, "-", false)),
        "constant": each_line(&|w: &[String]| joined(w, "_", true)),
        "dot": each_line(&|w: &[String]| joined(w, ".", false)),
    }))
}

fn capitalized(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map_or_else(String::new, |c| c.to_uppercase().chain(chars.flat_map(char::to_lowercase)).collect())
}

/// The words in a line, for code-style names: split at anything that isn't a letter or digit, and where case changes
/// (`parseHTTPResponse` → parse, HTTP, Response). Apostrophes are dropped, so "don't" stays one word.
fn words(line: &str) -> Vec<String> {
    let chars: Vec<char> = line.chars().filter(|c| !matches!(c, '\'' | '’')).collect();
    let mut out = Vec::new();
    let mut word = String::new();
    for (i, &c) in chars.iter().enumerate() {
        if !c.is_alphanumeric() {
            out.extend((!word.is_empty()).then(|| std::mem::take(&mut word)));
            continue;
        }
        let prev = i.checked_sub(1).map(|j| chars[j]).filter(|p| p.is_alphanumeric());
        let next_lower = chars.get(i + 1).is_some_and(|n| n.is_lowercase());
        let split = prev.is_some_and(|p| (!p.is_uppercase() && c.is_uppercase()) || (p.is_uppercase() && c.is_uppercase() && next_lower));
        if split && !word.is_empty() {
            out.push(std::mem::take(&mut word));
        }
        word.push(c);
    }
    out.extend((!word.is_empty()).then_some(word));
    out
}

/// Each word capitalized, apart from short joining words in the middle of a line (a, of, the…).
fn title(text: &str) -> String {
    // Shouted text (not a small letter in it) is lowered first; otherwise a word with capitals inside (NASA, iPhone) keeps them.
    let shouting = !text.chars().any(char::is_lowercase);
    const SMALL: [&str; 18] = ["a", "an", "and", "as", "at", "but", "by", "for", "in", "nor", "of", "on", "or", "the", "to", "up", "via", "vs"];
    text.lines()
        .map(|line| {
            let spans = spans(line);
            let last = spans.iter().rposition(|(word, _)| *word);
            let mut first = true;
            spans
                .iter()
                .enumerate()
                .map(|(i, (word, s))| {
                    if !word {
                        return s.to_string();
                    }
                    let small = !first && Some(i) != last && SMALL.contains(&s.to_lowercase().as_str());
                    first = false;
                    if small {
                        s.to_lowercase()
                    } else if shouting {
                        capitalized(s)
                    } else if s.chars().skip(1).any(char::is_uppercase) {
                        s.to_string()
                    } else {
                        capitalized_keep(s)
                    }
                })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Lower case, with a capital at the start of each sentence and for "I".
fn sentence(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut start = true;
    for (word, s) in spans(&text.to_lowercase()) {
        if word && (start || s == "i" || s.starts_with("i'") || s.starts_with("i’")) {
            out += &capitalized_keep(s);
            start = false;
        } else {
            if s.contains(['.', '!', '?']) || s.contains("\n\n") {
                start = true;
            } else if word {
                start = false;
            }
            out += s;
        }
    }
    out
}

/// The first letter capitalized, the rest left as it is.
fn capitalized_keep(word: &str) -> String {
    let mut chars = word.chars();
    chars.next().map_or_else(String::new, |c| c.to_uppercase().chain(chars).collect())
}

/// The line cut into runs of word characters (letters, digits, apostrophes) and the runs between them.
fn spans(line: &str) -> Vec<(bool, &str)> {
    let is_word = |c: char| c.is_alphanumeric() || c == '\'' || c == '’';
    let mut out = Vec::new();
    let (mut start, mut kind) = (0, None);
    for (i, c) in line.char_indices() {
        let w = is_word(c);
        if let Some(k) = kind.filter(|&k| k != w) {
            out.push((k, &line[start..i]));
            start = i;
        }
        kind = Some(w);
    }
    out.extend(kind.map(|k| (k, &line[start..])));
    out
}

// ---- Hash ----

/// The largest file the hash generator reads.
pub const MAX_HASH_BYTES: u64 = 2 * 1024 * 1024 * 1024;

/// POST /api/hash — body is the text or file. `{size, md5, sha1, sha256, sha512, crc32}` in lowercase hex.
/// Hashed as it arrives, so even a 2 GB file never sits in memory whole.
pub async fn hash(body: Body) -> Response {
    let (mut md5, mut sha1, mut sha256, mut sha512) = (Md5::new(), Sha1::new(), Sha256::new(), Sha512::new());
    let mut crc = crc32fast::Hasher::new();
    let mut size = 0u64;
    let mut stream = body.into_data_stream();
    while let Some(chunk) = stream.next().await {
        let Ok(chunk) = chunk else {
            return error(StatusCode::BAD_REQUEST, "The upload broke off. Try again.");
        };
        size += chunk.len() as u64;
        if size > MAX_HASH_BYTES {
            return error(StatusCode::PAYLOAD_TOO_LARGE, "Files over 2 GB can't be hashed here.");
        }
        md5.update(&chunk);
        sha1.update(&chunk);
        sha256.update(&chunk);
        sha512.update(&chunk);
        crc.update(&chunk);
    }
    let hex = |bytes: &[u8]| bytes.iter().map(|b| format!("{b:02x}")).collect::<String>();
    Json(json!({
        "size": size,
        "md5": hex(&md5.finalize()),
        "sha1": hex(&sha1.finalize()),
        "sha256": hex(&sha256.finalize()),
        "sha512": hex(&sha512.finalize()),
        "crc32": format!("{:08x}", crc.finalize()),
    }))
    .into_response()
}

// ---- URL encode and decode ----

/// Everything but letters, digits and `-_.~` (what encodeURIComponent leaves alone, give or take `!*'()`).
const COMPONENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'~');
/// Only what can't sit in a link as it is: spaces, quotes, angle brackets and the like, plus anything past ASCII.
const WHOLE: &AsciiSet = &CONTROLS.add(b' ').add(b'"').add(b'<').add(b'>').add(b'`').add(b'{').add(b'}').add(b'|').add(b'\\').add(b'^');

#[derive(Deserialize)]
pub struct UrlRequest {
    text: String,
}

/// POST /api/url — body `{text}`. `{component, whole, decoded, decoded_plus, parts}`: the text percent-encoded for a
/// single query value (`component`) or as a whole link (`whole`), percent-decoded as it is and with `+` as a space,
/// and if it's a link, its parts: `{protocol, username, host, port, path, query: [[name, value]], fragment}`.
pub async fn url(Json(r): Json<UrlRequest>) -> Json<Value> {
    let t = &r.text;
    let decode = |s: &str| percent_decode_str(s).decode_utf8_lossy().into_owned();
    // An encoded link (https%3A%2F%2F…) is taken apart too, once decoded.
    let parts = url::Url::parse(t.trim()).or_else(|_| url::Url::parse(decode(t).trim())).ok().filter(|u| u.has_host()).map(|u| {
        json!({
            "protocol": u.scheme(),
            "username": u.username(),
            "host": u.host_str(),
            "port": u.port(),
            "path": decode(u.path()),
            "query": u.query_pairs().map(|(k, v)| [k.into_owned(), v.into_owned()]).collect::<Vec<_>>(),
            "fragment": u.fragment().map(decode),
        })
    });
    Json(json!({
        "component": utf8_percent_encode(t, COMPONENT).to_string(),
        "whole": utf8_percent_encode(t, WHOLE).to_string(),
        "decoded": decode(t),
        "decoded_plus": decode(&t.replace('+', " ")),
        "parts": parts,
    }))
}

// ---- UUIDs ----

#[derive(Deserialize)]
pub struct UuidParams {
    /// 4 (random) or 7 (starts with the time, so they sort in the order they were made).
    #[serde(default = "four")]
    version: u8,
    #[serde(default = "one")]
    count: usize,
}

fn four() -> u8 {
    4
}
fn one() -> usize {
    1
}

/// GET /api/uuid?version=7&count=10 — `{uuids}`, lowercase with hyphens.
pub async fn uuid(Query(p): Query<UuidParams>) -> Response {
    if !matches!(p.version, 4 | 7) {
        return error(StatusCode::BAD_REQUEST, "Version 4 or 7.");
    }
    if !(1..=500).contains(&p.count) {
        return error(StatusCode::BAD_REQUEST, "Make between 1 and 500 at a time.");
    }
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
    let mut ids: Vec<[u8; 16]> = (0..p.count)
        .map(|_| {
            let mut b: [u8; 16] = rand::random();
            if p.version == 7 {
                b[..6].copy_from_slice(&ms.to_be_bytes()[2..]);
            }
            b[6] = b[6] & 0x0f | p.version << 4;
            b[8] = b[8] & 0x3f | 0x80; // the RFC 9562 variant
            b
        })
        .collect();
    if p.version == 7 {
        ids.sort(); // the ones made in the same millisecond, in order too
    }
    let text = |b: &[u8; 16]| {
        let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
        format!("{}-{}-{}-{}-{}", &h[..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
    };
    Json(json!({ "uuids": ids.iter().map(text).collect::<Vec<_>>() })).into_response()
}

// ---- Regex tester ----

#[derive(Deserialize)]
pub struct RegexRequest {
    pattern: String,
    text: String,
    /// Any of `i` (ignore case), `m` (^ and $ at each line), `s` (. matches new lines), `x` (spaces and # comments ignored).
    #[serde(default)]
    flags: String,
    /// Each match replaced with this, `$1` or `${name}` standing for a group.
    replace: Option<String>,
}

/// Matches listed at most; the count goes on.
const MAX_MATCHES: usize = 1000;
/// Longest the replaced text may come to: an empty pattern and a long replacement would otherwise multiply the text.
const MAX_REPLACED: usize = 20 * 1024 * 1024;

/// POST /api/regex — body `{pattern, text, flags, replace}`. `{count, matches: [{start, end, text, groups: [{start, end, text} | null]}],
/// names, replaced}`. Positions count UTF-16 units, as JavaScript strings do. Rust's regex syntax: no look-around or
/// back-references, so every search takes time in step with the text, whatever the pattern.
pub async fn regex(Json(r): Json<RegexRequest>) -> Response {
    // Linear, but a few MB of text still takes a moment: off the async threads.
    tokio::task::spawn_blocking(move || search(r)).await.unwrap_or_else(|_| error(StatusCode::INTERNAL_SERVER_ERROR, "Couldn't run this pattern."))
}

fn search(r: RegexRequest) -> Response {
    let flag = |c| r.flags.contains(c);
    let re = match RegexBuilder::new(&r.pattern).case_insensitive(flag('i')).multi_line(flag('m')).dot_matches_new_line(flag('s')).ignore_whitespace(flag('x')).size_limit(2 << 20).build() {
        Ok(re) => re,
        Err(e) => return error(StatusCode::BAD_REQUEST, e.to_string()),
    };
    let t = r.text.as_str();
    let mut at = (0, 0); // a byte offset and the UTF-16 offset it's at, moving forward match by match
    let matches: Vec<Value> = re
        .captures_iter(t)
        .take(MAX_MATCHES)
        .map(|caps| {
            let m = caps.get_match();
            at = (m.start(), at.1 + t[at.0..m.start()].encode_utf16().count());
            let u = |b: usize| at.1 + t[m.start()..b].encode_utf16().count();
            let groups: Vec<Value> = caps.iter().skip(1).map(|g| g.map_or(Value::Null, |g| json!({ "start": u(g.start()), "end": u(g.end()), "text": g.as_str() }))).collect();
            json!({ "start": at.1, "end": u(m.end()), "text": m.as_str(), "groups": groups })
        })
        .collect();
    let replaced = match r.replace.map(|with| replaced(&re, t, &with)).transpose() {
        Ok(replaced) => replaced,
        Err(e) => return error(StatusCode::BAD_REQUEST, e),
    };
    Json(json!({
        "count": re.find_iter(t).count(),
        "matches": matches,
        "names": re.capture_names().skip(1).collect::<Vec<_>>(),
        "replaced": replaced,
    }))
    .into_response()
}

/// Like `replace_all`, but it stops before the text grows past `MAX_REPLACED`.
fn replaced(re: &regex::Regex, t: &str, with: &str) -> Result<String, String> {
    // Each `$` can bring in a group, and a group is part of its match: at most the match again.
    let refs = with.matches('$').count();
    let (mut out, mut last) = (String::new(), 0);
    for caps in re.captures_iter(t) {
        let m = caps.get_match();
        if out.len() + (m.start() - last) + with.len() + refs * m.len() > MAX_REPLACED {
            return Err("The replaced text would be over 20 MB. Use a narrower pattern or a shorter replacement.".into());
        }
        out.push_str(&t[last..m.start()]);
        caps.expand(with, &mut out);
        last = m.end();
    }
    out.push_str(&t[last..]);
    if out.len() > MAX_REPLACED {
        return Err("The replaced text would be over 20 MB. Use a narrower pattern or a shorter replacement.".into());
    }
    Ok(out)
}

// ---- JWT ----

#[derive(Deserialize)]
pub struct JwtRequest {
    token: String,
    /// For HS256, HS384 and HS512: the shared secret, to check the signature with.
    #[serde(default)]
    secret: String,
}

/// POST /api/jwt — body `{token, secret}`. `{header, payload, alg, times: [{claim, at, secs}], expired, early, verified}`:
/// the token's two JSON parts, its time claims as RFC 3339 in UTC, whether `exp` has passed and `nbf` is still to come
/// (null without them), and whether the secret makes its signature (null without a secret, or for a public-key algorithm).
pub async fn jwt(Json(r): Json<JwtRequest>) -> Response {
    // Pasted from a request header, or wrapped across lines.
    let token = r.token.trim();
    let token: String = token.strip_prefix("Bearer ").unwrap_or(token).split_whitespace().collect();
    let [head, body, sig] = token.split('.').collect::<Vec<_>>()[..] else {
        return error(StatusCode::BAD_REQUEST, "A JWT is three parts with dots between them: header.payload.signature");
    };
    let part = |p: &str, what: &str| -> Result<Value, String> {
        let bytes = URL_SAFE_NO_PAD.decode(p.trim_end_matches('=')).map_err(|_| format!("The {what} isn't base64url."))?;
        serde_json::from_slice(&bytes).map_err(|_| format!("The {what} isn't JSON."))
    };
    let (header, payload) = match (part(head, "header"), part(body, "payload")) {
        (Ok(h), Ok(p)) => (h, p),
        (Err(e), _) | (_, Err(e)) => return error(StatusCode::BAD_REQUEST, e),
    };
    let claim = |name| payload.get(name).and_then(Value::as_f64);
    let times: Vec<Value> = ["iat", "nbf", "exp", "auth_time"]
        .into_iter()
        .filter_map(|name| {
            let secs = claim(name)?;
            let at = DateTime::from_timestamp(secs as i64, 0)?.to_rfc3339_opts(SecondsFormat::Secs, true);
            Some(json!({ "claim": name, "at": at, "secs": secs }))
        })
        .collect();
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |d| d.as_secs_f64());
    let alg = header.get("alg").and_then(Value::as_str).unwrap_or("").to_string();
    let signed = format!("{head}.{body}");
    let key = r.secret.as_bytes();
    let mac = match alg.as_str() {
        _ if key.is_empty() => None,
        "HS256" => Some(hmac::<Sha256>(key, signed.as_bytes(), 64)),
        "HS384" => Some(hmac::<Sha384>(key, signed.as_bytes(), 128)),
        "HS512" => Some(hmac::<Sha512>(key, signed.as_bytes(), 128)),
        _ => None,
    };
    let verified = mac.map(|mac| URL_SAFE_NO_PAD.decode(sig.trim_end_matches('=')).is_ok_and(|s| s == mac));
    Json(json!({
        "expired": claim("exp").map(|t| t < now),
        "early": claim("nbf").map(|t| t > now),
        "header": header,
        "payload": payload,
        "alg": alg,
        "times": times,
        "verified": verified,
    }))
    .into_response()
}

/// HMAC (RFC 2104) with one of the SHA-2 hashes; `block` is the hash's block size in bytes.
fn hmac<D: Digest>(key: &[u8], msg: &[u8], block: usize) -> Vec<u8> {
    let mut k = if key.len() > block { D::digest(key).to_vec() } else { key.to_vec() };
    k.resize(block, 0);
    let pad = |b: u8| k.iter().map(|x| x ^ b).collect::<Vec<_>>();
    let inner = D::new().chain_update(pad(0x36)).chain_update(msg).finalize();
    D::new().chain_update(pad(0x5c)).chain_update(inner).finalize().to_vec()
}

// ---- YAML and JSON ----

/// POST /api/yaml — body is JSON or YAML. `{from: "json" | "yaml", result, documents}`: JSON comes back as YAML, YAML as
/// JSON indented by two spaces; text starting with { or [ is taken as JSON. YAML with several documents (`---` between them) becomes a JSON list of them. An error
/// has the `line` and `column` it's at.
pub async fn yaml(body: String) -> Response {
    let body = body.strip_prefix('\u{feff}').unwrap_or(&body).to_string(); // a byte-order mark, from Windows Notepad
    if body.trim().is_empty() {
        return error(StatusCode::BAD_REQUEST, "Paste some JSON or YAML.");
    }
    match serde_json::from_str::<Value>(&body) {
        Ok(v) => {
            return match serde_yaml_ng::to_string(&to_yaml(&v)) {
                Ok(y) => Json(json!({ "from": "json", "result": y, "documents": 1 })).into_response(),
                Err(e) => error(StatusCode::BAD_REQUEST, e.to_string()),
            };
        }
        // Text that starts like JSON was meant as JSON: YAML would take `{"a": 1,}` and hide the mistake.
        Err(e) if body.trim_start().starts_with(['{', '[']) => {
            return crate::json::parse_error(&e, &body).into_response();
        }
        Err(_) => {}
    }
    let mut docs = Vec::new();
    for doc in serde_yaml_ng::Deserializer::from_str(&body) {
        match Value::deserialize(doc) {
            Ok(v) => docs.push(v),
            Err(e) => {
                let at = e.location();
                // serde_yaml's guard against anchors that multiply ("billion laughs"), in words.
                let msg = match e.to_string() {
                    m if m.contains("cannot start any token") && at.as_ref().and_then(|l| body.lines().nth(l.line().saturating_sub(1))).is_some_and(|l| l.trim_start_matches(' ').starts_with('\t')) => "YAML can't be indented with tabs. Use spaces.".to_string(),
                    m if m.contains("repetition limit") => "This YAML repeats its anchors (*name) too many times to write out.".to_string(),
                    m => m,
                };
                return (StatusCode::BAD_REQUEST, Json(json!({ "error": msg, "line": at.as_ref().map(|l| l.line()), "column": at.as_ref().map(|l| l.column()) }))).into_response();
            }
        }
    }
    let documents = docs.len();
    let out = if documents == 1 { docs.pop().unwrap_or_default() } else { Value::Array(docs) };
    match serde_json::to_string_pretty(&out) {
        Ok(result) => Json(json!({ "from": "yaml", "result": result, "documents": documents })).into_response(),
        Err(e) => error(StatusCode::BAD_REQUEST, e.to_string()),
    }
}

/// serde_json keeps each number's exact digits (arbitrary_precision), which serde_yaml would write out as a map, so the
/// value is copied over by hand.
// ponytail: whole numbers past u64 become floats on the way; a string-preserving YAML writer if that matters.
fn to_yaml(v: &Value) -> serde_yaml_ng::Value {
    use serde_yaml_ng::{Number, Value as Y};
    match v {
        Value::Null => Y::Null,
        Value::Bool(b) => Y::Bool(*b),
        Value::Number(n) => Y::Number(n.as_i64().map(Number::from).or_else(|| n.as_u64().map(Number::from)).unwrap_or_else(|| Number::from(n.as_f64().unwrap_or(f64::NAN)))),
        Value::String(s) => Y::String(s.clone()),
        Value::Array(a) => Y::Sequence(a.iter().map(to_yaml).collect()),
        Value::Object(o) => Y::Mapping(o.iter().map(|(k, v)| (Y::String(k.clone()), to_yaml(v))).collect()),
    }
}

// ---- Number bases ----

#[derive(Deserialize)]
pub struct BaseRequest {
    value: String,
    /// 2–36: the base `value` is written in.
    from: u32,
    /// 2–36: one more base to write it in, besides 2, 8, 10 and 16.
    #[serde(default = "thirty_six")]
    to: u32,
}

fn thirty_six() -> u32 {
    36
}

/// POST /api/base — body `{value, from, to}`. `{bin, oct, dec, hex, other, bits}`: the number in bases 2, 8, 10, 16 and
/// `to`, and how many bits it takes. Takes a minus, spaces and _ between digits, and 0x, 0o, 0b in front. Up to 2¹²⁸ − 1.
pub async fn base(Json(r): Json<BaseRequest>) -> Response {
    if !(2..=36).contains(&r.from) || !(2..=36).contains(&r.to) {
        return error(StatusCode::BAD_REQUEST, "Bases go from 2 to 36.");
    }
    let t: String = r.value.chars().filter(|c| !c.is_whitespace() && *c != '_').collect();
    let (negative, t) = t.strip_prefix('-').map_or((false, t.as_str()), |t| (true, t));
    let prefix = match r.from {
        2 => ["0b", "0B"],
        8 => ["0o", "0O"],
        16 => ["0x", "0X"],
        _ => ["", ""],
    };
    let t = prefix.iter().filter(|p| !p.is_empty()).find_map(|p| t.strip_prefix(p)).unwrap_or(t);
    let n = match u128::from_str_radix(t, r.from) {
        Ok(n) => n,
        Err(e) if *e.kind() == std::num::IntErrorKind::PosOverflow => return error(StatusCode::BAD_REQUEST, "That's too big: up to 340282366920938463463374607431768211455 (2¹²⁸ − 1)."),
        Err(_) if t.is_empty() => return error(StatusCode::BAD_REQUEST, "Type a number."),
        Err(_) => return error(StatusCode::BAD_REQUEST, format!("That isn't a base-{} number: it only uses {}.", r.from, &DIGITS[..r.from as usize])),
    };
    let sign = if negative && n > 0 { "-" } else { "" };
    let write = |b: u32| format!("{sign}{}", radix(n, b));
    Json(json!({ "bin": write(2), "oct": write(8), "dec": write(10), "hex": write(16), "other": write(r.to), "bits": (128 - n.leading_zeros()).max(1) })).into_response()
}

const DIGITS: &str = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/// `n` in base `b` (2–36), capital letters for digits past 9.
fn radix(mut n: u128, b: u32) -> String {
    let mut out = Vec::new();
    loop {
        out.push(DIGITS.as_bytes()[(n % b as u128) as usize]);
        n /= b as u128;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn cases(text: &str) -> Value {
        case(Json(CaseRequest { text: text.into() })).await.0
    }

    #[tokio::test]
    async fn changes_case_every_way() {
        let c = cases("the lord of the rings: return of the king").await;
        assert_eq!(c["title"], "The Lord of the Rings: Return of the King");
        assert_eq!(cases("the NASA team and the iPhone").await["title"], "The NASA Team and the iPhone");
        assert_eq!(cases("HELLO THERE WORLD").await["title"], "Hello There World");
        assert_eq!(c["snake"], "the_lord_of_the_rings_return_of_the_king");
        let c = cases("parseHTTPResponse body_text\nsecond line").await;
        assert_eq!(c["camel"], "parseHttpResponseBodyText\nsecondLine");
        assert_eq!(c["kebab"], "parse-http-response-body-text\nsecond-line");
        assert_eq!(c["constant"], "PARSE_HTTP_RESPONSE_BODY_TEXT\nSECOND_LINE");
        assert_eq!(c["pascal"], "ParseHttpResponseBodyText\nSecondLine");
        let c = cases("HELLO THERE. i think it's GOOD! yes").await;
        assert_eq!(c["sentence"], "Hello there. I think it's good! Yes");
        assert_eq!(cases("don't stop").await["camel"], "dontStop");
    }

    #[tokio::test]
    async fn hashes_as_the_body_arrives() {
        let res = hash(Body::from("abc")).await;
        let bytes = axum::body::to_bytes(res.into_body(), 10_000).await.unwrap();
        let v: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(v["md5"], "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(v["sha1"], "a9993e364706816aba3e25717850c26c9cd0d89d");
        assert_eq!(v["sha256"], "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(v["crc32"], "352441c2");
        assert_eq!(v["size"], 3);
    }

    #[tokio::test]
    async fn encodes_decodes_and_takes_links_apart() {
        let v = url(Json(UrlRequest { text: "https://shop.example.com:8080/a b/café?q=red+shoes&size=42%2B#top".into() })).await.0;
        assert_eq!(v["parts"]["host"], "shop.example.com");
        assert_eq!(v["parts"]["port"], 8080);
        assert_eq!(v["parts"]["path"], "/a b/café");
        assert_eq!(v["parts"]["query"][0], json!(["q", "red shoes"]));
        assert_eq!(v["parts"]["query"][1], json!(["size", "42+"]));
        assert_eq!(v["whole"], "https://shop.example.com:8080/a%20b/caf%C3%A9?q=red+shoes&size=42%2B#top");
        let v = url(Json(UrlRequest { text: "a b&c=d/é".into() })).await.0;
        assert_eq!(v["component"], "a%20b%26c%3Dd%2F%C3%A9");
        assert_eq!(v["parts"], Value::Null);
        let v = url(Json(UrlRequest { text: "red+shoes%21".into() })).await.0;
        assert_eq!((v["decoded"].as_str(), v["decoded_plus"].as_str()), (Some("red+shoes!"), Some("red shoes!")));
    }
    async fn body(r: Response) -> Value {
        serde_json::from_slice(&axum::body::to_bytes(r.into_body(), 1 << 20).await.unwrap()).unwrap()
    }

    #[tokio::test]
    async fn makes_uuids_of_either_version() {
        let v7 = body(uuid(Query(UuidParams { version: 7, count: 50 })).await).await;
        let list: Vec<&str> = v7["uuids"].as_array().unwrap().iter().map(|u| u.as_str().unwrap()).collect();
        assert!(list.windows(2).all(|w| w[0] < w[1]) && list.iter().all(|u| u.len() == 36 && &u[14..15] == "7" && "89ab".contains(&u[19..20])));
        let v4 = body(uuid(Query(UuidParams { version: 4, count: 1 })).await).await;
        assert_eq!(&v4["uuids"][0].as_str().unwrap()[14..15], "4");
        assert_eq!(uuid(Query(UuidParams { version: 5, count: 1 })).await.status(), StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn finds_matches_and_groups_in_utf16_positions() {
        let run = |pattern: &str, flags: &str, replace: Option<&str>| {
            let r = RegexRequest { pattern: pattern.into(), text: "é 12, A 345".into(), flags: flags.into(), replace: replace.map(Into::into) };
            async move { body(regex(Json(r)).await).await }
        };
        let v = run(r"(?<word>\w) (\d+)", "", Some("$2${word}")).await;
        assert_eq!(v["count"], 2);
        assert_eq!(v["matches"][0], json!({ "start": 0, "end": 4, "text": "é 12", "groups": [{ "start": 0, "end": 1, "text": "é" }, { "start": 2, "end": 4, "text": "12" }] }));
        assert_eq!((v["matches"][1]["start"].as_u64(), v["names"].clone(), v["replaced"].as_str()), (Some(6), json!(["word", null]), Some("12é, 345A")));
        assert_eq!(run("[a-z] ", "", None).await["count"], 0); // é isn't a–z, and A matches only with i
        assert_eq!(run("[a-z] ", "i", None).await["count"], 1);
        assert!(run("(", "", None).await["error"].as_str().unwrap().contains("unclosed group"));
        // Empty matches are replaced the way replace_all does; a replacement that would balloon is refused.
        let re = regex::Regex::new("").unwrap();
        assert_eq!(replaced(&re, "é 12", "-").unwrap(), re.replace_all("é 12", "-"));
        assert!(replaced(&re, &"a".repeat(30_000), &"x".repeat(1000)).unwrap_err().contains("20 MB"));
    }

    #[tokio::test]
    async fn reads_a_jwt_and_checks_its_signature() {
        const TOKEN: &str = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
        let run = |token: &str, secret: &str| {
            let r = JwtRequest { token: token.into(), secret: secret.into() };
            async move { body(jwt(Json(r)).await).await }
        };
        let v = run(&format!("Bearer {TOKEN}\n"), "your-256-bit-secret").await;
        assert_eq!((v["alg"].as_str(), v["payload"]["name"].as_str(), v["verified"].as_bool()), (Some("HS256"), Some("John Doe"), Some(true)));
        assert_eq!((v["times"][0]["claim"].as_str(), v["times"][0]["at"].as_str()), (Some("iat"), Some("2018-01-18T01:30:22Z")));
        assert_eq!((v["expired"].clone(), v["early"].clone()), (Value::Null, Value::Null));
        assert_eq!(run(TOKEN, "wrong").await["verified"], false);
        assert_eq!(run(TOKEN, "").await["verified"], Value::Null);
        assert!(run("abc.def", "").await["error"].as_str().unwrap().contains("three parts"));
        // HS512, with an `exp` long gone.
        let (head, payload) = (URL_SAFE_NO_PAD.encode(r#"{"alg":"HS512"}"#), URL_SAFE_NO_PAD.encode(r#"{"exp":1000}"#));
        let sig = URL_SAFE_NO_PAD.encode(hmac::<Sha512>(b"k", format!("{head}.{payload}").as_bytes(), 128));
        let v = run(&format!("{head}.{payload}.{sig}"), "k").await;
        assert_eq!((v["verified"].as_bool(), v["expired"].as_bool()), (Some(true), Some(true)));
    }

    #[test]
    fn hmac_matches_rfc_4231() {
        let hex = |b: Vec<u8>| b.iter().map(|x| format!("{x:02x}")).collect::<String>();
        assert_eq!(hex(hmac::<Sha256>(b"Jefe", b"what do ya want for nothing?", 64)), "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843");
        assert_eq!(hex(hmac::<Sha384>(&[0xaa; 131], b"Test Using Larger Than Block-Size Key - Hash Key First", 128)), "4ece084485813e9088d2c63a041bc5b44f9ef1012a2b588f3cd11f05033ac4c60c2ef6ab4030fe8296248df163f44952");
    }

    #[tokio::test]
    async fn turns_yaml_into_json_and_back() {
        let run = |text: &str| {
            let text = text.to_string();
            async move { body(yaml(text).await).await }
        };
        let v = run("name: All Tools\nport: 3000\nratio: 1.5\ntags: [a, b]\nnested:\n  on: true\n  none: ~\n").await;
        assert_eq!(v["from"], "yaml");
        let back: Value = serde_json::from_str(v["result"].as_str().unwrap()).unwrap();
        assert_eq!(back, json!({ "name": "All Tools", "port": 3000, "ratio": 1.5, "tags": ["a", "b"], "nested": { "on": true, "none": null } }));
        let v = run(r#"{"b": 1, "a": [1.25, "x", null], "c": 12345678901234567890}"#).await;
        assert_eq!((v["from"].as_str(), v["result"].as_str()), (Some("json"), Some("b: 1\na:\n- 1.25\n- x\n- null\nc: 12345678901234567890\n")));
        let v = run("a: 1\n---\nb: 2\n").await;
        assert_eq!((v["documents"].as_u64(), v["result"].as_str()), (Some(2), Some("[\n  {\n    \"a\": 1\n  },\n  {\n    \"b\": 2\n  }\n]")));
        let v = run("{\"a\": 1,\n}").await;
        assert_eq!((v["line"].as_u64(), v["column"].as_u64()), (Some(2), Some(1)));
        assert!(run("a: [1, 2\nb: 3").await["error"].is_string());
    }

    #[tokio::test]
    async fn writes_numbers_in_other_bases() {
        let run = |value: &str, from, to| {
            let r = BaseRequest { value: value.into(), from, to };
            async move { body(base(Json(r)).await).await }
        };
        assert_eq!(run("0xFF_FF", 16, 36).await, json!({ "bin": "1111111111111111", "oct": "177777", "dec": "65535", "hex": "FFFF", "other": "1EKF", "bits": 16 }));
        let v = run("-1010", 2, 3).await;
        assert_eq!((v["dec"].as_str(), v["other"].as_str()), (Some("-10"), Some("-101")));
        assert_eq!(run("0", 10, 36).await["bits"], 1);
        assert_eq!(run("340282366920938463463374607431768211455", 10, 36).await["bits"], 128);
        assert!(run("340282366920938463463374607431768211456", 10, 36).await["error"].as_str().unwrap().contains("too big"));
        assert!(run("12", 2, 36).await["error"].as_str().unwrap().contains("01"));
        assert_eq!(run("1", 1, 36).await["error"], "Bases go from 2 to 36.");
    }
}
