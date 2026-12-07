use axum::{
    Json,
    body::Bytes,
    extract::Query,
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{
    DecodeError, Engine,
    engine::general_purpose::{STANDARD, STANDARD_PAD_INDIFFERENT, URL_SAFE_NO_PAD},
};
use serde::Deserialize;
use serde_json::json;

#[derive(Deserialize)]
pub struct EncodeParams {
    /// The URL- and filename-safe alphabet (`-` and `_` instead of `+` and `/`), without `=` padding.
    #[serde(default)]
    url_safe: bool,
    /// Write a `data:` URL with this type instead, e.g. `image/png`, ready for HTML or CSS.
    mime: Option<String>,
}

/// POST /api/base64/encode?url_safe=true — body is the bytes to encode (text or a file).
pub async fn encode(Query(p): Query<EncodeParams>, body: Bytes) -> String {
    match p.mime {
        Some(mime) => format!("data:{mime};base64,{}", STANDARD.encode(&body)),
        None if p.url_safe => URL_SAFE_NO_PAD.encode(&body),
        None => STANDARD.encode(&body),
    }
}

/// POST /api/base64/decode — body is Base64 text or a whole `data:` URL.
/// Responds with the bytes, typed from the `data:` URL, or by looking at them.
pub async fn decode(body: String) -> Response {
    match decode_text(&body) {
        Ok((mime, bytes)) => ([(header::CONTENT_TYPE, mime)], bytes).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

/// Takes either alphabet, with or without padding, and ignores line breaks and spaces.
fn decode_text(text: &str) -> Result<(HeaderValue, Vec<u8>), String> {
    let text = text.trim();
    let (mime, data) = match text.strip_prefix("data:").and_then(|rest| rest.split_once(',')) {
        Some((meta, data)) => match meta.strip_suffix(";base64") {
            Some(mime) => (HeaderValue::from_str(mime).ok().filter(|_| mime.contains('/')), data),
            None => return Err("This data: URL isn't Base64 (it has no \";base64\").".into()),
        },
        None => (None, text),
    };
    let clean: String = data
        .chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '-' => '+',
            '_' => '/',
            c => c,
        })
        .collect();
    if clean.is_empty() {
        return Err("Paste some Base64 first.".into());
    }
    let bytes = STANDARD_PAD_INDIFFERENT.decode(&clean).map_err(|e| match e {
        DecodeError::InvalidByte(_, b) if b.is_ascii_graphic() => format!("Not valid Base64: \"{}\" can't appear in it.", b as char),
        DecodeError::InvalidByte(..) => "Not valid Base64: it has characters that can't appear in it.".into(),
        _ => "Not valid Base64: it looks cut off or has extra characters at the end.".into(),
    })?;
    let mime = mime.unwrap_or_else(|| HeaderValue::from_static(sniff(&bytes)));
    Ok((mime, bytes))
}

/// What the bytes are, for showing them: an image, a PDF, text, or just bytes.
fn sniff(bytes: &[u8]) -> &'static str {
    match image::guess_format(bytes) {
        Ok(format) => format.to_mime_type(),
        _ if bytes.starts_with(b"%PDF-") => "application/pdf",
        _ if std::str::from_utf8(bytes).is_ok() => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decoded(text: &str) -> (String, Vec<u8>) {
        let (mime, bytes) = decode_text(text).unwrap();
        (mime.to_str().unwrap().to_string(), bytes)
    }

    #[test]
    fn decodes_either_alphabet_with_or_without_padding() {
        let text = "Hi? Ünïcode ✓";
        let std = STANDARD.encode(text);
        let url = URL_SAFE_NO_PAD.encode(text);
        assert_ne!(std.trim_end_matches('='), url); // this text needs the characters the alphabets differ on
        for input in [std.clone(), url, format!("  {}\n{}  ", &std[..8], &std[8..])] {
            assert_eq!(decoded(&input), ("text/plain; charset=utf-8".into(), text.as_bytes().to_vec()));
        }
        assert_eq!(decoded("data:image/svg+xml;base64,PHN2Zz4=").0, "image/svg+xml");
        assert_eq!(decoded(&STANDARD.encode([0xff, 0x00, 0xfe])).0, "application/octet-stream");
        assert!(decode_text("abc$").unwrap_err().contains("\"$\""));
        assert!(decode_text("abcde").is_err());
        assert!(decode_text("data:text/plain,hello").unwrap_err().contains("isn't Base64"));
    }
}
