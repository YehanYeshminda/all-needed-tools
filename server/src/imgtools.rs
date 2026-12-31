//! Reading QR codes, making favicons, watermarking photos, combining pictures, hiding parts of one, turning SVGs into
//! pictures, and finding an image's main colours.

use std::{
    collections::HashSet,
    io::{Cursor, Write},
    sync::{Arc, LazyLock},
};

use axum::{
    Json,
    body::Bytes,
    extract::{Multipart, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use fast_image_resize as fir;
use hayro::{PixmapSettings, RenderCache, RenderSettings, hayro_interpret::InterpreterSettings, hayro_syntax::Pdf, vello_cpu::color::palette::css::TRANSPARENT};
use image::{
    DynamicImage, ExtendedColorType, GenericImageView, ImageEncoder, Rgba, RgbaImage,
    codecs::{
        ico::{IcoEncoder, IcoFrame},
        png::PngEncoder,
    },
    imageops,
};
use lopdf::{Document, Stream, dictionary};
use rayon::prelude::*;
use resvg::{
    tiny_skia::{Color, Pixmap, Transform},
    usvg::{FontdbResolver, ImageHrefResolver, Options, Resolvers, Tree},
};
use serde::Deserialize;
use serde_json::{Value, json};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::{
    img,
    pdf::{blocking, error, files, upload_error},
    pdfedit::{color, escape, nums, text_width, win_ansi},
};

/// Most photos one watermarking can take.
pub const MAX_PHOTOS: usize = 20;

fn json_response(result: Result<Value, Response>) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(response) => response,
    }
}

fn zip_of(files: Vec<(String, Vec<u8>)>) -> Result<Vec<u8>, String> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut used = HashSet::new();
    for (name, bytes) in files {
        // Files can share a name (every pasted screenshot is image.png), which a ZIP can't hold: the later ones get a number.
        let name = name.replace(['/', '\\', ':'], "-");
        let (stem, ext) = name.rsplit_once('.').unwrap_or((&name, ""));
        let name = std::iter::once(name.clone()).chain((2..).map(|n| format!("{stem} ({n}).{ext}"))).find(|n| used.insert(n.to_lowercase())).unwrap_or_default();
        // Pictures are already compressed: stored as they are. The rest (a manifest) is tiny either way.
        zip.start_file(name, SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
    }
    Ok(zip.finish().map_err(|e| e.to_string())?.into_inner())
}

pub(crate) fn png(img: &RgbaImage) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    PngEncoder::new(&mut out).write_image(img, img.width(), img.height(), ExtendedColorType::Rgba8).map_err(|e| e.to_string())?;
    Ok(out)
}

// ---- QR code reader ----

/// POST /api/image/qr-read — body is an image. `{width, height, codes: [{text, corners: [[x, y] ×4]}]}` for each QR code in it.
pub async fn qr_read(body: Bytes) -> Response {
    json_response(blocking(move || read_codes(&body)).await)
}

fn read_codes(bytes: &[u8]) -> Result<Value, String> {
    let (_, _, img) = img::decode(bytes)?;
    let (w, h) = (img.width(), img.height());
    // Big photos are searched smaller first (quicker, and most codes survive it), then at full size if nothing turned up.
    let mut codes = Vec::new();
    for side in [2000, u32::MAX] {
        let scale = (side as f32 / w.max(h) as f32).min(1.0);
        let gray = if scale < 1.0 { img::fit_within(&img, side, side, fir::FilterType::Bilinear).to_luma8() } else { img.to_luma8() };
        for grid in rqrr::PreparedImage::prepare(gray).detect_grids() {
            if let Ok((_, text)) = grid.decode() {
                let corners: Vec<[f32; 2]> = grid.bounds.iter().map(|p| [p.x as f32 / scale, p.y as f32 / scale]).collect();
                codes.push(json!({ "text": text, "corners": corners }));
            }
        }
        if !codes.is_empty() || scale >= 1.0 {
            break;
        }
    }
    Ok(json!({ "width": w, "height": h, "codes": codes }))
}

// ---- Main colours ----

#[derive(Deserialize)]
pub struct PaletteParams {
    #[serde(default = "six")]
    count: usize,
}

fn six() -> usize {
    6
}

/// POST /api/image/palette?count=6 — body is an image. `{colors: [{hex, share}]}`: its main colours, most used first.
pub async fn palette(Query(p): Query<PaletteParams>, body: Bytes) -> Response {
    json_response(blocking(move || main_colors(&body, p.count)).await)
}

fn main_colors(bytes: &[u8], count: usize) -> Result<Value, String> {
    let (_, _, img) = img::decode(bytes)?;
    // A small copy holds the same colours in the same amounts.
    let pixels: Vec<[f32; 3]> = img::fit_within(&img, 160, 160, fir::FilterType::Box).to_rgba8().pixels().filter(|p| p[3] > 127).map(|p| [p[0] as f32, p[1] as f32, p[2] as f32]).collect();
    if pixels.is_empty() {
        return Err("This image is see-through all over: it has no colours to pick.".into());
    }
    let dist = |a: &[f32; 3], b: &[f32; 3]| (0..3).map(|i| (a[i] - b[i]).powi(2)).sum::<f32>();
    let nearest = |p: &[f32; 3], centers: &[[f32; 3]]| (0..centers.len()).min_by(|&a, &b| dist(p, &centers[a]).total_cmp(&dist(p, &centers[b]))).unwrap_or(0);

    // k-means, started from colours as far apart as possible, so the same image always gives the same colours.
    let mean = pixels.iter().fold([0.0; 3], |s, p| [s[0] + p[0], s[1] + p[1], s[2] + p[2]]).map(|v| v / pixels.len() as f32);
    let mut centers = vec![mean];
    while centers.len() < count.clamp(1, 12) {
        let far = pixels.iter().max_by(|a, b| dist(a, &centers[nearest(a, &centers)]).total_cmp(&dist(b, &centers[nearest(b, &centers)])));
        match far {
            Some(p) if dist(p, &centers[nearest(p, &centers)]) > 100.0 => centers.push(*p),
            _ => break, // fewer colours than asked for
        }
    }
    let mut counts = vec![0usize; centers.len()];
    for _ in 0..12 {
        let mut sums = vec![[0.0f32; 3]; centers.len()];
        counts = vec![0; centers.len()];
        for p in &pixels {
            let i = nearest(p, &centers);
            counts[i] += 1;
            (0..3).for_each(|c| sums[i][c] += p[c]);
        }
        for (i, sum) in sums.iter().enumerate() {
            if counts[i] > 0 {
                centers[i] = sum.map(|v| v / counts[i] as f32);
            }
        }
    }
    // Colours on under 2% of the image are mostly edges blending between the real ones.
    let mut found: Vec<(usize, [f32; 3])> = counts.into_iter().zip(centers).filter(|(n, _)| *n * 50 > pixels.len()).collect();
    found.sort_by(|a, b| b.0.cmp(&a.0));
    let colors: Vec<Value> = found
        .iter()
        .map(|(n, c)| json!({ "hex": format!("#{:02x}{:02x}{:02x}", c[0].round() as u8, c[1].round() as u8, c[2].round() as u8), "share": *n as f32 / pixels.len() as f32 }))
        .collect();
    Ok(json!({ "colors": colors }))
}

// ---- Favicons ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Shape {
    #[default]
    Square,
    Rounded,
    Circle,
}

#[derive(Deserialize)]
pub struct FaviconParams {
    /// Space around the logo, as a share of the icon's side: 0–0.3.
    #[serde(default)]
    padding: f32,
    /// Behind the logo, like `#ffffff`. Empty: see-through.
    #[serde(default)]
    background: String,
    #[serde(default)]
    shape: Shape,
}

/// POST /api/image/favicon?padding=0.1&background=%23ffffff&shape=rounded — body is a logo.
/// Responds with a ZIP of favicon.ico (16, 32 and 48 px), PNGs for browsers, Apple and Android, and site.webmanifest.
pub async fn favicon(Query(p): Query<FaviconParams>, body: Bytes) -> Response {
    match blocking(move || favicons(&body, &p)).await {
        Ok(zip) => ([(header::CONTENT_TYPE, "application/zip")], zip).into_response(),
        Err(response) => response,
    }
}

fn favicons(bytes: &[u8], p: &FaviconParams) -> Result<Vec<u8>, String> {
    let (_, _, logo) = img::decode(bytes)?;
    let background = hex(&p.background);
    // Each size drawn from the original, so small ones stay crisp.
    let icon = |side| icon(&logo, side, p.padding, background, p.shape);
    let mut ico = Vec::new();
    let frames = [16, 32, 48].map(|side| png(&icon(side)).and_then(|data| IcoFrame::with_encoded(data, side, side, ExtendedColorType::Rgba8).map_err(|e| e.to_string())));
    IcoEncoder::new(&mut ico).encode_images(&frames.into_iter().collect::<Result<Vec<_>, _>>()?).map_err(|e| e.to_string())?;
    // iPhones show see-through parts as black and round the corners themselves: a full square on a background.
    let apple = self::icon(&logo, 180, p.padding, Some(background.unwrap_or(Rgba([255, 255, 255, 255]))), Shape::Square);
    let theme = background.map_or("#ffffff".to_string(), |c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]));
    let manifest = json!({
        "name": "",
        "short_name": "",
        "icons": [
            { "src": "/android-chrome-192x192.png", "sizes": "192x192", "type": "image/png" },
            { "src": "/android-chrome-512x512.png", "sizes": "512x512", "type": "image/png" },
        ],
        "theme_color": theme,
        "background_color": theme,
        "display": "standalone",
    });
    zip_of(vec![
        ("favicon.ico".into(), ico),
        ("favicon-16x16.png".into(), png(&icon(16))?),
        ("favicon-32x32.png".into(), png(&icon(32))?),
        ("apple-touch-icon.png".into(), png(&apple)?),
        ("android-chrome-192x192.png".into(), png(&icon(192))?),
        ("android-chrome-512x512.png".into(), png(&icon(512))?),
        ("site.webmanifest".into(), serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?),
    ])
}

/// `#rrggbb` as an opaque colour, or None.
fn hex(s: &str) -> Option<Rgba<u8>> {
    let s = s.trim().trim_start_matches('#');
    let v = u32::from_str_radix(s, 16).ok().filter(|_| s.len() == 6)?;
    Some(Rgba([(v >> 16) as u8, (v >> 8) as u8, v as u8, 255]))
}

/// The logo centred in a square, on the background, cut to the shape with smooth edges.
fn icon(logo: &DynamicImage, side: u32, padding: f32, background: Option<Rgba<u8>>, shape: Shape) -> RgbaImage {
    let inner = (side as f32 * (1.0 - 2.0 * padding.clamp(0.0, 0.3))).round().max(1.0) as u32;
    let logo = img::fit_within(logo, inner, inner, fir::FilterType::Lanczos3).to_rgba8();
    let mut canvas = RgbaImage::from_pixel(side, side, background.unwrap_or(Rgba([0, 0, 0, 0])));
    imageops::overlay(&mut canvas, &logo, ((side - logo.width()) / 2) as i64, ((side - logo.height()) / 2) as i64);
    let radius = match shape {
        Shape::Square => return canvas,
        Shape::Rounded => side as f32 * 0.22,
        Shape::Circle => side as f32 / 2.0,
    };
    // How much of each pixel lies inside the rounded square: 1 inside, 0 outside, in between along the edge.
    let half = side as f32 / 2.0;
    for (x, y, px) in canvas.enumerate_pixels_mut() {
        let q = [(x as f32 + 0.5 - half).abs() - (half - radius), (y as f32 + 0.5 - half).abs() - (half - radius)];
        let outside = q[0].max(0.0).hypot(q[1].max(0.0)) + q[0].max(q[1]).min(0.0) - radius;
        px[3] = (px[3] as f32 * (0.5 - outside).clamp(0.0, 1.0)).round() as u8;
    }
    canvas
}

// ---- Watermark ----

#[derive(Deserialize)]
pub struct WatermarkParams {
    /// The words to put on. Ignored when a logo is sent.
    #[serde(default)]
    text: String,
    /// `top-left` … `bottom-right`, `center`, or `tile` to repeat it across the whole photo.
    #[serde(default = "default_place")]
    place: String,
    /// How wide the mark is, as a share of the photo's width: 0.02–1.
    #[serde(default = "default_size")]
    size: f32,
    /// 0–1.
    #[serde(default = "default_opacity")]
    opacity: f32,
    /// The text's colour, like `#ffffff`.
    #[serde(default = "default_ink")]
    color: String,
}

fn default_place() -> String {
    "bottom-right".into()
}
fn default_size() -> f32 {
    0.3
}
fn default_opacity() -> f32 {
    0.6
}
fn default_ink() -> String {
    "#ffffff".into()
}

/// POST /api/image/watermark?text=©%20Ann%20Lee&place=bottom-right&size=0.3 — multipart: one `files` part per photo,
/// and optionally a `logo` part to use instead of text. One photo comes back as an image (in its own format), several as a ZIP.
pub async fn watermark(Query(p): Query<WatermarkParams>, mut form: Multipart) -> Response {
    let mut photos = Vec::new();
    let mut logo = None;
    loop {
        match form.next_field().await {
            Ok(Some(field)) => {
                let is_logo = field.name() == Some("logo");
                let name = field.file_name().unwrap_or("photo").to_string();
                let bytes = match field.bytes().await {
                    Ok(bytes) => bytes,
                    Err(e) => return upload_error(e),
                };
                if is_logo {
                    logo = Some(bytes);
                } else {
                    photos.push((name, bytes));
                }
                if photos.len() > MAX_PHOTOS {
                    return error(StatusCode::BAD_REQUEST, format!("You can watermark up to {MAX_PHOTOS} photos at once."));
                }
            }
            Ok(None) => break,
            Err(e) => return upload_error(e),
        }
    }
    if photos.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Add at least one photo.");
    }
    if logo.is_none() && p.text.trim().is_empty() {
        return error(StatusCode::BAD_REQUEST, "Type the watermark's text, or add a logo.");
    }
    let job = move || {
        let logo = logo.map(|b| img::decode(&b).map(|(_, _, l)| l).map_err(|e| format!("The logo: {e}"))).transpose()?;
        // Each photo is held as itself, a copy to draw on and the mark, 11 bytes a pixel: as many at once as fit.
        let biggest = photos.iter().filter_map(|(_, b)| img::dimensions(b)).map(|(w, h)| w as f64 * h as f64).fold(1.0, f64::max);
        let marked = photos.chunks(img::at_once(biggest * 11.0)).flat_map(|some| some.par_iter().map(|(name, bytes)| mark(bytes, logo.as_ref(), &p).map_err(|e| format!("{name}: {e}"))).collect::<Vec<_>>());
        let mut done = Vec::new();
        for ((name, _), result) in photos.iter().zip(marked) {
            let (format, out) = result?;
            let ext = match format {
                img::Format::Jpeg => "jpg",
                img::Format::Png => "png",
                img::Format::Webp => "webp",
            };
            let stem = name.rsplit_once('.').map_or(name.as_str(), |(s, _)| s);
            done.push((format, format!("{stem}-watermarked.{ext}"), out));
        }
        if let [(format, _, _)] = done.as_slice() {
            let format = *format;
            return Ok((format.image_format().to_mime_type(), done.pop().map(|d| d.2).unwrap_or_default()));
        }
        Ok(("application/zip", zip_of(done.into_iter().map(|(_, name, bytes)| (name, bytes)).collect())?))
    };
    match blocking(job).await {
        Ok((content_type, bytes)) => ([(header::CONTENT_TYPE, content_type)], bytes).into_response(),
        Err(response) => response,
    }
}

/// One photo with the mark on it, in the photo's own format.
fn mark(photo: &[u8], logo: Option<&DynamicImage>, p: &WatermarkParams) -> Result<(img::Format, Vec<u8>), String> {
    let (_, format, img) = img::decode(photo)?;
    let mut canvas = img.to_rgba8();
    let (w, h) = canvas.dimensions();
    let layer = match logo {
        Some(logo) => logo_layer(logo, w, h, p),
        None => text_layer(&win_ansi(p.text.trim())?, w, h, p)?,
    };
    let opacity = p.opacity.clamp(0.0, 1.0);
    for (d, s) in canvas.pixels_mut().zip(layer.pixels()) {
        let a = s[3] as f32 / 255.0 * opacity;
        if a > 0.0 {
            for i in 0..3 {
                d[i] = (s[i] as f32 * a + d[i] as f32 * (1.0 - a)).round() as u8;
            }
            d[3] = (255.0 * a + d[3] as f32 * (1.0 - a)).round() as u8;
        }
    }
    let out = if img.color().has_alpha() { DynamicImage::ImageRgba8(canvas) } else { DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(canvas).to_rgb8()) };
    Ok((format, img::encode_quick(&out, format, 90)?))
}

/// Where single marks go, from the photo's corner: `(x, y)` of the mark's top-left, y down.
fn spot(place: &str, (w, h): (f32, f32), (mw, mh): (f32, f32)) -> (f32, f32) {
    let margin = w.min(h) * 0.03;
    let x = if place.ends_with("left") { margin } else if place.ends_with("right") { w - margin - mw } else { (w - mw) / 2.0 };
    let y = if place.starts_with("top") { margin } else if place.starts_with("bottom") { h - margin - mh } else { (h - mh) / 2.0 };
    (x, y)
}

/// Centres of a tiled mark, as `(x, y)` from the photo's middle along the tilted rows, every other row shifted half a step.
fn tiles(w: f32, h: f32, step_x: f32, step_y: f32) -> Vec<(f32, f32)> {
    let reach = w.hypot(h) / 2.0;
    let (cols, rows) = ((reach / step_x).ceil() as i32 + 1, (reach / step_y).ceil() as i32 + 1);
    let mut out = Vec::new();
    for row in -rows..=rows {
        for col in -cols..=cols {
            out.push(((col as f32 + if row % 2 != 0 { 0.5 } else { 0.0 }) * step_x, row as f32 * step_y));
        }
    }
    out
}

/// The text drawn on a see-through layer the photo's size, by rendering a one-page PDF in the built-in Helvetica.
fn text_layer(text: &[u8], w: u32, h: u32, p: &WatermarkParams) -> Result<RgbaImage, String> {
    // PDF pages stop at 14,400 points: very big photos are drawn on a smaller page, scaled up.
    let scale = (w.max(h) as f32 / 10_000.0).max(1.0);
    let (pw, ph) = (w as f32 / scale, h as f32 / scale);
    let em = text_width(text).max(0.1);
    let size = (pw * p.size.clamp(0.02, 1.0) / em).min(ph * 0.5);
    let (tw, cap) = (em * size, size * 0.72);
    let ink = color(&p.color);
    // A thin outline in the opposite tone keeps light text readable on light photos, and dark on dark.
    let outline = if ink[0] * 0.299 + ink[1] * 0.587 + ink[2] * 0.114 > 0.5 { 0.0 } else { 1.0 };
    let mut ops = format!("{} rg {outline} G {:.3} w 2 Tr BT /F {size:.3} Tf\n", nums(&ink), size * 0.035);
    let line = |cos: f32, sin: f32, x: f32, y: f32| format!("{} Tm ({}) Tj\n", nums(&[cos, sin, -sin, cos, x, y]), escape(text));
    if p.place == "tile" {
        // Rising at 30°, in rows across the whole photo (PDF's y goes up).
        let (sin, cos) = 30f32.to_radians().sin_cos();
        for (gx, gy) in tiles(pw, ph, tw * 1.5 + size * 2.0, size * 4.0).into_iter().take(5000) {
            let (cx, cy) = (pw / 2.0 + gx * cos - gy * sin, ph / 2.0 + gx * sin + gy * cos);
            ops += &line(cos, sin, cx - cos * tw / 2.0 + sin * cap / 2.0, cy - sin * tw / 2.0 - cos * cap / 2.0);
        }
    } else {
        // Room for letters that hang below the line (g, y) under the capitals.
        let (x, top) = spot(&p.place, (pw, ph), (tw, size * 0.93));
        ops += &line(1.0, 0.0, x, ph - top - cap);
    }
    ops += "ET";

    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica", "Encoding" => "WinAnsiEncoding" });
    let content = doc.add_object(Stream::new(lopdf::Dictionary::new(), ops.into_bytes()));
    let page = doc.add_object(dictionary! {
        "Type" => "Page",
        "Parent" => pages_id,
        "MediaBox" => vec![0.into(), 0.into(), pw.into(), ph.into()],
        "Resources" => dictionary! { "Font" => dictionary! { "F" => font } },
        "Contents" => content,
    });
    doc.objects.insert(pages_id, dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }.into());
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    doc.trailer.set("Root", catalog);
    let mut bytes = Vec::new();
    doc.save_to(&mut bytes).map_err(|e| e.to_string())?;

    let pdf = Pdf::new(Arc::new(Bytes::from(bytes))).map_err(|_| "Couldn't draw the text.")?;
    let pages = pdf.pages();
    let page = pages.first().ok_or("Couldn't draw the text.")?;
    let pixmap = hayro::render(page, &RenderCache::new(), &InterpreterSettings::default(), &RenderSettings::default(), &PixmapSettings { x_scale: scale, y_scale: scale, bg_color: TRANSPARENT });
    // Drawn premultiplied (colour already times alpha): divided back out to blend like the logo layer.
    let (lw, data) = (pixmap.width() as u32, pixmap.data_as_u8_slice());
    Ok(RgbaImage::from_fn(w, h, |x, y| {
        let i = ((y * lw + x) * 4) as usize;
        match data.get(i..i + 4) {
            Some(&[r, g, b, a]) if a > 0 => {
                let straight = |c: u8| (c as u32 * 255 / a as u32).min(255) as u8;
                Rgba([straight(r), straight(g), straight(b), a])
            }
            _ => Rgba([0, 0, 0, 0]),
        }
    }))
}

/// The logo on a see-through layer the photo's size: once, or in rows across it.
fn logo_layer(logo: &DynamicImage, w: u32, h: u32, p: &WatermarkParams) -> RgbaImage {
    let mw = (w as f32 * p.size.clamp(0.02, 1.0)).round().max(1.0) as u32;
    let mark = img::fit_within(logo, mw, (h as f32 * 0.9) as u32, fir::FilterType::Lanczos3).to_rgba8();
    let (mw, mh) = (mark.width() as f32, mark.height() as f32);
    let mut layer = RgbaImage::new(w, h);
    let spots: Vec<(f32, f32)> = if p.place == "tile" {
        tiles(w as f32, h as f32, mw * 1.6, mh * 2.2).into_iter().map(|(x, y)| (w as f32 / 2.0 + x - mw / 2.0, h as f32 / 2.0 + y - mh / 2.0)).collect()
    } else {
        vec![spot(&p.place, (w as f32, h as f32), (mw, mh))]
    };
    for (x, y) in spots.into_iter().take(5000) {
        imageops::overlay(&mut layer, &mark, x.round() as i64, y.round() as i64);
    }
    layer
}

// ---- Combining pictures ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Layout {
    /// Side by side.
    #[default]
    Row,
    /// One above the other.
    Column,
    Grid,
}

#[derive(Deserialize)]
pub struct CombineParams {
    #[serde(default)]
    layout: Layout,
    /// Pictures across each row of a grid.
    #[serde(default = "two")]
    columns: usize,
    /// Space between the pictures and around them, in pixels.
    #[serde(default)]
    gap: u32,
    /// Behind and between the pictures, like `#ffffff`. Empty: see-through (white in a JPEG).
    #[serde(default)]
    background: String,
    /// The first picture's format (GIF becomes PNG) when not given.
    format: Option<img::Format>,
}

fn two() -> usize {
    2
}

/// Most pixels a combined picture may have: bigger ones are scaled down to fit.
const MAX_COMBINED_PIXELS: f64 = 100e6;

/// POST /api/image/combine?layout=grid&columns=2&gap=16&background=%23ffffff — multipart, one `files` part per picture, in order.
/// In a row every picture is as tall as the shortest, in a column or grid as wide as the narrowest: none is enlarged.
pub async fn combine(Query(p): Query<CombineParams>, form: Multipart) -> Response {
    let files = match files(form, MAX_PHOTOS, &format!("You can combine up to {MAX_PHOTOS} pictures at once.")).await {
        Ok(files) => files,
        Err(response) => return response,
    };
    if files.len() < 2 {
        return error(StatusCode::BAD_REQUEST, "Add at least two pictures.");
    }
    match blocking(move || combined(&files, &p)).await {
        Ok((format, bytes)) => ([(header::CONTENT_TYPE, format.image_format().to_mime_type())], bytes).into_response(),
        Err(response) => response,
    }
}

fn combined(files: &[(String, Bytes)], p: &CombineParams) -> Result<(img::Format, Vec<u8>), String> {
    let decoded: Vec<_> = files.par_iter().map(|(name, bytes)| img::decode(bytes).map_err(|e| format!("{name}: {e}"))).collect::<Result<_, _>>()?;
    let format = p.format.unwrap_or(decoded[0].1);
    let pics: Vec<DynamicImage> = decoded.into_iter().map(|(_, _, i)| i).collect();
    let cols = match p.layout {
        Layout::Row => pics.len(),
        Layout::Column => 1,
        Layout::Grid => p.columns.clamp(1, pics.len()),
    };
    let short = pics.iter().map(|i| i.height()).min().unwrap_or(1) as f64;
    let narrow = pics.iter().map(|i| i.width()).min().unwrap_or(1) as f64;
    // Each picture's size at full scale: rows share a height, columns and grids a width.
    let sizes: Vec<(f64, f64)> = pics
        .iter()
        .map(|i| {
            let (w, h) = (i.width() as f64, i.height() as f64);
            if p.layout == Layout::Row { (w * short / h, short) } else { (narrow, h * narrow / w) }
        })
        .collect();
    let gap = p.gap.min(1000) as f64;
    let rows: Vec<&[(f64, f64)]> = sizes.chunks(cols).collect();
    let heights: Vec<f64> = rows.iter().map(|r| r.iter().map(|s| s.1).fold(0.0, f64::max)).collect();
    let width = rows.iter().map(|r| r.iter().map(|s| s.0).sum::<f64>() + gap * (r.len() + 1) as f64).fold(0.0, f64::max);
    let height = heights.iter().sum::<f64>() + gap * (rows.len() + 1) as f64;
    // Also kept under WebP's 16,383 pixels a side: twenty photos in a row would be far wider.
    let scale = (MAX_COMBINED_PIXELS / (width * height)).sqrt().min(16383.0 / width.max(height)).min(1.0);
    let px = |v: f64| (v * scale).round().max(1.0) as u32;
    let mut canvas = RgbaImage::from_pixel(px(width), px(height), hex(&p.background).unwrap_or(Rgba([0, 0, 0, 0])));
    let fitted: Vec<RgbaImage> = pics
        .into_par_iter()
        .zip(&sizes)
        .map(|(pic, &(w, h))| if (px(w), px(h)) == pic.dimensions() { pic.to_rgba8() } else { img::resized(&pic, px(w), px(h), fir::FilterType::Lanczos3).to_rgba8() })
        .collect();
    let mut y = gap;
    for (r, (row, row_h)) in rows.iter().zip(&heights).enumerate() {
        let mut x = gap;
        for (c, &(w, h)) in row.iter().enumerate() {
            // Shorter pictures in a grid row sit in the middle of it.
            imageops::overlay(&mut canvas, &fitted[r * cols + c], px(x) as i64, px(y + (row_h - h) / 2.0) as i64);
            x += w + gap;
        }
        y += row_h + gap;
    }
    Ok((format, img::encode_quick(&DynamicImage::ImageRgba8(canvas), format, 90)?))
}

// ---- Hide parts of a picture ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Hide {
    /// Big squares of each part's average colour.
    #[default]
    Pixelate,
    Blur,
    /// Solid black: the only one nothing can be read back from.
    Black,
}

#[derive(Deserialize)]
pub struct BlurParams {
    /// `x,y,width,height` in pixels of the upright picture, `;` between boxes.
    boxes: String,
    #[serde(default)]
    style: Hide,
    /// 1–100: how big the squares, or how strong the blur, as thousandths of the picture's longer side.
    #[serde(default = "thirty")]
    strength: u32,
}

fn thirty() -> u32 {
    30
}

/// Most boxes one picture can have.
const MAX_BOXES: usize = 100;

/// POST /api/image/blur?boxes=10,20,300,40;0,0,50,50&style=pixelate&strength=30 — body is the raw image file. The picture
/// back in its own format with each box pixelated, blurred or blacked out. Its metadata (EXIF, GPS) doesn't come with it.
pub async fn blur(Query(p): Query<BlurParams>, body: Bytes) -> Response {
    img::run(move || hidden(&body, &p)).await
}

fn hidden(input: &[u8], p: &BlurParams) -> Result<(img::Format, Vec<u8>), String> {
    let (_, format, img) = img::decode(input)?;
    let (w, h) = img.dimensions();
    let mut canvas = img.to_rgba8();
    let boxes: Vec<&str> = p.boxes.split(';').filter(|b| !b.trim().is_empty()).collect();
    if boxes.len() > MAX_BOXES {
        return Err(format!("Up to {MAX_BOXES} boxes at once."));
    }
    // A square's side, or the blur's reach, in pixels: the same share of any picture whatever its size.
    let cell = (w.max(h) as f32 * p.strength.clamp(1, 100) as f32 / 1000.0).max(2.0);
    for b in boxes {
        let n: Vec<u32> = b.split(',').map(|v| v.trim().parse()).collect::<Result<_, _>>().map_err(|_| "Each box should be x,y,width,height in pixels.")?;
        let [x, y, bw, bh] = n[..] else { return Err("Each box should be x,y,width,height in pixels.".into()) };
        // Kept inside the picture, so a box dragged past an edge still hides what it covers.
        let (x, y) = (x.min(w - 1), y.min(h - 1));
        let (bw, bh) = (bw.clamp(1, w - x), bh.clamp(1, h - y));
        let part = imageops::crop_imm(&canvas, x, y, bw, bh).to_image();
        let done = match p.style {
            Hide::Pixelate => {
                let small = imageops::resize(&part, (bw as f32 / cell).ceil() as u32, (bh as f32 / cell).ceil() as u32, imageops::FilterType::Triangle);
                imageops::resize(&small, bw, bh, imageops::FilterType::Nearest)
            }
            Hide::Blur => imageops::fast_blur(&part, cell),
            Hide::Black => RgbaImage::from_pixel(bw, bh, Rgba([0, 0, 0, 255])),
        };
        imageops::replace(&mut canvas, &done, x as i64, y as i64);
    }
    let out = if img.color().has_alpha() { DynamicImage::ImageRgba8(canvas) } else { DynamicImage::ImageRgb8(DynamicImage::ImageRgba8(canvas).to_rgb8()) };
    Ok((format, img::encode_quick(&out, format, 92)?))
}

// ---- SVG to a picture ----

#[derive(Deserialize)]
pub struct SvgParams {
    /// Width in pixels; the height follows the SVG's shape. Its own size when left out.
    width: Option<u32>,
    /// Behind it, like `#ffffff`. See-through when empty (white in a JPEG).
    #[serde(default)]
    background: String,
    /// PNG when left out.
    format: Option<img::Format>,
}

/// The computer's fonts, read once, for SVGs with text in them.
static FONTS: LazyLock<FontdbResolver> = LazyLock::new(FontdbResolver::system);

/// POST /api/image/svg?width=1024&background=%23ffffff&format=png — body is the SVG. The picture, drawn at that width.
/// Pictures inside the SVG are drawn only when they're embedded (`data:` links): it never opens files or links.
pub async fn svg(Query(p): Query<SvgParams>, body: Bytes) -> Response {
    img::run(move || rasterize(&body, &p)).await
}

fn rasterize(bytes: &[u8], p: &SvgParams) -> Result<(img::Format, Vec<u8>), String> {
    let resolvers = Resolvers { image_href: ImageHrefResolver { resolve_data: ImageHrefResolver::default_data_resolver(), resolve_string: Box::new(|_, _, _| None) }, font: &*FONTS };
    let tree = Tree::from_data(bytes, &Options::default(), &resolvers).map_err(|e| format!("This isn't an SVG that can be drawn: {e}."))?;
    let size = tree.size();
    let scale = p.width.map_or(1.0, |w| w as f32 / size.width());
    let (w, h) = ((size.width() * scale).round() as u32, (size.height() * scale).round() as u32);
    if w == 0 || h == 0 || w > 16383 || h > 16383 || w as f64 * h as f64 > MAX_COMBINED_PIXELS {
        return Err("That's too big a picture: keep it under 16,383 pixels a side and 100 megapixels.".into());
    }
    let mut pixmap = Pixmap::new(w, h).ok_or("That's too big a picture.")?;
    if let Some(c) = hex(&p.background) {
        pixmap.fill(Color::from_rgba8(c[0], c[1], c[2], c[3]));
    }
    resvg::render(&tree, Transform::from_scale(scale, scale), &mut pixmap.as_mut());
    let rgba = RgbaImage::from_raw(w, h, pixmap.take_demultiplied()).ok_or("Couldn't draw this SVG.")?;
    let format = p.format.unwrap_or(img::Format::Png);
    let out = if format == img::Format::Jpeg { DynamicImage::ImageRgb8(img::flatten_on_white(&DynamicImage::ImageRgba8(rgba))) } else { DynamicImage::ImageRgba8(rgba) };
    Ok((format, img::encode(&out, format, 92)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::ImageFormat;

    #[test]
    fn a_zip_takes_files_with_the_same_name() {
        let zip = zip_of(["image.png", "Image.png", "a/b.png", "image.png"].map(|n| (n.to_string(), vec![1])).to_vec()).unwrap();
        let names: Vec<String> = zip::ZipArchive::new(Cursor::new(zip)).unwrap().file_names().map(|n| n.unwrap().into_owned()).collect();
        assert_eq!(names, ["image.png", "Image (2).png", "a-b.png", "image (3).png"]);
    }

    fn encoded(img: &DynamicImage, format: ImageFormat) -> Vec<u8> {
        let mut out = Vec::new();
        img.write_to(&mut Cursor::new(&mut out), format).unwrap();
        out
    }

    #[test]
    fn reads_a_qr_code_where_it_is() {
        let code = qrcode::QrCode::new(b"https://example.com/hello").unwrap();
        let small = code.render::<image::Luma<u8>>().module_dimensions(8, 8).build();
        // Placed off-centre on a bigger white picture.
        let mut photo = image::GrayImage::from_pixel(900, 700, image::Luma([255]));
        imageops::overlay(&mut photo, &small, 400, 300);
        let found = read_codes(&encoded(&DynamicImage::ImageLuma8(photo), ImageFormat::Png)).unwrap();
        assert_eq!(found["codes"][0]["text"], "https://example.com/hello");
        let x = found["codes"][0]["corners"][0][0].as_f64().unwrap();
        assert!((400.0..500.0).contains(&x), "{x}");
    }

    #[test]
    fn finds_the_main_colours_most_used_first() {
        let img = RgbaImage::from_fn(100, 100, |x, _| if x < 70 { Rgba([200, 30, 30, 255]) } else { Rgba([20, 40, 220, 255]) });
        let found = main_colors(&encoded(&DynamicImage::ImageRgba8(img), ImageFormat::Png), 4).unwrap();
        assert_eq!(found["colors"][0]["hex"], "#c81e1e");
        assert_eq!(found["colors"][1]["hex"], "#1428dc");
        assert_eq!(found["colors"].as_array().unwrap().len(), 2); // only two colours to find
    }

    #[test]
    fn makes_every_favicon_size_with_round_corners() {
        let logo = encoded(&DynamicImage::ImageRgba8(RgbaImage::from_pixel(300, 200, Rgba([10, 20, 30, 255]))), ImageFormat::Png);
        let zip = favicons(&logo, &FaviconParams { padding: 0.1, background: "#ffcc00".into(), shape: Shape::Circle }).unwrap();
        let mut archive = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        assert_eq!(archive.len(), 7);
        let mut read = |name: &str| {
            let mut bytes = Vec::new();
            std::io::Read::read_to_end(&mut archive.by_name(name).unwrap(), &mut bytes).unwrap();
            bytes
        };
        let icon = image::load_from_memory(&read("android-chrome-512x512.png")).unwrap().to_rgba8();
        assert_eq!(icon.get_pixel(0, 0)[3], 0); // a corner, cut away
        assert_eq!(icon.get_pixel(256, 40).0, [255, 204, 0, 255]); // the background, above the logo
        assert!(image::load_from_memory_with_format(&read("favicon.ico"), ImageFormat::Ico).is_ok());
    }

    #[test]
    fn puts_text_in_the_corner_asked_for() {
        let photo = encoded(&DynamicImage::ImageRgb8(image::RgbImage::from_pixel(800, 600, image::Rgb([0, 0, 0]))), ImageFormat::Png);
        let p = WatermarkParams { text: "SAMPLE".into(), place: "bottom-right".into(), size: 0.3, opacity: 1.0, color: "#ffffff".into() };
        let (_, out) = mark(&photo, None, &p).unwrap();
        let out = image::load_from_memory(&out).unwrap().to_luma8();
        let lit = |x0: u32, y0: u32| (x0..x0 + 400).flat_map(|x| (y0..y0 + 300).map(move |y| (x, y))).filter(|&(x, y)| out.get_pixel(x, y)[0] > 128).count();
        assert!(lit(400, 300) > 1000 && lit(0, 0) == 0);
        let tiled = WatermarkParams { place: "tile".into(), size: 0.2, ..p };
        let (_, out) = mark(&photo, None, &tiled).unwrap();
        let out = image::load_from_memory(&out).unwrap().to_luma8();
        let lit = |x0: u32, y0: u32| (x0..x0 + 400).flat_map(|x| (y0..y0 + 300).map(move |y| (x, y))).filter(|&(x, y)| out.get_pixel(x, y)[0] > 128).count();
        assert!(lit(0, 0) > 500 && lit(400, 300) > 500);
    }
    #[test]
    fn combines_in_a_row_a_column_and_a_grid() {
        let red = encoded(&DynamicImage::ImageRgb8(image::RgbImage::from_pixel(200, 100, image::Rgb([255, 0, 0]))), ImageFormat::Png);
        let blue = encoded(&DynamicImage::ImageRgb8(image::RgbImage::from_pixel(50, 50, image::Rgb([0, 0, 255]))), ImageFormat::Png);
        let files = vec![("a.png".to_string(), Bytes::from(red)), ("b.png".to_string(), Bytes::from(blue))];
        let params = |layout, gap| CombineParams { layout, columns: 2, gap, background: "#ffffff".into(), format: None };
        let out = |p| image::load_from_memory(&combined(&files, &p).unwrap().1).unwrap().to_rgba8();
        // Row: the red one shrinks to the blue one's 50 px height.
        let row = out(params(Layout::Row, 10));
        assert_eq!(row.dimensions(), (10 + 100 + 10 + 50 + 10, 70));
        assert_eq!((row.get_pixel(5, 5).0, row.get_pixel(15, 15).0, row.get_pixel(125, 15).0), ([255; 4], [255, 0, 0, 255], [0, 0, 255, 255]));
        // Column: both 50 px wide.
        assert_eq!(out(params(Layout::Column, 0)).dimensions(), (50, 25 + 50));
        // Grid of two columns: one row, the short picture centred in it.
        let grid = out(params(Layout::Grid, 0));
        assert_eq!(grid.dimensions(), (100, 50));
        assert_eq!((grid.get_pixel(25, 2).0, grid.get_pixel(25, 25).0), ([255; 4], [255, 0, 0, 255]));
    }

    #[test]
    fn hides_only_inside_the_boxes() {
        // Stripes one pixel wide: blurring or pixelating them turns them grey.
        let stripes = image::RgbImage::from_fn(200, 100, |x, _| if x % 2 == 0 { image::Rgb([0, 0, 0]) } else { image::Rgb([255, 255, 255]) });
        let photo = encoded(&DynamicImage::ImageRgb8(stripes), ImageFormat::Png);
        for style in [Hide::Pixelate, Hide::Blur, Hide::Black] {
            let (format, out) = hidden(&photo, &BlurParams { boxes: "0,0,100,50; 150,90,500,500".into(), style, strength: 50 }).unwrap();
            let out = image::load_from_memory(&out).unwrap().to_rgb8();
            assert!(format == img::Format::Png && out.dimensions() == (200, 100));
            let grey = |x, y| out.get_pixel(x, y)[0].abs_diff(128) < 100;
            let inside = [(10, 10), (11, 10), (99, 49), (190, 95)];
            if style == Hide::Black {
                assert!(inside.iter().all(|&(x, y)| out.get_pixel(x, y).0 == [0, 0, 0]));
            } else {
                assert!(inside.iter().all(|&(x, y)| grey(x, y)), "{} not hidden", ["pixelate", "blur", "black"][style as usize]);
            }
            // Outside every box: still crisp stripes.
            assert_eq!((out.get_pixel(120, 10).0, out.get_pixel(121, 10).0), ([0, 0, 0], [255, 255, 255]));
            assert_eq!(out.get_pixel(10, 60).0, [0, 0, 0]);
        }
        assert!(hidden(&photo, &BlurParams { boxes: "1,2,3".into(), style: Hide::Blur, strength: 30 }).is_err());
    }

    #[test]
    fn draws_an_svg_at_the_width_asked_and_opens_no_files() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50"><rect x="50" width="50" height="50" fill="#ff0000"/><image href="C:/Windows/win.ini" width="10" height="10"/></svg>"##;
        let draw = |width, background: &str, format| {
            let (_, out) = rasterize(svg, &SvgParams { width, background: background.into(), format }).unwrap();
            image::load_from_memory(&out).unwrap().to_rgba8()
        };
        let big = draw(Some(400), "", None);
        assert_eq!(big.dimensions(), (400, 200));
        assert_eq!((big.get_pixel(10, 10)[3], big.get_pixel(300, 100).0), (0, [255, 0, 0, 255])); // see-through, then red
        assert_eq!(draw(None, "#0000ff", None).get_pixel(10, 10).0, [0, 0, 255, 255]);
        assert_eq!(draw(None, "", Some(img::Format::Jpeg)).dimensions(), (100, 50));
        assert!(rasterize(b"not an svg", &SvgParams { width: None, background: String::new(), format: None }).is_err());
        assert!(rasterize(svg, &SvgParams { width: Some(100_000), background: String::new(), format: None }).is_err());
    }
}
