//! Text and developer helpers: changing case, hashing, and encoding links.

use axum::{
    Json,
    body::Body,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use md5::Md5;
use percent_encoding::{AsciiSet, CONTROLS, NON_ALPHANUMERIC, percent_decode_str, utf8_percent_encode};
use serde::Deserialize;
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use sha2::{Sha256, Sha512};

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
                    if small { s.to_lowercase() } else { capitalized(s) }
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
}
