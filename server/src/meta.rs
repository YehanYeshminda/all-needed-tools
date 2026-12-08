//! Photo metadata: what a photo carries besides the picture (camera, time, place), and a copy without it.
//! The picture's own bytes are copied untouched, so nothing is re-encoded and no quality is lost.

use std::collections::BTreeSet;

use axum::{
    Json,
    body::Bytes,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use exif::{In, Tag, Value};
use serde_json::json;

const UNSUPPORTED: &str = "Use a JPEG, PNG or WebP photo.";

/// The photo without its metadata, and what was taken out.
struct Cleaned {
    bytes: Vec<u8>,
    mime: &'static str,
    /// The EXIF block (a TIFF structure), to say what was in it.
    exif: Option<Vec<u8>>,
    /// Kinds of metadata found: EXIF, XMP, IPTC, Comment, Text…
    found: BTreeSet<&'static str>,
}

/// POST /api/image/metadata — body is a photo. Says what metadata it has, and how big it would be without it.
pub async fn inspect(body: Bytes) -> Response {
    match tokio::task::spawn_blocking(move || clean(&body).map(|c| report(&c, body.len()))).await {
        Ok(Ok(report)) => Json(report).into_response(),
        Ok(Err(msg)) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Could not read this photo." }))).into_response(),
    }
}

/// POST /api/image/strip — body is a photo. Responds with the same photo, minus its metadata (but kept upright).
pub async fn strip(body: Bytes) -> Response {
    match tokio::task::spawn_blocking(move || clean(&body)).await {
        Ok(Ok(c)) => ([(header::CONTENT_TYPE, c.mime)], c.bytes).into_response(),
        Ok(Err(msg)) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Could not read this photo." }))).into_response(),
    }
}

fn clean(input: &[u8]) -> Result<Cleaned, String> {
    if input.starts_with(&[0xFF, 0xD8]) {
        jpeg(input)
    } else if input.starts_with(b"\x89PNG\r\n\x1a\n") {
        png(input)
    } else if input.len() >= 12 && &input[..4] == b"RIFF" && &input[8..12] == b"WEBP" {
        webp(input)
    } else {
        Err(UNSUPPORTED.into())
    }
}

fn jpeg(input: &[u8]) -> Result<Cleaned, String> {
    let damaged = || "This JPEG is damaged.".to_string();
    let mut out = vec![0xFF, 0xD8];
    let (mut exif, mut found) = (None, BTreeSet::new());
    let mut i = 2;
    while i + 1 < input.len() {
        if input[i] != 0xFF {
            return Err(damaged());
        }
        let marker = input[i + 1];
        match marker {
            0xFF => i += 1, // padding before a marker
            0xD9 => {
                out.extend_from_slice(&[0xFF, 0xD9]);
                // Anything after the picture (phones hide extra previews here, each with its own EXIF) is left out.
                if i + 2 < input.len() {
                    found.insert("Extra images");
                }
                break;
            }
            0x01 | 0xD0..=0xD7 => {
                out.extend_from_slice(&input[i..i + 2]);
                i += 2;
            }
            _ => {
                let len = u16::from_be_bytes([*input.get(i + 2).ok_or_else(damaged)?, *input.get(i + 3).ok_or_else(damaged)?]) as usize;
                let end = i + 2 + len;
                if len < 2 || end > input.len() {
                    return Err(damaged());
                }
                let data = &input[i + 4..end];
                let dropped = match marker {
                    0xE1 if data.starts_with(b"Exif\0\0") => {
                        exif.get_or_insert_with(|| data[6..].to_vec());
                        Some("EXIF")
                    }
                    0xE1 if data.starts_with(b"http://ns.adobe.com/") => Some("XMP"),
                    0xED => Some("IPTC"),
                    0xFE => Some("Comment"),
                    // Kept: JFIF, the colour profile, and Adobe's colour flags, all needed to show the picture right.
                    0xE0 | 0xEE => None,
                    0xE2 if data.starts_with(b"ICC_PROFILE\0") => None,
                    // Other app blocks: maker notes, preview indexes, editing history.
                    0xE1..=0xEF => Some("Other"),
                    _ => None,
                };
                match dropped {
                    Some(kind) => _ = found.insert(kind),
                    None => out.extend_from_slice(&input[i..end]),
                }
                i = end;
                if marker == 0xDA {
                    // Compressed picture data runs to the next marker that isn't an escaped 0xFF or a restart marker.
                    let start = i;
                    while i + 1 < input.len() && !(input[i] == 0xFF && !matches!(input[i + 1], 0x00 | 0xD0..=0xD7 | 0xFF)) {
                        i += 1;
                    }
                    let stop = if i + 1 < input.len() { i } else { input.len() };
                    out.extend_from_slice(&input[start..stop]);
                }
            }
        }
    }

    // Keep the photo upright: put back just its orientation, in a tiny EXIF block after JFIF.
    if let Some(turn) = exif.as_deref().and_then(orientation).filter(|&o| o != 1) {
        let mut app1 = vec![0xFF, 0xE1, 0x00, 0x22];
        app1.extend_from_slice(b"Exif\0\0");
        app1.extend_from_slice(&orientation_tiff(turn));
        let at = if out[2..].starts_with(&[0xFF, 0xE0]) { 4 + u16::from_be_bytes([out[4], out[5]]) as usize } else { 2 };
        out.splice(at..at, app1);
    }
    Ok(Cleaned { bytes: out, mime: "image/jpeg", exif, found })
}

fn png(input: &[u8]) -> Result<Cleaned, String> {
    let damaged = || "This PNG is damaged.".to_string();
    let mut out = input[..8].to_vec();
    let (mut exif, mut found) = (None, BTreeSet::new());
    let mut seen_idat = false;
    let mut i = 8;
    while i + 12 <= input.len() {
        let len = u32::from_be_bytes(input[i..i + 4].try_into().unwrap()) as usize;
        let end = i + 12 + len;
        if end > input.len() {
            return Err(damaged());
        }
        let (kind, data) = (&input[i + 4..i + 8], &input[i + 8..i + 8 + len]);
        let dropped = match kind {
            b"eXIf" => {
                exif.get_or_insert_with(|| data.to_vec());
                Some("EXIF")
            }
            b"iTXt" if data.starts_with(b"XML:com.adobe.xmp\0") => Some("XMP"),
            b"tEXt" | b"zTXt" | b"iTXt" => Some("Text"),
            b"tIME" => Some("Date"),
            // Content credentials (C2PA): who made or edited it, with what. In a JPEG they're an app block, removed above.
            b"caBX" => Some("Credentials"),
            _ => None,
        };
        if kind == b"IDAT" && !seen_idat {
            seen_idat = true;
            // Keep the photo upright: a tiny eXIf chunk with just its orientation, before the picture data.
            if let Some(turn) = exif.as_deref().and_then(orientation).filter(|&o| o != 1) {
                let tiff = orientation_tiff(turn);
                out.extend_from_slice(&(tiff.len() as u32).to_be_bytes());
                let start = out.len();
                out.extend_from_slice(b"eXIf");
                out.extend_from_slice(&tiff);
                let crc = crc32fast::hash(&out[start..]);
                out.extend_from_slice(&crc.to_be_bytes());
            }
        }
        match dropped {
            Some(what) => _ = found.insert(what),
            None => out.extend_from_slice(&input[i..end]),
        }
        i = end;
        if kind == b"IEND" {
            break;
        }
    }
    Ok(Cleaned { bytes: out, mime: "image/png", exif, found })
}

fn webp(input: &[u8]) -> Result<Cleaned, String> {
    let mut chunks = Vec::new();
    let (mut exif, mut found) = (None, BTreeSet::new());
    let mut i = 12;
    while i + 8 <= input.len() {
        let size = u32::from_le_bytes(input[i + 4..i + 8].try_into().unwrap()) as usize;
        let end = (i + 8 + size + (size & 1)).min(input.len());
        let (kind, data) = (&input[i..i + 4], &input[i + 8..(i + 8 + size).min(input.len())]);
        match kind {
            b"EXIF" => {
                exif.get_or_insert_with(|| data.strip_prefix(b"Exif\0\0").unwrap_or(data).to_vec());
                found.insert("EXIF");
            }
            b"XMP " => {
                found.insert("XMP");
            }
            b"C2PA" => {
                found.insert("Credentials");
            }
            _ => chunks.extend_from_slice(&input[i..end]),
        }
        i = end;
    }
    // The extended header says which extras follow: no longer EXIF (bit 3) or XMP (bit 2).
    if chunks.starts_with(b"VP8X") && chunks.len() > 8 {
        chunks[8] &= !0x0C;
    }
    let mut out = b"RIFF".to_vec();
    out.extend_from_slice(&((chunks.len() + 4) as u32).to_le_bytes());
    out.extend_from_slice(b"WEBP");
    out.extend_from_slice(&chunks);
    Ok(Cleaned { bytes: out, mime: "image/webp", exif, found })
}

/// The EXIF orientation (1 is upright; 2–8 are turns and mirrors).
fn orientation(tiff: &[u8]) -> Option<u32> {
    let exif = exif::Reader::new().read_raw(tiff.to_vec()).ok()?;
    exif.get_field(Tag::Orientation, In::PRIMARY)?.value.get_uint(0)
}

/// The smallest EXIF (TIFF) block there is: one entry, the orientation.
fn orientation_tiff(turn: u32) -> Vec<u8> {
    let mut t = b"MM\0\x2A\0\0\0\x08\0\x01".to_vec(); // big-endian TIFF, first directory at 8, one entry
    t.extend_from_slice(&[0x01, 0x12, 0x00, 0x03, 0, 0, 0, 1]); // tag 0x0112 Orientation, type SHORT, count 1
    t.extend_from_slice(&(turn as u16).to_be_bytes());
    t.extend_from_slice(&[0, 0, 0, 0, 0, 0]); // value padding, then no next directory
    t
}

/// What the cleaned photo had: the EXIF fields people care about, where it was taken, and the size saved.
fn report(c: &Cleaned, size: usize) -> serde_json::Value {
    let parsed = c.exif.as_ref().and_then(|t| exif::Reader::new().read_raw(t.clone()).ok());
    let mut fields = Vec::new();
    let mut location = None;
    let mut total = 0;
    let mut found = c.found.clone();
    if let Some(exif) = &parsed {
        // The orientation is kept on purpose, so on its own it isn't something to remove.
        total = exif.fields().filter(|f| f.tag != Tag::Orientation).count();
        if total == 0 {
            found.remove("EXIF");
        }
        let text = |tag| exif.get_field(tag, In::PRIMARY).map(|f| f.display_value().with_unit(exif).to_string().trim_matches('"').trim().to_string()).filter(|v| !v.is_empty());
        for (tag, label) in [
            (Tag::Make, "Camera maker"),
            (Tag::Model, "Camera"),
            (Tag::LensModel, "Lens"),
            (Tag::BodySerialNumber, "Camera serial number"),
            (Tag::DateTimeOriginal, "Taken"),
            (Tag::Software, "Software"),
            (Tag::Artist, "Artist"),
            (Tag::Copyright, "Copyright"),
            (Tag::ImageDescription, "Description"),
            (Tag::GPSAltitude, "Altitude"),
        ] {
            if let Some(value) = text(tag) {
                fields.push(json!({ "label": label, "value": value }));
            }
        }
        // Degrees, minutes, seconds and a hemisphere, as one signed decimal.
        let coord = |tag, hemi: Tag, negative: &str| {
            let Value::Rational(dms) = &exif.get_field(tag, In::PRIMARY)?.value else { return None };
            let deg = dms.iter().zip([1.0, 60.0, 3600.0]).map(|(r, d)| r.to_f64() / d).sum::<f64>();
            let sign = if text(hemi).is_some_and(|h| h.starts_with(negative)) { -1.0 } else { 1.0 };
            Some((deg * sign * 1e5).round() / 1e5).filter(|v| v.is_finite())
        };
        if let (Some(lat), Some(lon)) = (coord(Tag::GPSLatitude, Tag::GPSLatitudeRef, "S"), coord(Tag::GPSLongitude, Tag::GPSLongitudeRef, "W")) {
            location = Some([lat, lon]);
        }
    }
    json!({
        "found": found,
        "fields": fields,
        "location": location,
        "exif_fields": total,
        "size": size,
        "cleaned_size": c.bytes.len(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A TIFF block with an orientation and a GPS position (51° 30′ N, 0° 7′ 30″ W).
    fn exif_with_gps(turn: u16) -> Vec<u8> {
        let mut t = b"MM\0\x2A\0\0\0\x08".to_vec();
        // IFD0 at 8: 2 entries (Orientation, GPS IFD pointer), next IFD 0. Ends at 8 + 2 + 24 + 4 = 38.
        t.extend_from_slice(&[0, 2]);
        t.extend_from_slice(&[0x01, 0x12, 0, 3, 0, 0, 0, 1]);
        t.extend_from_slice(&turn.to_be_bytes());
        t.extend_from_slice(&[0, 0]);
        t.extend_from_slice(&[0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38]);
        t.extend_from_slice(&[0, 0, 0, 0]);
        // GPS IFD at 38: 4 entries, next 0. Ends at 38 + 2 + 48 + 4 = 92, where the rationals go.
        t.extend_from_slice(&[0, 4]);
        t.extend_from_slice(&[0, 1, 0, 2, 0, 0, 0, 2, b'N', 0, 0, 0]);
        t.extend_from_slice(&[0, 2, 0, 5, 0, 0, 0, 3, 0, 0, 0, 92]);
        t.extend_from_slice(&[0, 3, 0, 2, 0, 0, 0, 2, b'W', 0, 0, 0]);
        t.extend_from_slice(&[0, 4, 0, 5, 0, 0, 0, 3, 0, 0, 0, 116]);
        t.extend_from_slice(&[0, 0, 0, 0]);
        for (n, d) in [(51, 1), (30, 1), (0, 1), (0, 1), (7, 1), (30, 1)] {
            t.extend_from_slice(&(n as u32).to_be_bytes());
            t.extend_from_slice(&(d as u32).to_be_bytes());
        }
        t
    }

    fn jpeg_with(tiff: &[u8]) -> Vec<u8> {
        let img = image::RgbImage::from_pixel(8, 8, image::Rgb([200, 30, 30]));
        let mut plain = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut std::io::Cursor::new(&mut plain), image::ImageFormat::Jpeg).unwrap();
        // SOI, then APP1 EXIF, a comment, then the rest of the file; and a hidden extra picture after the end.
        let mut out = plain[..2].to_vec();
        let mut app1 = b"Exif\0\0".to_vec();
        app1.extend_from_slice(tiff);
        out.extend_from_slice(&[0xFF, 0xE1]);
        out.extend_from_slice(&((app1.len() + 2) as u16).to_be_bytes());
        out.extend_from_slice(&app1);
        out.extend_from_slice(&[0xFF, 0xFE, 0, 7, b'h', b'e', b'l', b'l', b'o']);
        out.extend_from_slice(&plain[2..]);
        out.extend_from_slice(&plain);
        out
    }

    #[test]
    fn finds_and_strips_jpeg_metadata_but_keeps_it_upright() {
        let photo = jpeg_with(&exif_with_gps(6));
        let c = clean(&photo).unwrap();
        let r = report(&c, photo.len());
        assert_eq!(r["location"], json!([51.5, -0.125]));
        assert_eq!(r["found"], json!(["Comment", "EXIF", "Extra images"]));

        let again = clean(&c.bytes).unwrap();
        assert_eq!(again.exif.as_deref().and_then(orientation), Some(6)); // only the orientation is left,
        assert_eq!(report(&again, 0)["found"], json!([])); // which doesn't count as something to remove
        assert_eq!(again.bytes, c.bytes); // and cleaning twice changes nothing
        // The picture still decodes, and its pixels are untouched.
        let before = image::load_from_memory(&photo).unwrap().to_rgb8();
        let after = image::load_from_memory(&c.bytes).unwrap().to_rgb8();
        assert_eq!(before, after);

        // Upright photos get no EXIF back at all.
        assert!(clean(&clean(&jpeg_with(&exif_with_gps(1))).unwrap().bytes).unwrap().found.is_empty());
        assert_eq!(clean(b"GIF89a").err().unwrap(), UNSUPPORTED);
    }

    #[test]
    fn strips_png_and_webp() {
        let img = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(4, 4, image::Rgb([1, 2, 3])));
        let mut png = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
        // A tEXt chunk and an eXIf chunk with a position, just after IHDR (8 + 25 bytes in).
        let chunk = |kind: &[u8], data: &[u8]| {
            let mut c = (data.len() as u32).to_be_bytes().to_vec();
            c.extend_from_slice(kind);
            c.extend_from_slice(data);
            c.extend_from_slice(&crc32fast::hash(&c[4..]).to_be_bytes());
            c
        };
        let mut tagged = png[..33].to_vec();
        tagged.extend(chunk(b"tEXt", b"Author\0Me"));
        tagged.extend(chunk(b"eXIf", &exif_with_gps(1)));
        tagged.extend_from_slice(&png[33..]);
        let c = clean(&tagged).unwrap();
        assert_eq!(report(&c, 0)["location"], json!([51.5, -0.125]));
        assert_eq!(c.bytes, png);

        let mut webp = Vec::new();
        img.write_to(&mut std::io::Cursor::new(&mut webp), image::ImageFormat::WebP).unwrap();
        let mut with_exif = webp.clone();
        let tiff = exif_with_gps(1);
        with_exif.extend_from_slice(b"EXIF");
        with_exif.extend_from_slice(&(tiff.len() as u32).to_le_bytes());
        with_exif.extend_from_slice(&tiff);
        let riff = (with_exif.len() - 8) as u32;
        with_exif[4..8].copy_from_slice(&riff.to_le_bytes());
        let c = clean(&with_exif).unwrap();
        assert!(c.found.contains("EXIF"));
        assert_eq!(c.bytes, webp);
    }
}
