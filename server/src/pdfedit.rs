//! Making PDFs from pictures, making PDFs smaller, stamping page numbers and watermarks on them, and signing them.

use std::{
    collections::{HashMap, HashSet, hash_map::Entry},
    io::{Cursor, Write},
    sync::atomic::{AtomicUsize, Ordering},
};

use axum::{
    body::Bytes,
    extract::{Multipart, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use flate2::{Compression, write::ZlibEncoder};
use image::{
    DynamicImage, GrayImage, ImageDecoder, ImageFormat, ImageReader, RgbImage,
    codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder},
    imageops,
    metadata::Orientation,
};
use lopdf::{Dictionary, Document, Object, ObjectId, Stream, StringFormat, content::Content, dictionary};
use serde::Deserialize;

use crate::{
    img,
    pdf::{blocking, cores, error, files, load, parse_pages, save, with_inherited_attributes},
};

/// Most pictures one PDF can be made from.
pub const MAX_IMAGES: usize = 100;

fn pdf_response(result: Result<Vec<u8>, Response>) -> Response {
    match result {
        Ok(pdf) => ([(header::CONTENT_TYPE, "application/pdf")], pdf).into_response(),
        Err(response) => response,
    }
}

// ---- Pictures to PDF ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Paper {
    /// Each page the size of its picture.
    #[default]
    Fit,
    A4,
    Letter,
}

#[derive(Deserialize, Clone, Copy)]
pub struct MakeParams {
    #[serde(default)]
    paper: Paper,
    /// White space around each picture, in points (72 to an inch).
    #[serde(default)]
    margin: f32,
}

/// POST /api/pdf/from-images?paper=a4&margin=36 — multipart form, one `files` part per picture, a page each in the order sent.
pub async fn from_images(Query(p): Query<MakeParams>, form: Multipart) -> Response {
    let files = match files(form, MAX_IMAGES, &format!("You can put up to {MAX_IMAGES} pictures in one PDF.")).await {
        Ok(files) => files,
        Err(response) => return response,
    };
    if files.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Add at least one picture.");
    }
    pdf_response(blocking(move || make(&files, p)).await)
}

fn make(files: &[(String, Bytes)], p: MakeParams) -> Result<Vec<u8>, String> {
    let margin = p.margin.clamp(0.0, 144.0);
    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let mut kids = Vec::new();
    for (name, bytes) in files {
        let (width, height, turn, image) = picture(bytes).map_err(|e| format!("{name}: {e}"))?;
        // ponytail: every picture is taken as 96 DPI; read the file's own DPI if printed sizes matter.
        let (w, h) = (width as f32 * 0.75, height as f32 * 0.75);
        let (pw, ph) = match p.paper {
            Paper::Fit => (w + 2.0 * margin, h + 2.0 * margin),
            paper => {
                let (short, long) = if paper == Paper::A4 { (595.28, 841.89) } else { (612.0, 792.0) };
                if w > h { (long, short) } else { (short, long) }
            }
        };
        // Shrunk to fit inside the margins, never enlarged (small pictures would blur), and centred.
        let s = ((pw - 2.0 * margin) / w).min((ph - 2.0 * margin) / h).min(1.0);
        let (dw, dh) = (w * s, h * s);
        let content = format!("q {dw:.3} 0 0 {dh:.3} {:.3} {:.3} cm {turn}/Im0 Do Q", (pw - dw) / 2.0, (ph - dh) / 2.0);
        let image_id = doc.add_object(image);
        let content_id = doc.add_object(Stream::new(Dictionary::new(), content.into_bytes()));
        kids.push(Object::Reference(doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), pw.into(), ph.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => image_id } },
            "Contents" => content_id,
        })));
    }
    let count = kids.len() as i64;
    doc.objects.insert(pages_id, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }.into());
    let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    doc.trailer.set("Root", catalog_id);
    save(doc)
}

/// A picture as a PDF image: its size in pixels as it shows, the instruction that turns it upright, and the picture. JPEGs
/// and most PNGs go in as they are, so they lose nothing and add only their own size. The rest is decoded: photos from WebP
/// become JPEGs (they were already lossy), anything else is stored losslessly.
fn picture(bytes: &[u8]) -> Result<(u32, u32, &'static str, Stream), String> {
    let (format, _, img) = img::decode(bytes)?;
    let (width, height) = (img.width(), img.height());
    let stored = orientation(bytes);
    if format == Some(ImageFormat::Jpeg) {
        let space = match jpeg_components(bytes) {
            Some(1) => Some("DeviceGray"),
            Some(3) => Some("DeviceRGB"),
            _ => None, // CMYK: decoded below instead
        };
        if let Some(space) = space {
            // A phone held upright stores its photo lying down with a note to turn it: the page does the turning.
            let (turn, sideways) = match stored {
                Orientation::NoTransforms => ("", false),
                Orientation::FlipHorizontal => ("-1 0 0 1 1 0 cm ", false),
                Orientation::Rotate180 => ("-1 0 0 -1 1 1 cm ", false),
                Orientation::FlipVertical => ("1 0 0 -1 0 1 cm ", false),
                Orientation::Rotate90FlipH => ("0 -1 -1 0 1 1 cm ", true),
                Orientation::Rotate90 => ("0 -1 1 0 0 1 cm ", true),
                Orientation::Rotate270FlipH => ("0 1 1 0 0 0 cm ", true),
                Orientation::Rotate270 => ("0 1 -1 0 1 0 cm ", true),
            };
            let (w, h) = if sideways { (height, width) } else { (width, height) };
            return Ok((width, height, turn, jpeg_image(bytes.to_vec(), w, h, space)));
        }
    }
    if format == Some(ImageFormat::Png) && stored == Orientation::NoTransforms {
        if let Some(image) = png_image(bytes) {
            return Ok((width, height, "", image));
        }
    }
    let rgb = DynamicImage::ImageRgb8(img::flatten_on_white(&img));
    let flat = if img.color().has_color() { rgb } else { DynamicImage::ImageLuma8(rgb.to_luma8()) };
    // A lossy WebP names its data "VP8 " (lossless is "VP8L"). See-through ones too: on white they're as good as a JPEG.
    if format == Some(ImageFormat::WebP) && bytes.windows(4).take(4096).any(|w| w == b"VP8 ") {
        let space = if flat.color().has_color() { "DeviceRGB" } else { "DeviceGray" };
        return Ok((width, height, "", jpeg_image(img::encode_quick(&flat, img::Format::Jpeg, 92)?, width, height, space)));
    }
    let mut png = Vec::new();
    flat.write_with_encoder(PngEncoder::new_with_quality(&mut png, CompressionType::Fast, PngFilter::Adaptive)).map_err(|e| e.to_string())?;
    Ok((width, height, "", png_image(&png).ok_or("Couldn't store this picture.")?))
}

fn image_dict(w: u32, h: u32, space: impl Into<Object>, bits: u8) -> Dictionary {
    dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => w as i64, "Height" => h as i64, "ColorSpace" => space.into(), "BitsPerComponent" => bits as i64 }
}

fn jpeg_image(jpeg: Vec<u8>, w: u32, h: u32, space: &str) -> Stream {
    let mut dict = image_dict(w, h, space, 8);
    dict.set("Filter", "DCTDecode");
    Stream::new(dict, jpeg).with_compression(false)
}

/// A PNG's own compressed data as a PDF image, which can hold it unchanged. None for the kinds it can't: see-through,
/// interlaced or 16-bit ones.
fn png_image(png: &[u8]) -> Option<Stream> {
    let (mut head, mut palette, mut data) = (None, None, Vec::new());
    let mut rest = png.strip_prefix(b"\x89PNG\r\n\x1a\n")?;
    while rest.len() >= 12 {
        let size = u32::from_be_bytes(rest[..4].try_into().ok()?) as usize;
        let (kind, body) = (&rest[4..8], rest.get(8..8 + size)?);
        match kind {
            b"IHDR" => head = Some(body),
            b"PLTE" => palette = Some(body.to_vec()),
            b"IDAT" => data.extend_from_slice(body),
            b"tRNS" => return None,
            b"IEND" => break,
            _ => {}
        }
        rest = rest.get(12 + size..)?;
    }
    let head = head.filter(|h| h.len() == 13)?;
    let side = |i: usize| u32::from_be_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
    let (w, h, bits) = (side(0), side(4), head[8]);
    let (space, colors): (Object, i64) = match head[9] {
        0 => ("DeviceGray".into(), 1),
        2 => ("DeviceRGB".into(), 3),
        3 => {
            let palette = palette?;
            let last = (palette.len() / 3).checked_sub(1)? as i64;
            (vec!["Indexed".into(), "DeviceRGB".into(), last.into(), Object::String(palette, StringFormat::Hexadecimal)].into(), 1)
        }
        _ => return None,
    };
    if bits > 8 || head[12] != 0 {
        return None;
    }
    let mut dict = image_dict(w, h, space, bits);
    dict.set("Filter", "FlateDecode");
    // 15: each row says how it was filtered, as PNG's rows do.
    dict.set("DecodeParms", dictionary! { "Predictor" => 15, "Colors" => colors, "BitsPerComponent" => bits as i64, "Columns" => w as i64 });
    Some(Stream::new(dict, data).with_compression(false))
}

/// How a picture has to be turned to show upright.
fn orientation(bytes: &[u8]) -> Orientation {
    ImageReader::new(Cursor::new(bytes)).with_guessed_format().ok().and_then(|r| r.into_decoder().ok()).and_then(|mut d| d.orientation().ok()).unwrap_or(Orientation::NoTransforms)
}

/// How many colour components a JPEG's frame header says it has: 1 grey, 3 colour, 4 CMYK.
fn jpeg_components(b: &[u8]) -> Option<u8> {
    let mut i = 2; // past the start-of-image marker
    while i + 9 < b.len() {
        if b[i] != 0xFF {
            return None;
        }
        let marker = b[i + 1];
        if marker == 0xFF {
            i += 1; // fill byte
            continue;
        }
        // Start-of-frame markers, apart from the ones that share their range (DHT, JPG, DAC).
        if (0xC0..=0xCF).contains(&marker) && !matches!(marker, 0xC4 | 0xC8 | 0xCC) {
            return Some(b[i + 9]);
        }
        i += 2 + u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
    }
    None
}

// ---- Compress ----

#[derive(Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "lowercase")]
enum Level {
    Light,
    #[default]
    Balanced,
    Strong,
}

#[derive(Deserialize)]
pub struct CompressParams {
    #[serde(default)]
    level: Level,
    /// Pick the level instead: the gentlest that comes out no bigger than this many bytes.
    max_bytes: Option<usize>,
}

/// POST /api/pdf/compress?level=balanced (or max_bytes=5000000) — body is one PDF. Responds with it made smaller, or as it
/// was if it can't be. One that can't get under `max_bytes` comes back as small as it gets.
pub async fn compress_handler(Query(p): Query<CompressParams>, body: Bytes) -> Response {
    pdf_response(blocking(move || p.max_bytes.map_or_else(|| compress(&body, p.level), |max| compress_to(&body, max))).await)
}

/// How far pictures are brought down: to `dpi` at the biggest size they're drawn on a page (Acrobat's "standard" is 150),
/// and never past `max_side` pixels either way, which also covers pictures drawn somewhere this can't follow.
#[derive(Clone, Copy)]
struct Squeeze {
    dpi: f32,
    max_side: u32,
    quality: u8,
    /// JPEGs a fifth bigger, in a fraction of the time: for finding out, not for keeping.
    quick: bool,
}

fn compress(bytes: &[u8], level: Level) -> Result<Vec<u8>, String> {
    let (dpi, max_side, quality) = match level {
        Level::Light => (200.0, 2400, 80),
        Level::Balanced => (150.0, 1600, 68),
        Level::Strong => (100.0, 1000, 50),
    };
    let doc = tidy(bytes)?;
    let out = squeeze(&doc, &drawn_sizes(&doc), Squeeze { dpi, max_side, quality, quick: false })?;
    Ok(if out.len() < bytes.len() { out } else { bytes.to_vec() })
}

/// The PDF squeezed as gently as fits in `max` bytes, over 13 steps from print quality down to barely readable.
fn compress_to(bytes: &[u8], max: usize) -> Result<Vec<u8>, String> {
    const LAST: u8 = 12;
    if bytes.len() <= max {
        return Ok(bytes.to_vec());
    }
    let doc = tidy(bytes)?;
    let drawn = drawn_sizes(&doc);
    let at = |step: u8, quick: bool| {
        let t = step as f32 / LAST as f32;
        let dpi = 300.0 * 0.24f32.powf(t); // 300 to 72
        squeeze(&doc, &drawn, Squeeze { dpi, max_side: (dpi * 12.0) as u32, quality: (88.0 - 48.0 * t) as u8, quick })
    };
    // Quick tries, which come out about a fifth too big, find about where to look by halving.
    let (mut low, mut high) = (0, LAST);
    while low < high {
        let step = (low + high) / 2;
        if at(step, true)?.len() as f64 * 0.8 <= max as f64 { high = step } else { low = step + 1 }
    }
    // Then properly: harsher until it fits, or one step gentler if there's room for it.
    let mut step = low;
    let mut out = at(step, false)?;
    while out.len() > max && step < LAST {
        step += 1;
        out = at(step, false)?;
    }
    if step == low && step > 0 && out.len() * 6 / 5 < max {
        out = Some(at(step - 1, false)?).filter(|gentler| gentler.len() <= max).unwrap_or(out);
    }
    Ok(if out.len() < bytes.len() { out } else { bytes.to_vec() })
}

/// The PDF without what nobody sees or what's in it twice.
fn tidy(bytes: &[u8]) -> Result<Document, String> {
    let mut doc = load("This file", bytes)?;
    drop_hidden_extras(&mut doc);
    merge_duplicates(&mut doc);
    Ok(doc)
}

/// The PDF saved with its pictures brought down. `drawn` is how big each shows, from `drawn_sizes`.
fn squeeze(doc: &Document, drawn: &HashMap<ObjectId, (f32, f32)>, to: Squeeze) -> Result<Vec<u8>, String> {
    // Soft masks (transparency) stay as they are: JPEG would fringe their edges.
    let masks: HashSet<ObjectId> = doc.objects.values().filter_map(|o| o.as_stream().ok()?.dict.get(b"SMask").ok()?.as_reference().ok()).collect();
    let pictures: Vec<(ObjectId, &Stream)> = doc
        .objects
        .iter()
        .filter(|(id, _)| !masks.contains(id))
        .filter_map(|(&id, o)| Some((id, o.as_stream().ok()?)))
        .filter(|(_, s)| s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image"))
        .collect();
    // Decoding and re-encoding pictures is the slow part: on every core.
    let next = AtomicUsize::new(0);
    let smaller: Vec<(ObjectId, Stream)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..cores().min(pictures.len()))
            .map(|_| {
                s.spawn(|| {
                    let mut done = Vec::new();
                    while let Some(&(id, stream)) = pictures.get(next.fetch_add(1, Ordering::Relaxed)) {
                        done.extend(shrink(doc, stream, drawn.get(&id).copied(), to).map(|new| (id, new)));
                    }
                    done
                })
            })
            .collect();
        workers.into_iter().flat_map(|w| w.join().unwrap_or_default()).collect()
    });
    let mut doc = doc.clone();
    for (id, stream) in smaller {
        doc.objects.insert(id, Object::Stream(stream));
    }
    doc.prune_objects();
    doc.compress();
    let mut out = Vec::new();
    // Object streams pack the many small objects (fonts, page dictionaries) together, compressed.
    doc.save_modern(&mut out).map_err(|e| e.to_string())?;
    Ok(out)
}

/// The picture as a smaller JPEG, or None to leave it as it is. `drawn` is its biggest size on a page, in inches.
fn shrink(doc: &Document, s: &Stream, drawn: Option<(f32, f32)>, Squeeze { dpi, max_side, quality, quick }: Squeeze) -> Option<Stream> {
    let d = &s.dict;
    let int = |key: &[u8]| doc.dereference(d.get(key).ok()?).ok()?.1.as_i64().ok();
    let (w, h) = (u32::try_from(int(b"Width")?).ok()?, u32::try_from(int(b"Height")?).ok()?);
    let mask = d.get(b"ImageMask").and_then(Object::as_bool).unwrap_or(false);
    // Small pictures aren't worth it, and odd ones (inverted, 1-bit, huge) are left alone.
    if int(b"BitsPerComponent")? != 8 || mask || d.has(b"Decode") || s.content.len() < 20_000 || w as u64 * h as u64 > 60_000_000 {
        return None;
    }
    let components = match doc.dereference(d.get(b"ColorSpace").ok()?).ok()?.1 {
        Object::Name(n) if n == b"DeviceRGB" => 3,
        Object::Name(n) if n == b"DeviceGray" => 1,
        Object::Array(a) if a.first().and_then(|o| o.as_name().ok()) == Some(b"ICCBased") => doc.dereference(a.get(1)?).ok()?.1.as_stream().ok()?.dict.get(b"N").ok()?.as_i64().ok()?,
        _ => return None, // CMYK, indexed, Lab…
    };
    let filters: Vec<&[u8]> = match d.get(b"Filter") {
        Ok(Object::Name(n)) => vec![n],
        Ok(Object::Array(a)) => a.iter().filter_map(|o| o.as_name().ok()).collect(),
        _ => vec![],
    };
    let img = match (filters.as_slice(), components) {
        ([b"DCTDecode"], 1 | 3) if jpeg_components(&s.content)? as i64 == components => image::load_from_memory_with_format(&s.content, ImageFormat::Jpeg).ok()?,
        ([] | [b"FlateDecode"], 1 | 3) => {
            let raw = if filters.is_empty() { s.content.clone() } else { s.decompressed_content().ok()? };
            if components == 3 { DynamicImage::ImageRgb8(RgbImage::from_raw(w, h, raw)?) } else { DynamicImage::ImageLuma8(GrayImage::from_raw(w, h, raw)?) }
        }
        _ => return None, // JPEG 2000, JBIG2, fax…
    };
    let cap = (max_side as f32 / w.max(h) as f32).min(1.0);
    // Enough pixels for `dpi` both ways; a picture only a little sharper than that is left at its size (resampling costs
    // sharpness for little gain), and one drawn too small to measure is left to the cap.
    let fit = drawn.filter(|&(dw, dh)| dw.min(dh) > 0.05).map_or(1.0, |(dw, dh)| (dw * dpi / w as f32).max(dh * dpi / h as f32));
    let scale = if fit < 0.8 { fit.min(cap) } else { cap };
    let img = if scale < 1.0 {
        let size = |side: u32| ((side as f32 * scale).round() as u32).max(1);
        img::resized(&img, size(w), size(h), fast_image_resize::FilterType::Bilinear)
    } else {
        img
    };
    let encode = if quick { img::encode_quick } else { img::encode };
    let jpeg = encode(&img, img::Format::Jpeg, quality).ok()?;
    if jpeg.len() > s.content.len() * 9 / 10 {
        return None; // not worth the lost quality
    }
    let mut dict = d.clone();
    dict.remove(b"DecodeParms");
    dict.set("Width", img.width() as i64);
    dict.set("Height", img.height() as i64);
    // Grey pictures stay grey (one channel); img::encode writes them that way.
    dict.set("ColorSpace", if img.color().has_color() { "DeviceRGB" } else { "DeviceGray" });
    dict.set("BitsPerComponent", 8);
    dict.set("Filter", "DCTDecode");
    Some(Stream::new(dict, jpeg).with_compression(false))
}

/// Page thumbnails, and editors' private data (Illustrator keeps a second copy of the artwork there): neither is ever
/// shown, and Acrobat's "reduce file size" drops them too.
fn drop_hidden_extras(doc: &mut Document) {
    for o in doc.objects.values_mut() {
        let d = match o {
            Object::Dictionary(d) => d,
            Object::Stream(s) => &mut s.dict,
            _ => continue,
        };
        d.remove(b"PieceInfo");
        if d.get(b"Type").and_then(Object::as_name).is_ok_and(|n| n == b"Page") {
            d.remove(b"Thumb");
        }
    }
}

/// Keeps one copy of each stream stored several times over, like the logo and fonts of every file in a merge, and
/// points everything at it. The copies are pruned when saving.
fn merge_duplicates(doc: &mut Document) {
    let mut first = HashMap::new();
    let mut moved = HashMap::new();
    for (&id, o) in &doc.objects {
        let Ok(s) = o.as_stream() else { continue };
        match first.entry((format!("{:?}", s.dict), s.content.as_slice())) {
            Entry::Occupied(e) => {
                moved.insert(id, *e.get());
            }
            Entry::Vacant(e) => {
                e.insert(id);
            }
        }
    }
    if moved.is_empty() {
        return;
    }
    fn repoint(o: &mut Object, moved: &HashMap<ObjectId, ObjectId>) {
        match o {
            Object::Reference(id) => *id = moved.get(id).copied().unwrap_or(*id),
            Object::Array(a) => a.iter_mut().for_each(|o| repoint(o, moved)),
            Object::Dictionary(d) => d.iter_mut().for_each(|(_, o)| repoint(o, moved)),
            Object::Stream(s) => s.dict.iter_mut().for_each(|(_, o)| repoint(o, moved)),
            _ => {}
        }
    }
    doc.objects.values_mut().for_each(|o| repoint(o, &moved));
    doc.trailer.iter_mut().for_each(|(_, o)| repoint(o, &moved));
}

type Matrix = [f32; 6];
const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
/// Most a page's or form's drawing instructions may unpack to while looking for pictures.
const MAX_CONTENT: usize = 64 * 1024 * 1024;

/// `m`, then `n`: how PDF stacks transformations.
fn then(m: Matrix, n: Matrix) -> Matrix {
    [
        m[0] * n[0] + m[1] * n[2],
        m[0] * n[1] + m[1] * n[3],
        m[2] * n[0] + m[3] * n[2],
        m[2] * n[1] + m[3] * n[3],
        m[4] * n[0] + m[5] * n[2] + n[4],
        m[4] * n[1] + m[5] * n[3] + n[5],
    ]
}

fn matrix(nums: &[Object]) -> Option<Matrix> {
    <Matrix>::try_from(nums.iter().map(|o| o.as_float().ok()).collect::<Option<Vec<f32>>>()?.as_slice()).ok()
}

/// The biggest each picture is drawn on any page, as (width, height) in inches. Pictures used only elsewhere
/// (annotations, patterns), or on pages whose drawing can't be read, are missing.
fn drawn_sizes(doc: &Document) -> HashMap<ObjectId, (f32, f32)> {
    let mut sizes = HashMap::new();
    for page in doc.get_pages().into_values() {
        let (Ok(content), Ok((inline, ids))) = (doc.get_page_content_with_limit(page, MAX_CONTENT), doc.get_page_resources(page)) else { continue };
        let resources: Vec<&Dictionary> = inline.into_iter().chain(ids.iter().filter_map(|&id| doc.get_dictionary(id).ok())).collect();
        walk(doc, &content, &xobjects(doc, &resources), IDENTITY, &mut sizes, 0);
    }
    sizes
}

/// The XObjects in these resources by name, the nearest dictionary winning.
fn xobjects(doc: &Document, resources: &[&Dictionary]) -> HashMap<Vec<u8>, ObjectId> {
    let mut found = HashMap::new();
    for r in resources {
        let Ok(names) = r.get(b"XObject").and_then(|o| doc.dereference(o)).and_then(|(_, o)| o.as_dict()) else { continue };
        for (name, o) in names {
            if let Ok(id) = o.as_reference() {
                found.entry(name.clone()).or_insert(id);
            }
        }
    }
    found
}

/// Follows a page's (or form's) drawing instructions, noting the size of each picture drawn, going into forms.
fn walk(doc: &Document, content: &[u8], names: &HashMap<Vec<u8>, ObjectId>, start: Matrix, sizes: &mut HashMap<ObjectId, (f32, f32)>, depth: u8) {
    let Ok(content) = Content::decode(content) else { return };
    let (mut ctm, mut saved) = (start, Vec::new());
    for op in &content.operations {
        match op.operator.as_str() {
            "q" => saved.push(ctm),
            "Q" => ctm = saved.pop().unwrap_or(start),
            "cm" => ctm = matrix(&op.operands).map_or(ctm, |m| then(m, ctm)),
            "Do" => {
                let Some(&id) = op.operands.first().and_then(|o| o.as_name().ok()).and_then(|n| names.get(n)) else { continue };
                let Ok(s) = doc.get_object(id).and_then(Object::as_stream) else { continue };
                let kind = s.dict.get(b"Subtype").and_then(Object::as_name).unwrap_or_default();
                if kind == b"Image" {
                    // A picture fills the unit square, so the transformation's two axes are its drawn width and height.
                    let (w, h) = (ctm[0].hypot(ctm[1]) / 72.0, ctm[2].hypot(ctm[3]) / 72.0);
                    let size = sizes.entry(id).or_insert((0.0, 0.0));
                    *size = (size.0.max(w), size.1.max(h));
                } else if kind == b"Form" && depth < 8 {
                    let Ok(inner) = s.get_plain_content_with_limit(MAX_CONTENT) else { continue };
                    let own = s.dict.get(b"Resources").and_then(|o| doc.dereference(o)).and_then(|(_, o)| o.as_dict()).ok().map(|r| xobjects(doc, &[r]));
                    let m = s.dict.get(b"Matrix").and_then(Object::as_array).ok().and_then(|a| matrix(a)).unwrap_or(IDENTITY);
                    walk(doc, &inner, own.as_ref().unwrap_or(names), then(m, ctm), sizes, depth + 1);
                }
            }
            _ => {}
        }
    }
}

// ---- Page numbers and watermark ----

#[derive(Deserialize)]
pub struct StampParams {
    /// Pages to number, like `2-` to skip a cover (empty for all). Left out: no page numbers.
    numbers: Option<String>,
    /// Where the number goes: `bottom-center`, `top-right` and so on.
    #[serde(default = "default_place")]
    place: String,
    /// The number as it reads, with `{n}` for the number and `{total}` for the last one.
    #[serde(default = "default_label")]
    label: String,
    /// The first numbered page's number.
    #[serde(default = "one")]
    start: u32,
    /// Text across every page, like DRAFT. Empty for none.
    #[serde(default)]
    watermark: String,
    /// 0–1.
    #[serde(default = "default_opacity")]
    opacity: f32,
    /// How much of the page the watermark spans, 0–1: of its diagonal, or of its width when flat.
    #[serde(default = "default_span")]
    span: f32,
    /// Corner to corner, or flat across.
    #[serde(default = "yes")]
    diagonal: bool,
    /// Like `#d03030`.
    #[serde(default)]
    color: String,
}

fn default_place() -> String {
    "bottom-center".into()
}
fn default_label() -> String {
    "{n}".into()
}
fn one() -> u32 {
    1
}
fn default_opacity() -> f32 {
    0.2
}
fn default_span() -> f32 {
    0.7
}
fn yes() -> bool {
    true
}

/// POST /api/pdf/stamp?numbers=2-&place=bottom-right&label=Page%20{n}%20of%20{total}&watermark=DRAFT — body is one PDF.
pub async fn stamp_handler(Query(p): Query<StampParams>, body: Bytes) -> Response {
    pdf_response(blocking(move || stamp(&body, &p)).await)
}

/// Names for what's added to each page's resources, unlikely to clash with the page's own.
const FONT: &str = "AllToolsF";
const GS: &str = "AllToolsGS";
const NUMBER_SIZE: f32 = 10.0;
/// From the page edge to the page number, in points.
const NUMBER_MARGIN: f32 = 28.0;

fn stamp(bytes: &[u8], p: &StampParams) -> Result<Vec<u8>, String> {
    let watermark = win_ansi(p.watermark.trim())?;
    if p.numbers.is_none() && watermark.is_empty() {
        return Err("Turn on page numbers or type a watermark.".into());
    }
    let mut doc = load("This file", bytes)?;
    let pages = doc.get_pages();
    let numbered = match p.numbers.as_deref().map(str::trim) {
        None => vec![],
        Some("") => parse_pages("1-", pages.len() as u32)?,
        Some(spec) => parse_pages(spec, pages.len() as u32)?,
    };
    let last = p.start.saturating_add(numbered.len().saturating_sub(1) as u32);
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica", "Encoding" => "WinAnsiEncoding" });
    let [r, g, b] = color(&p.color);
    let opacity = p.opacity.clamp(0.0, 1.0);

    for (n, id) in pages {
        let label = match numbered.iter().position(|&m| m == n) {
            Some(i) => win_ansi(&p.label.replace("{n}", &p.start.saturating_add(i as u32).to_string()).replace("{total}", &last.to_string()))?,
            None => vec![],
        };
        if label.is_empty() && watermark.is_empty() {
            continue;
        }
        let (mut page, w, h, cm) = shown(&doc, n, id)?;

        // Closes the q put before the page's own content, so what it left set doesn't carry over.
        let mut ops = format!("Q q {} cm\n", nums(&cm));
        if !watermark.is_empty() {
            let width = text_width(&watermark);
            let (angle, length) = if p.diagonal { (h.atan2(w), w.hypot(h)) } else { (0.0, w) };
            let size = (length * p.span.clamp(0.05, 1.0) / width).min(h * 0.6);
            let (cos, sin) = (angle.cos(), angle.sin());
            // Centred on the page: back half the text's length along it, and down half the capitals' height.
            let (half, up) = (width * size / 2.0, size * 0.36);
            let (tx, ty) = (w / 2.0 - cos * half + sin * up, h / 2.0 - sin * half - cos * up);
            ops += &format!("q /{GS} gs {} rg BT /{FONT} {size:.2} Tf {} Tm ({}) Tj ET Q\n", nums(&[r, g, b]), nums(&[cos, sin, -sin, cos, tx, ty]), escape(&watermark));
        }
        if !label.is_empty() {
            let width = text_width(&label) * NUMBER_SIZE;
            let x = if p.place.ends_with("left") { NUMBER_MARGIN } else if p.place.ends_with("right") { w - NUMBER_MARGIN - width } else { (w - width) / 2.0 };
            let y = if p.place.starts_with("top") { h - NUMBER_MARGIN - NUMBER_SIZE * 0.72 } else { NUMBER_MARGIN };
            ops += &format!("BT /{FONT} {NUMBER_SIZE} Tf 0 g {} Td ({}) Tj ET\n", nums(&[x, y]), escape(&label));
        }
        ops += "Q\n";

        let mut resources = owned(&doc, page.get(b"Resources").ok());
        let mut fonts = owned(&doc, resources.get(b"Font").ok());
        fonts.set(FONT, font);
        resources.set("Font", fonts);
        if !watermark.is_empty() {
            let mut states = owned(&doc, resources.get(b"ExtGState").ok());
            states.set(GS, dictionary! { "Type" => "ExtGState", "ca" => opacity, "CA" => opacity });
            resources.set("ExtGState", states);
        }
        page.set("Resources", resources);
        draw_over(&mut doc, id, page, ops);
    }
    save(doc)
}

/// A page with what it inherits, its size as it shows (turned, if it's set to display rotated), and the matrix that
/// draws in that upright space, from its bottom-left corner.
fn shown(doc: &Document, n: u32, id: ObjectId) -> Result<(Dictionary, f32, f32, [f32; 6]), String> {
    let damaged = || format!("Page {n} is damaged.");
    let page = with_inherited_attributes(doc, id).map_err(|_| damaged())?;
    let [x0, y0, x1, y1] = page.get(b"CropBox").ok().and_then(|o| rect(doc, o)).ok_or_else(damaged)?;
    let (w, h, cm) = match page.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0).rem_euclid(360) {
        90 => (y1 - y0, x1 - x0, [0.0, 1.0, -1.0, 0.0, x1, y0]),
        180 => (x1 - x0, y1 - y0, [-1.0, 0.0, 0.0, -1.0, x1, y1]),
        270 => (y1 - y0, x1 - x0, [0.0, -1.0, 1.0, 0.0, x0, y1]),
        _ => (x1 - x0, y1 - y0, [1.0, 0.0, 0.0, 1.0, x0, y0]),
    };
    Ok((page, w, h, cm))
}

/// Puts `ops` on top of the page's own content, which is wrapped in q … so what it leaves set doesn't carry over
/// (`ops` starts with the Q that closes it), and stores the page back.
fn draw_over(doc: &mut Document, id: ObjectId, mut page: Dictionary, ops: String) {
    let mut contents: Vec<Object> = match page.get(b"Contents") {
        Ok(Object::Array(a)) => a.clone(),
        Ok(Object::Reference(r)) => match doc.get_object(*r) {
            Ok(Object::Array(a)) => a.clone(),
            _ => vec![Object::Reference(*r)],
        },
        _ => vec![],
    };
    contents.insert(0, doc.add_object(Stream::new(Dictionary::new(), b"q\n".to_vec())).into());
    contents.push(doc.add_object(Stream::new(Dictionary::new(), ops.into_bytes())).into());
    page.set("Contents", contents);
    doc.objects.insert(id, Object::Dictionary(page));
}

// ---- Signing ----

#[derive(Deserialize)]
pub struct SignParams {
    /// Pages like `3` or `1-`: the signature goes on each, in the same spot.
    pages: String,
    /// The signature's top-left corner and its width, as shares (0–1) of the page as it shows.
    x: f32,
    y: f32,
    width: f32,
}

/// Name of the signature in each page's resources.
const SIG: &str = "AllToolsSig";

/// POST /api/pdf/sign?pages=3&x=0.6&y=0.85&width=0.25 — multipart: the PDF, then the signature picture. The signature is
/// trimmed to its ink and keeps its see-through parts; a picture with no transparency (a photo of paper) has its white
/// made see-through. Its height follows its shape.
pub async fn sign_handler(Query(p): Query<SignParams>, form: Multipart) -> Response {
    let files = match files(form, 2, "Send the PDF and the signature, nothing more.").await {
        Ok(files) => files,
        Err(response) => return response,
    };
    let [(_, pdf), (_, signature)] = &files[..] else {
        return error(StatusCode::BAD_REQUEST, "Send the PDF and then the signature.");
    };
    let (pdf, signature) = (pdf.clone(), signature.clone());
    pdf_response(blocking(move || sign(&pdf, &signature, &p)).await)
}

fn sign(pdf: &[u8], signature: &[u8], p: &SignParams) -> Result<Vec<u8>, String> {
    let mut doc = load("This file", pdf)?;
    let pages = doc.get_pages();
    let chosen = parse_pages(&p.pages, pages.len() as u32)?;
    let (ratio, image, mask) = ink(signature)?;
    let mask = doc.add_object(mask);
    let mut image = image;
    image.dict.set("SMask", mask);
    let image = doc.add_object(image);
    let (x, y, share) = (p.x.clamp(0.0, 1.0), p.y.clamp(0.0, 1.0), p.width.clamp(0.01, 1.0));
    for n in chosen {
        let id = pages[&n];
        let (mut page, w, h, cm) = shown(&doc, n, id)?;
        let (iw, ih) = (share * w, share * w * ratio);
        // From the top-left as the page shows to PDF's bottom-left, kept on the page.
        let (px, py) = ((x * w).min(w - iw).max(0.0), (h - y * h - ih).max(0.0));
        let ops = format!("Q q {} cm {} cm /{SIG} Do Q\n", nums(&cm), nums(&[iw, 0.0, 0.0, ih, px, py]));
        let mut resources = owned(&doc, page.get(b"Resources").ok());
        let mut xobjects = owned(&doc, resources.get(b"XObject").ok());
        xobjects.set(SIG, image);
        resources.set("XObject", xobjects);
        page.set("Resources", resources);
        draw_over(&mut doc, id, page, ops);
    }
    save(doc)
}

/// POST /api/pdf/signature — body is a picture of a signature. It back as a PNG the way it goes on the page: trimmed to
/// its ink, the paper taken away. The page shows it from this, to place it at the size it will be.
pub async fn signature(body: Bytes) -> Response {
    match blocking(move || inked(&body)).await.and_then(|cut| crate::imgtools::png(&cut).map_err(|e| error(StatusCode::BAD_REQUEST, e))) {
        Ok(png) => ([(header::CONTENT_TYPE, "image/png")], png).into_response(),
        Err(response) => response,
    }
}

/// The signature trimmed to its ink. A picture without transparency has light pixels made see-through, so paper drops away.
fn inked(bytes: &[u8]) -> Result<image::RgbaImage, String> {
    let (_, _, img) = img::decode(bytes).map_err(|e| format!("The signature: {e}"))?;
    let mut rgba = img.to_rgba8();
    if !img.color().has_alpha() {
        for p in rgba.pixels_mut() {
            let luma = 0.299 * p[0] as f32 + 0.587 * p[1] as f32 + 0.114 * p[2] as f32;
            // Ink stays solid, paper (lighter than about 85% grey) goes, with a soft edge between.
            p[3] = ((215.0 - luma) * 255.0 / 115.0).clamp(0.0, 255.0) as u8;
        }
    }
    let solid = |x: u32, y: u32| rgba.get_pixel(x, y)[3] > 8;
    let (w, h) = rgba.dimensions();
    let xs: Vec<u32> = (0..w).filter(|&x| (0..h).any(|y| solid(x, y))).collect();
    let ys: Vec<u32> = (0..h).filter(|&y| (0..w).any(|x| solid(x, y))).collect();
    let (Some(&x0), Some(&x1), Some(&y0), Some(&y1)) = (xs.first(), xs.last(), ys.first(), ys.last()) else {
        return Err("The signature is empty: draw it, or use a picture of it.".into());
    };
    Ok(imageops::crop_imm(&rgba, x0, y0, x1 - x0 + 1, y1 - y0 + 1).to_image())
}

/// The signature trimmed to its ink: its height ÷ width, its colour as a PDF image, and how see-through each pixel is as
/// a soft mask for it.
fn ink(bytes: &[u8]) -> Result<(f32, Stream, Stream), String> {
    let cut = inked(bytes)?;
    let (cw, ch) = cut.dimensions();
    let flate = |raw: Vec<u8>| -> Result<Vec<u8>, String> {
        let mut z = ZlibEncoder::new(Vec::new(), Compression::default());
        z.write_all(&raw).map_err(|e| e.to_string())?;
        z.finish().map_err(|e| e.to_string())
    };
    let image = |space: &str, data| Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => cw as i64, "Height" => ch as i64, "ColorSpace" => space, "BitsPerComponent" => 8, "Filter" => "FlateDecode" }, data).with_compression(false);
    let colour = flate(cut.pixels().flat_map(|p| [p[0], p[1], p[2]]).collect())?;
    let alpha = flate(cut.pixels().map(|p| p[3]).collect())?;
    Ok((ch as f32 / cw as f32, image("DeviceRGB", colour), image("DeviceGray", alpha)))
}

/// A dictionary that may be given directly or by reference, as a copy to change.
fn owned(doc: &Document, o: Option<&Object>) -> Dictionary {
    o.and_then(|o| doc.dereference(o).ok()).and_then(|(_, o)| o.as_dict().ok()).cloned().unwrap_or_default()
}

fn rect(doc: &Document, o: &Object) -> Option<[f32; 4]> {
    let v: Vec<f32> = doc.dereference(o).ok()?.1.as_array().ok()?.iter().filter_map(|o| doc.dereference(o).ok()?.1.as_float().ok()).collect();
    let [a, b, c, d] = v[..] else { return None };
    Some([a.min(c), b.min(d), a.max(c), b.max(d)])
}

pub(crate) fn nums(v: &[f32]) -> String {
    v.iter().map(|n| format!("{n:.3}")).collect::<Vec<_>>().join(" ")
}

/// `#rrggbb` as 0–1 values; grey when it isn't one.
pub(crate) fn color(hex: &str) -> [f32; 3] {
    let hex = hex.trim_start_matches('#');
    let part = |i: usize| hex.get(i..i + 2).and_then(|p| u8::from_str_radix(p, 16).ok()).map(|v| v as f32 / 255.0);
    match (hex.len(), part(0), part(2), part(4)) {
        (6, Some(r), Some(g), Some(b)) => [r, g, b],
        _ => [0.5, 0.5, 0.5],
    }
}

/// The text in the standard fonts' encoding (Latin letters and common symbols), or what can't be written.
pub(crate) fn win_ansi(s: &str) -> Result<Vec<u8>, String> {
    s.chars()
        .map(|c| match c as u32 {
            0x20..=0x7E | 0xA0..=0xFF => Ok(c as u8),
            0x20AC => Ok(0x80),
            0x2026 => Ok(0x85),
            0x2018 => Ok(0x91),
            0x2019 => Ok(0x92),
            0x201C => Ok(0x93),
            0x201D => Ok(0x94),
            0x2022 => Ok(0x95),
            0x2013 => Ok(0x96),
            0x2014 => Ok(0x97),
            _ => Err(format!("\"{c}\" can't be stamped. Use Latin letters, numbers and common symbols.")),
        })
        .collect()
}

/// A PDF string's contents: brackets and backslashes escaped, anything past ASCII as octal.
pub(crate) fn escape(text: &[u8]) -> String {
    text.iter()
        .map(|&b| match b {
            b'(' | b')' | b'\\' => format!("\\{}", b as char),
            0x20..=0x7E => (b as char).to_string(),
            _ => format!("\\{b:03o}"),
        })
        .collect()
}

/// Helvetica's widths of the printable ASCII characters, in thousandths of the font size.
const HELVETICA: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space to /
    556, 556, 556, 556, 556, 556, 556, 556, 556, 556, // 0–9
    278, 278, 584, 584, 584, 556, 1015, // : to @
    667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, // A–Z
    278, 278, 278, 469, 556, 333, // [ to `
    556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, // a–z
    334, 260, 334, 584, // { to ~
];

/// How wide the text is in Helvetica, as a multiple of the font size.
// ponytail: letters past ASCII count as an average width; add their real widths if accented labels sit off-centre.
pub(crate) fn text_width(text: &[u8]) -> f32 {
    text.iter().map(|&b| *HELVETICA.get((b as usize).wrapping_sub(32)).unwrap_or(&556) as f32).sum::<f32>() / 1000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pdf(pages: &[(f32, f32, i64)]) -> Vec<u8> {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let kids: Vec<Object> = pages
            .iter()
            .map(|&(w, h, rotate)| {
                let content = doc.add_object(Stream::new(Dictionary::new(), b"0 0 m 10 10 l S".to_vec()));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), w.into(), h.into()], "Rotate" => rotate, "Contents" => content }).into()
            })
            .collect();
        let count = kids.len() as i64;
        doc.objects.insert(pages_id, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => count }.into());
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        save(doc).unwrap()
    }

    fn png(w: u32, h: u32) -> Vec<u8> {
        let mut out = Vec::new();
        RgbImage::from_fn(w, h, |x, y| image::Rgb([x as u8, y as u8, 128])).write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn makes_a_page_per_picture() {
        let jpeg = img::encode(&DynamicImage::ImageRgb8(RgbImage::new(40, 30)), img::Format::Jpeg, 80).unwrap();
        assert_eq!(jpeg_components(&jpeg), Some(3));
        let files = vec![("a.png".to_string(), Bytes::from(png(400, 300))), ("b.jpg".to_string(), Bytes::from(jpeg.clone()))];
        let doc = Document::load_mem(&make(&files, MakeParams { paper: Paper::A4, margin: 36.0 }).unwrap()).unwrap();
        let pages: Vec<_> = doc.get_pages().into_values().collect();
        assert_eq!(pages.len(), 2);
        // Wider than tall: A4 on its side.
        let media = doc.get_dictionary(pages[0]).unwrap().get(b"MediaBox").unwrap().as_array().unwrap().clone();
        assert_eq!(media[2].as_float().unwrap().round(), 842.0);
        // The upright JPEG went in byte for byte.
        assert!(doc.objects.values().filter_map(|o| o.as_stream().ok()).any(|s| s.content == jpeg));
    }

    #[test]
    fn turned_photos_and_pngs_go_in_unchanged_and_show_upright() {
        // Four corners of different colours, so any wrong turn or mirror shows.
        let corners = RgbImage::from_fn(64, 32, |x, y| image::Rgb([if x < 32 { 230 } else { 20 }, if y < 16 { 230 } else { 20 }, 128]));
        let jpeg = img::encode(&DynamicImage::ImageRgb8(corners.clone()), img::Format::Jpeg, 95).unwrap();
        let turned = |n: u8| [&jpeg[..2], b"\xFF\xE1\x00\x22Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0", &[n, 0, 0, 0, 0, 0, 0, 0], &jpeg[2..]].concat();
        let mut png = Vec::new();
        corners.write_to(&mut Cursor::new(&mut png), ImageFormat::Png).unwrap();
        for bytes in (1..=8).map(turned).chain([png]) {
            let upright = img::decode(&bytes).unwrap().2.to_rgb8();
            let pdf = make(&[("a".to_string(), Bytes::from(bytes.clone()))], MakeParams { paper: Paper::Fit, margin: 0.0 }).unwrap();
            assert!(pdf.len() < bytes.len() + 1500, "{} → {}", bytes.len(), pdf.len());
            let drawn = crate::pdf::images(&Bytes::from(pdf), &serde_json::from_value(serde_json::json!({ "format": "png", "dpi": 96 })).unwrap()).unwrap().1;
            let drawn = image::load_from_memory(&drawn).unwrap().to_rgb8();
            assert_eq!(drawn.dimensions(), upright.dimensions());
            for (x, y) in [(5, 5), (upright.width() - 6, 5), (5, upright.height() - 6), (upright.width() - 6, upright.height() - 6)] {
                assert!((0..3).all(|c| drawn.get_pixel(x, y)[c].abs_diff(upright.get_pixel(x, y)[c]) < 30), "corner {x},{y}");
            }
        }
    }

    #[test]
    fn stamps_numbers_and_a_watermark_on_every_kind_of_page() {
        let input = pdf(&[(612.0, 792.0, 0), (612.0, 792.0, 90), (842.0, 595.0, 270)]);
        let p = StampParams { numbers: Some("2-".into()), place: "bottom-right".into(), label: "Page {n} of {total}".into(), start: 1, watermark: "DRAFT".into(), opacity: 0.2, span: 0.7, diagonal: true, color: "#ff0000".into() };
        let doc = Document::load_mem(&stamp(&input, &p).unwrap()).unwrap();
        let text: Vec<String> = doc.get_pages().into_values().map(|id| String::from_utf8_lossy(&doc.get_page_content(id)).into_owned()).collect();
        assert!(!text[0].contains("Page") && text[0].contains("(DRAFT)"));
        assert!(text[1].contains("(Page 1 of 2)") && text[2].contains("(Page 2 of 2)"));
        assert!(text[1].contains("0.000 1.000 -1.000 0.000 612.000 0.000 cm"));
        assert_eq!(win_ansi("Brouillon – café").unwrap().len(), 16);
        assert!(win_ansi("草稿").is_err());
        assert_eq!(escape(b"(a)\\"), "\\(a\\)\\\\");
    }

    #[test]
    fn shrinks_big_pictures_and_keeps_small_files_as_they_are() {
        let doc = Document::load_mem(&make(&[("a.png".to_string(), Bytes::from(png(3000, 2000)))], MakeParams { paper: Paper::Fit, margin: 0.0 }).unwrap()).unwrap();
        let mut original = Vec::new();
        doc.clone().save_to(&mut original).unwrap();
        let smaller = compress(&original, Level::Balanced).unwrap();
        assert!(smaller.len() < original.len(), "{} → {}", original.len(), smaller.len());
        let out = Document::load_mem(&smaller).unwrap();
        let picture = out.objects.values().filter_map(|o| o.as_stream().ok()).find(|s| s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image")).unwrap();
        assert_eq!(picture.dict.get(b"Width").unwrap().as_i64().unwrap(), 1600);
        // Nothing to gain: the same bytes back.
        let tiny = pdf(&[(612.0, 792.0, 0)]);
        assert_eq!(compress(&tiny, Level::Strong).unwrap(), tiny);
        // To a size: within it but not far below, untouched if it fits already, and as small as it gets if it can't.
        let max = smaller.len() * 2;
        let fitted = compress_to(&original, max).unwrap().len();
        assert!(fitted <= max && fitted > max / 2, "{fitted} of {max}");
        assert_eq!(compress_to(&original, original.len()).unwrap(), original);
        assert!(compress_to(&original, 100).unwrap().len() <= smaller.len());
    }

    #[test]
    fn shrinks_pictures_to_their_drawn_size_and_merges_copies() {
        // A grey 1200 × 600 picture stored twice: drawn 4 × 2 in through a form on page one, 2 × 1 in on page two.
        let mut doc = Document::with_version("1.7");
        let pixels: Vec<u8> = (0..1200 * 600).map(|i| crate::img::tests::scramble(i) as u8).collect();
        let picture = || Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 1200, "Height" => 600, "ColorSpace" => "DeviceGray", "BitsPerComponent" => 8 }, pixels.clone());
        let (a, b) = (doc.add_object(picture()), doc.add_object(picture()));
        let form = doc.add_object(Stream::new(
            dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 72.into(), 72.into()], "Matrix" => vec![4.into(), 0.into(), 0.into(), 2.into(), 0.into(), 0.into()], "Resources" => dictionary! { "XObject" => dictionary! { "P" => a } } },
            b"q 72 0 0 72 0 0 cm /P Do Q".to_vec(),
        ));
        let thumb = doc.add_object(Stream::new(Dictionary::new(), vec![0; 64]));
        let pages_id = doc.new_object_id();
        let kids: Vec<Object> = [(b"q 1 0 0 1 20 20 cm /F Do Q".as_slice(), "F", form), (b"q 144 0 0 72 0 0 cm /Q Do Q", "Q", b)]
            .into_iter()
            .map(|(content, name, xobject)| {
                let content = doc.add_object(Stream::new(Dictionary::new(), content.to_vec()));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()], "Contents" => content, "Thumb" => thumb, "Resources" => dictionary! { "XObject" => dictionary! { name => xobject } } }).into()
            })
            .collect();
        doc.objects.insert(pages_id, dictionary! { "Type" => "Pages", "Kids" => kids, "Count" => 2 }.into());
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);

        let out = Document::load_mem(&compress(&save(doc).unwrap(), Level::Balanced).unwrap()).unwrap();
        let pictures: Vec<&Stream> = out.objects.values().filter_map(|o| o.as_stream().ok()).filter(|s| s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image")).collect();
        assert_eq!(pictures.len(), 1, "the two copies are one picture");
        let size = |key: &[u8]| pictures[0].dict.get(key).unwrap().as_i64().unwrap();
        // 150 dpi at the bigger of the two: 4 × 2 in.
        assert_eq!((size(b"Width"), size(b"Height")), (600, 300));
        assert_eq!(pictures[0].dict.get(b"ColorSpace").unwrap().as_name().unwrap(), b"DeviceGray");
        assert_eq!(jpeg_components(&pictures[0].content), Some(1));
        assert!(out.get_pages().into_values().all(|id| !out.get_dictionary(id).unwrap().has(b"Thumb")));
    }

    #[test]
    fn signs_where_asked_with_the_paper_taken_away() {
        // A white "photo" with a dark stroke in its middle: only the stroke should land, at the spot asked for.
        let mut photo = RgbImage::from_pixel(400, 200, image::Rgb([250, 250, 250]));
        for x in 100..300 {
            for y in 90..110 {
                photo.put_pixel(x, y, image::Rgb([10, 10, 60]));
            }
        }
        let mut sig = Vec::new();
        DynamicImage::ImageRgb8(photo).write_to(&mut Cursor::new(&mut sig), ImageFormat::Png).unwrap();
        let (ratio, _, mask) = ink(&sig).unwrap();
        assert!((ratio - 0.1).abs() < 0.01); // trimmed to the 200 × 20 stroke
        assert_eq!(mask.dict.get(b"Width").unwrap().as_i64().unwrap(), 200);

        let pdf = pdf(&[(612.0, 792.0, 0), (612.0, 792.0, 90)]);
        let signed = sign(&pdf, &sig, &SignParams { pages: "2".into(), x: 0.5, y: 0.5, width: 0.25 }).unwrap();
        let doc = Document::load_mem(&signed).unwrap();
        let pages = doc.get_pages();
        let has_sig = |n: u32| {
            let page = with_inherited_attributes(&doc, pages[&n]).unwrap();
            let res = owned(&doc, page.get(b"Resources").ok());
            owned(&doc, res.get(b"XObject").ok()).has(SIG.as_bytes())
        };
        assert!(!has_sig(1) && has_sig(2));
        assert!(sign(&pdf, &sig, &SignParams { pages: "3".into(), x: 0.0, y: 0.0, width: 0.2 }).is_err());
        let blank = { let mut b = Vec::new(); DynamicImage::ImageRgba8(image::RgbaImage::new(10, 10)).write_to(&mut Cursor::new(&mut b), ImageFormat::Png).unwrap(); b };
        assert!(ink(&blank).unwrap_err().contains("empty"));
    }
}
