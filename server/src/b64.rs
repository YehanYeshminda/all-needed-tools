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

/// Request size limit for encoding and decoding: room for a 4K photo or a long PDF, or the Base64 of one.
pub const MAX_BYTES: usize = 50 * 1024 * 1024;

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
/// Responds with the bytes, typed by what they turn out to be (or the `data:` URL's type), and named `decoded.<ext>`.
pub async fn decode(body: String) -> Response {
    match decode_text(&body) {
        Ok((mime, ext, bytes)) => ([(header::CONTENT_TYPE, mime), (header::CONTENT_DISPOSITION, format!("inline; filename=\"decoded.{ext}\""))], bytes).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

/// Takes either alphabet, with or without padding, and ignores line breaks and spaces.
/// Gives the type, the file extension and the bytes.
fn decode_text(text: &str) -> Result<(String, String, Vec<u8>), String> {
    let text = text.trim();
    let (mime, data) = match text.strip_prefix("data:").and_then(|rest| rest.split_once(',')) {
        Some((meta, data)) => match meta.strip_suffix(";base64") {
            Some(mime) => (Some(mime).filter(|m| m.contains('/') && HeaderValue::from_str(m).is_ok()), data),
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
    let (mime, ext) = identify(&bytes, mime);
    Ok((mime, ext, bytes))
}

/// What the bytes are and the extension for a file of them. The bytes decide when they start like a known format
/// (an attachment labelled application/octet-stream is still a PDF); otherwise the `data:` URL's type does, which is
/// how CSV or JSON tell themselves apart from plain text.
fn identify(bytes: &[u8], given: Option<&str>) -> (String, String) {
    let text = std::str::from_utf8(bytes).ok();
    if text.is_some_and(|t| t.trim_start().starts_with("<svg") || t.trim_start().starts_with("<?xml") && t[..t.len().min(1024)].contains("<svg")) {
        return ("image/svg+xml".into(), "svg".into());
    }
    // Text can start like a binary format by chance ("MZ…" is a Windows program), so for text trust only formats that are text-like themselves.
    let known = infer::get(bytes).filter(|kind| text.is_none() || kind.matcher_type() == infer::MatcherType::Text || matches!(kind.extension(), "pdf" | "rtf" | "ps"));
    if let Some(kind) = known {
        // Office files are ZIPs, and some don't order their parts the way infer expects, so look at what's inside.
        if kind.extension() == "zip"
            && let Some((mime, ext)) = office(bytes)
        {
            return (mime.into(), ext.into());
        }
        return (kind.mime_type().into(), kind.extension().into());
    }
    let fallback = if text.is_some() { "txt" } else { "bin" };
    match given.filter(|mime| !mime.ends_with("/octet-stream")) {
        Some(mime) => (mime.into(), extension(mime).unwrap_or(fallback.into())),
        None if text.is_some() => ("text/plain; charset=utf-8".into(), "txt".into()),
        None => ("application/octet-stream".into(), "bin".into()),
    }
}

/// Which Office file a ZIP is, by the part only that kind has.
fn office(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    let zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).ok()?;
    [
        ("word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"),
        ("xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"),
        ("xl/workbook.bin", "application/vnd.ms-excel.sheet.binary.macroEnabled.12", "xlsb"),
        ("ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx"),
    ]
    .into_iter()
    .find(|(part, ..)| zip.index_for_name(part).is_some())
    .map(|(_, mime, ext)| (mime, ext))
}

/// An extension from a type like `text/csv`: its subtype, when that's a short plain word.
fn extension(mime: &str) -> Option<String> {
    let sub = mime.split(';').next()?.split_once('/')?.1.trim().to_ascii_lowercase();
    let sub = sub.strip_prefix("x-").unwrap_or(&sub);
    let ext = match sub {
        "plain" => "txt",
        "jpeg" => "jpg",
        "javascript" => "js",
        "markdown" => "md",
        "svg+xml" => "svg",
        s if (1..=5).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric()) => s,
        _ => return None,
    };
    Some(ext.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Write};
    use zip::{ZipWriter, write::SimpleFileOptions};

    fn decoded(text: &str) -> (String, Vec<u8>) {
        let (mime, _, bytes) = decode_text(text).unwrap();
        (mime, bytes)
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

    #[test]
    fn names_what_it_decoded() {
        let named = |bytes: &[u8], given: Option<&str>| identify(bytes, given);
        let pair = |mime: &str, ext: &str| (mime.to_string(), ext.to_string());
        let pdf = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF".as_slice();
        assert_eq!(named(pdf, None), pair("application/pdf", "pdf"));
        assert_eq!(named(pdf, Some("application/octet-stream")), pair("application/pdf", "pdf")); // the bytes know better
        assert_eq!(named(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR", None), pair("image/png", "png"));
        assert_eq!(named(b"<svg xmlns='http://www.w3.org/2000/svg'/>", None), pair("image/svg+xml", "svg"));

        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        zip.start_file("word/document.xml", SimpleFileOptions::default()).unwrap();
        zip.write_all(b"<w:document/>").unwrap();
        let docx = zip.finish().unwrap().into_inner();
        assert_eq!(named(&docx, Some("application/octet-stream")).1, "docx");
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for part in ["docProps/app.xml", "ppt/presentation.xml"] {
            zip.start_file(part, SimpleFileOptions::default()).unwrap();
            zip.write_all(b"<x/>").unwrap();
        }
        assert_eq!(named(&zip.finish().unwrap().into_inner(), None).1, "pptx");

        // Text is text, even when it starts like a program; a data: URL's type names it.
        assert_eq!(named(b"MZ is a postcode area", None), pair("text/plain; charset=utf-8", "txt"));
        assert_eq!(named(b"a,b\n1,2", Some("text/csv")), pair("text/csv", "csv"));
        assert_eq!(named(b"{}", Some("application/json")), pair("application/json", "json"));
        assert_eq!(named(b"x", Some("application/vnd.something-long")).1, "txt");
        assert_eq!(named(&[0xff, 0xfe, 0x00], Some("application/octet-stream")), pair("application/octet-stream", "bin"));
        assert_eq!(decode_text("data:application/pdf;base64,JVBERi0xLjcK").unwrap().1, "pdf");
    }
}
