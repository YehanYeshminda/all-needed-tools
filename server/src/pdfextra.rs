//! Locking a PDF with a password, unlocking one, and taking the pictures out of one.

use std::{collections::BTreeMap, collections::HashSet, io::Cursor, sync::Arc};

use axum::{
    Json,
    body::Bytes,
    extract::Query,
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
};
use image::{DynamicImage, GrayImage, ImageFormat, RgbImage};
use lopdf::{
    Dictionary, Document, EncryptionState, EncryptionVersion, LoadOptions, Object, ObjectId, Permissions, StringFormat,
    encryption::crypt_filters::{Aes256CryptFilter, CryptFilter},
};
use percent_encoding::percent_decode_str;
use rand::{RngExt, distr::Alphanumeric};
use serde::Deserialize;
use serde_json::json;
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::pdf::{blocking, load, parse_pages, save};

/// The password, sent percent-encoded in the `X-Password` header so it never ends up in a link or a server log.
fn password(headers: &HeaderMap) -> String {
    let raw = headers.get("x-password").and_then(|v| v.to_str().ok()).unwrap_or("");
    percent_decode_str(raw).decode_utf8_lossy().into_owned()
}

fn file_response(result: Result<(&'static str, String, Vec<u8>), Response>) -> Response {
    match result {
        Ok((kind, name, bytes)) => ([(header::CONTENT_TYPE, kind.to_string()), (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{name}\""))], bytes).into_response(),
        Err(response) => response,
    }
}

// ---- Lock and unlock ----

/// POST /api/pdf/lock-state — body is a PDF. `{state}`: `open` (no password), `restricted` (opens without one, but
/// printing, copying or editing is limited) or `password` (needs one to open).
pub async fn lock_state(body: Bytes) -> Response {
    let job = move || {
        Ok(match Document::load_mem(&body) {
            Ok(doc) if doc.is_encrypted() => "password",
            Ok(doc) if doc.was_encrypted() => "restricted",
            Ok(_) => "open",
            Err(lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_)) => "password",
            Err(_) => return Err("This isn't a valid PDF or is damaged.".to_string()),
        })
    };
    match blocking(job).await {
        Ok(state) => Json(json!({ "state": state })).into_response(),
        Err(response) => response,
    }
}

#[derive(Deserialize)]
pub struct LockParams {
    #[serde(default)]
    print: bool,
    #[serde(default)]
    copy: bool,
    #[serde(default)]
    edit: bool,
}

/// POST /api/pdf/lock?print=true&copy=false&edit=false — body is a PDF, `X-Password` the password it will need to open.
/// AES-256. What isn't allowed is held back by a random owner password nobody gets: only unlocking lifts it.
pub async fn lock_handler(Query(p): Query<LockParams>, headers: HeaderMap, body: Bytes) -> Response {
    let password = password(&headers);
    file_response(blocking(move || lock(&body, &password, &p).map(|pdf| ("application/pdf", "locked.pdf".into(), pdf))).await)
}

fn lock(bytes: &[u8], password: &str, p: &LockParams) -> Result<Vec<u8>, String> {
    if password.is_empty() {
        return Err("Type the password it should ask for.".into());
    }
    let mut doc = load("This PDF", bytes)?;
    // Packed before encrypting: compressing afterwards would squeeze the scrambled bytes and break every stream.
    doc.prune_objects();
    doc.compress();
    // Screen readers may always read the text.
    let mut permissions = Permissions::COPYABLE_FOR_ACCESSIBILITY;
    if p.print {
        permissions |= Permissions::PRINTABLE | Permissions::PRINTABLE_IN_HIGH_QUALITY;
    }
    if p.copy {
        permissions |= Permissions::COPYABLE;
    }
    if p.edit {
        permissions |= Permissions::MODIFIABLE | Permissions::ANNOTABLE | Permissions::FILLABLE | Permissions::ASSEMBLABLE;
    }
    let mut rng = rand::rng();
    let owner: String = (&mut rng).sample_iter(Alphanumeric).take(32).map(char::from).collect();
    let mut key = [0u8; 32];
    rng.fill(&mut key);
    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
        file_encryption_key: &key,
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: &owner,
        user_password: password,
        permissions,
    })
    .map_err(|e| e.to_string())?;
    // An encrypted PDF must have an ID; most do already.
    if doc.trailer.get(b"ID").is_err() {
        let id: [u8; 16] = rng.random();
        doc.trailer.set("ID", vec![Object::String(id.to_vec(), StringFormat::Hexadecimal), Object::String(id.to_vec(), StringFormat::Hexadecimal)]);
    }
    // AES-256 came with PDF 1.7's extensions.
    if doc.version.as_str() < "1.7" {
        doc.version = "1.7".into();
    }
    doc.encrypt(&state).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// POST /api/pdf/unlock — body is a locked PDF, `X-Password` its password (none for one that's only restricted).
/// Responds with the same PDF with no password and no restrictions.
pub async fn unlock_handler(headers: HeaderMap, body: Bytes) -> Response {
    let password = password(&headers);
    file_response(blocking(move || unlock(&body, &password).map(|pdf| ("application/pdf", "unlocked.pdf".into(), pdf))).await)
}

fn unlock(bytes: &[u8], password: &str) -> Result<Vec<u8>, String> {
    let wrong = || if password.is_empty() { "This PDF needs its password to open." } else { "That isn't the password." }.to_string();
    let doc = Document::load_mem_with_options(bytes, LoadOptions::with_password(password)).map_err(|e| match e {
        lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_) => wrong(),
        _ => "This isn't a valid PDF or is damaged.".into(),
    })?;
    if doc.is_encrypted() {
        return Err(wrong());
    }
    if !doc.was_encrypted() {
        return Err("This PDF isn't locked.".into());
    }
    save(doc) // decrypted as it loaded: saved plain
}

// ---- Pictures out of a PDF ----

#[derive(Deserialize)]
pub struct ExtractParams {
    /// Like `1-3,5`. Every page when empty.
    #[serde(default)]
    pages: String,
    /// Start of each file's name.
    #[serde(default = "default_name")]
    name: String,
}

fn default_name() -> String {
    "pdf".into()
}

/// POST /api/pdf/extract-images?pages=1-3&name=report — body is a PDF. Every picture on those pages as it's stored:
/// JPEGs and JPEG 2000s byte for byte, the rest as PNGs. One picture comes back as itself, several as a ZIP.
/// A picture used on several pages comes once; masks and fax-coded scans are left out.
pub async fn extract_handler(Query(p): Query<ExtractParams>, body: Bytes) -> Response {
    file_response(blocking(move || extract(&body, &p)).await)
}

fn extract(bytes: &[u8], p: &ExtractParams) -> Result<(&'static str, String, Vec<u8>), String> {
    let doc = load("This PDF", bytes)?;
    let pages = doc.get_pages();
    let wanted = if p.pages.trim().is_empty() { pages.keys().copied().collect() } else { parse_pages(&p.pages, pages.len() as u32)? };
    let stem: String = p.name.chars().filter(|c| !"\"\\/:*?<>|".contains(*c)).collect();
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    for n in wanted {
        let Some(&id) = pages.get(&n) else { continue };
        let Ok(page) = doc.get_dictionary(id) else { continue };
        let mut on_page = Vec::new();
        images_in(&doc, page, &mut seen, &mut on_page, 0);
        for (i, (ext, data)) in on_page.into_iter().enumerate() {
            found.push((format!("{stem}-page-{n}-{}.{ext}", i + 1), ext, data));
        }
    }
    match found.len() {
        0 => Err("There are no pictures on these pages. (Scanned text drawn as shapes isn't a picture.)".into()),
        1 => {
            let (name, ext, data) = found.remove(0);
            Ok((if ext == "jpg" { "image/jpeg" } else if ext == "png" { "image/png" } else { "image/jp2" }, name, data))
        }
        _ => {
            let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
            for (name, _, data) in found {
                zip.start_file(name, SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).map_err(|e| e.to_string())?;
                std::io::Write::write_all(&mut zip, &data).map_err(|e| e.to_string())?;
            }
            Ok(("application/zip", format!("{stem}-images.zip"), zip.finish().map_err(|e| e.to_string())?.into_inner()))
        }
    }
}

/// The pictures a page or form draws, its forms' too, each only the first time it's met.
fn images_in(doc: &Document, owner: &Dictionary, seen: &mut HashSet<ObjectId>, out: &mut Vec<(&'static str, Vec<u8>)>, depth: u8) {
    // Pages inherit Resources from their parents; forms carry their own.
    let resources = owner.get(b"Resources").ok().or_else(|| {
        let mut node = owner.get(b"Parent").and_then(Object::as_reference).ok();
        while let Some(id) = node {
            let dict = doc.get_dictionary(id).ok()?;
            if let Ok(r) = dict.get(b"Resources") {
                return Some(r);
            }
            node = dict.get(b"Parent").and_then(Object::as_reference).ok();
        }
        None
    });
    let Some(xobjects) = resources.and_then(|r| doc.dereference(r).ok()).and_then(|(_, r)| r.as_dict().ok()).and_then(|r| r.get(b"XObject").ok()).and_then(|x| doc.dereference(x).ok()).and_then(|(_, x)| x.as_dict().ok()) else {
        return;
    };
    for (_, obj) in xobjects.iter() {
        let Ok(id) = obj.as_reference() else { continue };
        if !seen.insert(id) {
            continue;
        }
        let Ok(stream) = doc.get_object(id).and_then(Object::as_stream) else { continue };
        match stream.dict.get(b"Subtype").and_then(Object::as_name) {
            Ok(b"Image") => out.extend(picture(doc, stream)),
            Ok(b"Form") if depth < 8 => images_in(doc, &stream.dict, seen, out, depth + 1),
            _ => {}
        }
    }
}

/// One image XObject as a file: its extension and bytes. None for masks and codings this can't turn into a picture.
fn picture(doc: &Document, stream: &lopdf::Stream) -> Option<(&'static str, Vec<u8>)> {
    let dict = &stream.dict;
    if dict.get(b"ImageMask").and_then(Object::as_bool).unwrap_or(false) {
        return None;
    }
    match stream.filters().unwrap_or_default().as_slice() {
        [b"DCTDecode"] => return Some(("jpg", stream.content.clone())),
        [b"JPXDecode"] => return Some(("jp2", stream.content.clone())),
        _ => {}
    }
    let int = |k: &[u8]| dict.get(k).and_then(|o| doc.dereference(o)).ok().and_then(|(_, o)| o.as_i64().ok());
    let (w, h, bpc) = (int(b"Width")? as usize, int(b"Height")? as usize, int(b"BitsPerComponent").unwrap_or(8) as usize);
    if w == 0 || h == 0 || w * h > 100_000_000 {
        return None;
    }
    let space = color_space(doc, dict.get(b"ColorSpace").ok()?)?;
    let n = space.components();
    // Capped near what the picture needs (a stream can claim to unpack to gigabytes); fails for fax and JBIG2 codings.
    let data = stream.decompressed_content_with_limit((w * n * bpc).div_ceil(8) * h * 2 + 1024).ok()?;
    let raw = samples(&data, w, h, n, bpc, !matches!(space, Space::Indexed(..)))?;
    let (base, raw) = match space {
        Space::Indexed(base, table) => {
            let k = base.components();
            let mut out = Vec::with_capacity(w * h * k);
            for &i in &raw {
                let at = i as usize * k;
                out.extend(table.get(at..at + k).unwrap_or(&[0, 0, 0, 0][..k]));
            }
            (*base, out)
        }
        s => (s, raw),
    };
    let img = match base {
        Space::Gray => DynamicImage::ImageLuma8(GrayImage::from_raw(w as u32, h as u32, raw)?),
        Space::Rgb => DynamicImage::ImageRgb8(RgbImage::from_raw(w as u32, h as u32, raw)?),
        Space::Cmyk => {
            let ink = |c: u8, k: u8| ((255 - c as u32) * (255 - k as u32) / 255) as u8;
            let rgb = raw.chunks_exact(4).flat_map(|p| [ink(p[0], p[3]), ink(p[1], p[3]), ink(p[2], p[3])]).collect();
            DynamicImage::ImageRgb8(RgbImage::from_raw(w as u32, h as u32, rgb)?)
        }
        Space::Indexed(..) => return None,
    };
    let mut png = Vec::new();
    img.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).ok()?;
    Some(("png", png))
}

enum Space {
    Gray,
    Rgb,
    Cmyk,
    /// The base space and its colour table.
    Indexed(Box<Space>, Vec<u8>),
}

impl Space {
    fn components(&self) -> usize {
        match self {
            Space::Gray | Space::Indexed(..) => 1,
            Space::Rgb => 3,
            Space::Cmyk => 4,
        }
    }
}

// ponytail: device, calibrated, ICC and indexed colour cover nearly every PDF picture; Lab, Separation and DeviceN are skipped.
fn color_space(doc: &Document, obj: &Object) -> Option<Space> {
    let (_, obj) = doc.dereference(obj).ok()?;
    let by_name = |n: &[u8]| match n {
        b"DeviceGray" | b"CalGray" | b"G" => Some(Space::Gray),
        b"DeviceRGB" | b"CalRGB" | b"RGB" => Some(Space::Rgb),
        b"DeviceCMYK" | b"CMYK" => Some(Space::Cmyk),
        _ => None,
    };
    match obj {
        Object::Name(n) => by_name(n),
        Object::Array(a) => match a.first()?.as_name().ok()? {
            b"ICCBased" => {
                let (_, icc) = doc.dereference(a.get(1)?).ok()?;
                match icc.as_stream().ok()?.dict.get(b"N").and_then(Object::as_i64).ok()? {
                    1 => Some(Space::Gray),
                    3 => Some(Space::Rgb),
                    4 => Some(Space::Cmyk),
                    _ => None,
                }
            }
            b"Indexed" | b"I" => {
                let base = color_space(doc, a.get(1)?)?;
                let table = match doc.dereference(a.get(3)?).ok()?.1 {
                    Object::String(s, _) => s.clone(),
                    Object::Stream(s) => s.decompressed_content().ok()?,
                    _ => return None,
                };
                Some(Space::Indexed(Box::new(base), table))
            }
            name => by_name(name),
        },
        _ => None,
    }
}

/// Unpacks rows of `n` components at `bpc` bits into a byte each, stretched to 0–255 when `scale` (not for colour-table indexes).
fn samples(data: &[u8], w: usize, h: usize, n: usize, bpc: usize, scale: bool) -> Option<Vec<u8>> {
    let row = (w * n * bpc).div_ceil(8);
    if !matches!(bpc, 1 | 2 | 4 | 8 | 16) || data.len() < row * h {
        return None;
    }
    let max = (1u32 << bpc.min(8)) - 1;
    let mut out = Vec::with_capacity(w * h * n);
    for r in data.chunks_exact(row).take(h) {
        for i in 0..w * n {
            out.push(match bpc {
                8 => r[i],
                16 => r[i * 2],
                _ => {
                    let bit = i * bpc;
                    let v = (r[bit / 8] >> (8 - bpc - bit % 8)) as u32 & max;
                    if scale { (v * 255 / max) as u8 } else { v as u8 }
                }
            });
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use lopdf::{Stream, dictionary};

    use super::*;

    /// A one-page PDF drawing a 2×1 RGB picture (Flate) and a tiny JPEG, the JPEG on the page twice.
    fn sample() -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let mut rgb = Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 2, "Height" => 1, "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8 }, vec![255, 0, 0, 0, 0, 255]);
        rgb.compress().unwrap();
        let rgb = doc.add_object(rgb);
        let mut jpeg = Vec::new();
        DynamicImage::new_rgb8(4, 4).write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();
        let jpeg = doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 4, "Height" => 4, "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8, "Filter" => "DCTDecode" }, jpeg));
        let content = doc.add_object(Stream::new(dictionary! {}, b"q 10 0 0 10 0 0 cm /A Do /B Do /C Do Q".to_vec()));
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 100.into(), 100.into()], "Contents" => content,
            "Resources" => dictionary! { "XObject" => dictionary! { "A" => rgb, "B" => jpeg, "C" => jpeg } },
        });
        doc.objects.insert(pages_id, Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }));
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    #[test]
    fn locks_then_unlocks_with_the_password_only() {
        let pdf = sample();
        let locked = lock(&pdf, "s3cret ü", &LockParams { print: true, copy: false, edit: false }).unwrap();
        assert!(load("x", &locked).unwrap_err().contains("password-protected"));
        assert_eq!(unlock(&locked, "").unwrap_err(), "This PDF needs its password to open.");
        assert_eq!(unlock(&locked, "wrong").unwrap_err(), "That isn't the password.");
        let open = unlock(&locked, "s3cret ü").unwrap();
        let doc = load("x", &open).unwrap();
        assert!(!doc.is_encrypted() && doc.get_pages().len() == 1);
        assert_eq!(unlock(&open, "").unwrap_err(), "This PDF isn't locked.");
        assert!(lock(&pdf, "", &LockParams { print: true, copy: true, edit: true }).is_err());
    }

    #[test]
    fn takes_each_picture_out_once() {
        let pdf = sample();
        let (kind, name, zip) = extract(&pdf, &ExtractParams { pages: String::new(), name: "doc".into() }).unwrap();
        assert_eq!((kind, name.as_str()), ("application/zip", "doc-images.zip"));
        let mut zip = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        let names: Vec<_> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().to_string()).collect();
        assert_eq!(names.len(), 2);
        let png = names.iter().find(|n| n.ends_with(".png")).unwrap();
        let mut bytes = Vec::new();
        std::io::Read::read_to_end(&mut zip.by_name(png).unwrap(), &mut bytes).unwrap();
        let img = image::load_from_memory(&bytes).unwrap().to_rgb8();
        assert_eq!((img.dimensions(), img.get_pixel(0, 0).0, img.get_pixel(1, 0).0), ((2, 1), [255, 0, 0], [0, 0, 255]));
        assert!(names.iter().any(|n| n.ends_with(".jpg")));
    }

    #[test]
    fn unpacks_low_bit_samples() {
        assert_eq!(samples(&[0b1010_0000], 3, 1, 1, 1, true).unwrap(), [255, 0, 255]);
        assert_eq!(samples(&[0x1f], 2, 1, 1, 4, false).unwrap(), [1, 15]);
    }
}
