use std::io::Cursor;

use axum::{
    Json,
    body::Bytes,
    extract::Query,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use image::{
    DynamicImage, ImageDecoder, ImageError, ImageFormat, ImageReader, Limits, Rgb, RgbImage,
    imageops::FilterType, metadata::Orientation,
};
use oxipng::{BitDepth, ColorType, RawImage};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;

// ponytail: fixed 4 concurrent jobs × ≤256 MB decoded each bounds memory; tune to the deploy box's CPU/RAM.
static JOBS: Semaphore = Semaphore::const_new(4);
const MAX_DECODED_BYTES: u64 = 256 * 1024 * 1024;
/// WebP's limit, so every format can write the result.
const MAX_SIDE: u32 = 16383;
pub const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Format {
    Jpeg,
    Png,
    Webp,
}

impl Format {
    pub(crate) fn image_format(self) -> ImageFormat {
        match self {
            Format::Jpeg => ImageFormat::Jpeg,
            Format::Png => ImageFormat::Png,
            Format::Webp => ImageFormat::WebP,
        }
    }
}

#[derive(Deserialize)]
pub struct Params {
    /// Output format; defaults to the input's (GIF becomes PNG).
    format: Option<Format>,
    /// 1–100, for JPEG and WebP. PNG output is always lossless.
    #[serde(default = "default_quality")]
    quality: u8,
    /// Shrink so width ≤ this, keeping aspect ratio. Never enlarges.
    max_width: Option<u32>,
}

fn default_quality() -> u8 {
    75
}

/// POST /api/image/compress?format=webp&quality=75&max_width=1920 — body is the raw image file.
pub async fn handler(Query(p): Query<Params>, body: Bytes) -> Response {
    run(move || compress(&body, &p)).await
}

#[derive(Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "lowercase")]
enum Fit {
    /// Fit inside the box, keeping the shape.
    #[default]
    Contain,
    /// Fill the box exactly, cropping what sticks out.
    Cover,
    /// Fill the box exactly, squashing or stretching.
    Stretch,
}

#[derive(Deserialize)]
pub struct ResizeParams {
    format: Option<Format>,
    #[serde(default = "default_quality")]
    quality: u8,
    /// Give one side to scale to it, both to fit/fill/stretch to that box, or neither to only convert.
    width: Option<u32>,
    height: Option<u32>,
    #[serde(default)]
    fit: Fit,
}

/// POST /api/image/resize?width=800&height=600&fit=cover&format=webp — body is the raw image file. Enlarges too.
pub async fn resize_handler(Query(p): Query<ResizeParams>, body: Bytes) -> Response {
    run(move || resize(&body, &p)).await
}

/// Runs an image job off the async threads, a few at a time, and sends back the image.
async fn run(job: impl FnOnce() -> Result<(Format, Vec<u8>), String> + Send + 'static) -> Response {
    let _permit = JOBS.acquire().await.expect("semaphore is never closed");
    match tokio::task::spawn_blocking(job).await {
        Ok(Ok((format, bytes))) => ([(header::CONTENT_TYPE, format.image_format().to_mime_type())], bytes).into_response(),
        Ok(Err(msg)) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
        // A codec panicked (mozjpeg reports errors by unwinding).
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "Could not process this image." }))).into_response(),
    }
}

fn resize(input: &[u8], p: &ResizeParams) -> Result<(Format, Vec<u8>), String> {
    let (_, default_out, img) = decode(input)?;
    // A missing side follows the image's shape.
    let scaled = |side: u32, by: u32, of: u32| ((side as u64 * by as u64) as f64 / of as f64).round().max(1.0) as u32;
    let (w, h) = (img.width(), img.height());
    let target = match (p.width.filter(|&v| v > 0), p.height.filter(|&v| v > 0)) {
        (None, None) => None,
        (Some(tw), None) => Some((tw, scaled(h, tw, w), Fit::Stretch)),
        (None, Some(th)) => Some((scaled(w, th, h), th, Fit::Stretch)),
        (Some(tw), Some(th)) => Some((tw, th, p.fit)),
    };
    let img = match target {
        None => img,
        Some((tw, th, _)) if tw > MAX_SIDE || th > MAX_SIDE || tw as u64 * th as u64 * 4 > MAX_DECODED_BYTES => {
            return Err(format!("{tw} × {th} is too big. Keep each side under {} px and the image under 64 megapixels.", MAX_SIDE + 1));
        }
        Some((tw, th, Fit::Contain)) => img.resize(tw, th, FilterType::Lanczos3),
        Some((tw, th, Fit::Cover)) => img.resize_to_fill(tw, th, FilterType::Lanczos3),
        Some((tw, th, Fit::Stretch)) => img.resize_exact(tw, th, FilterType::Lanczos3),
    };
    let format = p.format.unwrap_or(default_out);
    Ok((format, encode(&img, format, p.quality)?))
}

/// The image upright, its file type, and the format to write when none is asked for (GIF becomes PNG).
fn decode(input: &[u8]) -> Result<(Option<ImageFormat>, Format, DynamicImage), String> {
    const UNSUPPORTED: &str = "Unsupported or corrupt image. Use JPEG, PNG, WebP or GIF.";
    let mut reader = ImageReader::new(Cursor::new(input)).with_guessed_format().map_err(|_| UNSUPPORTED)?;
    let in_format = reader.format();
    let default_out = match in_format {
        Some(ImageFormat::Jpeg) => Format::Jpeg,
        Some(ImageFormat::Png | ImageFormat::Gif) => Format::Png,
        Some(ImageFormat::WebP) => Format::Webp,
        _ => return Err(UNSUPPORTED.into()),
    };
    let mut limits = Limits::default();
    limits.max_alloc = Some(MAX_DECODED_BYTES);
    reader.limits(limits);

    let mut decoder = reader.into_decoder().map_err(decode_err)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut img = DynamicImage::from_decoder(decoder).map_err(decode_err)?;
    // Phone photos store rotation in EXIF; bake it in since EXIF is dropped on re-encode.
    img.apply_orientation(orientation);
    Ok((in_format, default_out, img))
}

pub(crate) fn encode(img: &DynamicImage, format: Format, quality: u8) -> Result<Vec<u8>, String> {
    let quality = quality.clamp(1, 100) as f32;
    match format {
        Format::Jpeg => encode_jpeg(img, quality),
        Format::Png => encode_png(img),
        Format::Webp => Ok(encode_webp(img, quality)),
    }
}

fn compress(input: &[u8], p: &Params) -> Result<(Format, Vec<u8>), String> {
    let (in_format, default_out, mut img) = decode(input)?;
    let resized = match p.max_width {
        Some(w) if w > 0 && w < img.width() => {
            img = img.resize(w, u32::MAX, FilterType::Lanczos3);
            true
        }
        _ => false,
    };

    let out_format = p.format.unwrap_or(default_out);
    let out = encode(&img, out_format, p.quality)?;

    // Re-encoding an already-optimized file can make it bigger: hand back the original instead.
    let same_file_type = in_format == Some(out_format.image_format());
    if same_file_type && !resized && out.len() >= input.len() {
        return Ok((out_format, input.to_vec()));
    }
    Ok((out_format, out))
}

fn decode_err(e: ImageError) -> String {
    match e {
        ImageError::Limits(_) => "Image is too large to process (over 256 MB once decoded).".into(),
        e => format!("Could not read this image: {e}"),
    }
}

/// mozjpeg with its default max-compression profile (progressive + trellis quantization).
fn encode_jpeg(img: &DynamicImage, quality: f32) -> Result<Vec<u8>, String> {
    let rgb = flatten_on_white(img);
    let mut c = mozjpeg::Compress::new(mozjpeg::ColorSpace::JCS_RGB);
    c.set_size(rgb.width() as usize, rgb.height() as usize);
    c.set_quality(quality);
    let mut c = c.start_compress(Vec::new()).map_err(|e| e.to_string())?;
    c.write_scanlines(rgb.as_raw()).map_err(|e| e.to_string())?;
    c.finish().map_err(|e| e.to_string())
}

/// JPEG has no transparency; blend onto white so transparent areas don't turn black.
fn flatten_on_white(img: &DynamicImage) -> RgbImage {
    if !img.color().has_alpha() {
        return img.to_rgb8();
    }
    let rgba = img.to_rgba8();
    RgbImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [r, g, b, a] = rgba.get_pixel(x, y).0;
        let blend = |c: u8| ((c as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
        Rgb([blend(r), blend(g), blend(b)])
    })
}

/// Lossless: oxipng picks the smallest color type, palette and filters.
fn encode_png(img: &DynamicImage) -> Result<Vec<u8>, String> {
    // ponytail: measured on a 4K photo, preset 3 = 11.6 s vs preset 0 = 0.3 s (21% bigger file).
    // Thorough for normal graphics/screenshots, fast above 4 MP; a background job queue if big PNGs matter.
    let preset = if img.width() as u64 * img.height() as u64 > 4_000_000 { 0 } else { 3 };
    let opts = oxipng::Options::from_preset(preset);
    let (color, data) = if img.color().has_alpha() {
        (ColorType::RGBA, img.to_rgba8().into_raw())
    } else {
        (ColorType::RGB { transparent_color: None }, img.to_rgb8().into_raw())
    };
    RawImage::new(img.width(), img.height(), color, BitDepth::Eight, data)
        .and_then(|raw| raw.create_optimized_png(&opts))
        .map_err(|e| e.to_string())
}

fn encode_webp(img: &DynamicImage, quality: f32) -> Vec<u8> {
    if img.color().has_alpha() {
        let rgba = img.to_rgba8();
        webp::Encoder::from_rgba(&rgba, rgba.width(), rgba.height()).encode(quality).to_vec()
    } else {
        let rgb = img.to_rgb8();
        webp::Encoder::from_rgb(&rgb, rgb.width(), rgb.height()).encode(quality).to_vec()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgba, RgbaImage};

    fn png_bytes(img: DynamicImage) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    fn params(format: Option<Format>, max_width: Option<u32>) -> Params {
        Params { format, quality: 75, max_width }
    }

    #[test]
    fn converts_resizes_flattens_and_rejects() {
        // Photo-like gradient with a transparent left half.
        let src = RgbaImage::from_fn(400, 300, |x, y| Rgba([(x % 256) as u8, (y % 256) as u8, 128, if x < 200 { 0 } else { 255 }]));
        let input = png_bytes(DynamicImage::ImageRgba8(src));

        for (f, fmt) in [(Format::Jpeg, ImageFormat::Jpeg), (Format::Png, ImageFormat::Png), (Format::Webp, ImageFormat::WebP)] {
            let (_, out) = compress(&input, &params(Some(f), None)).unwrap();
            let decoded = image::load_from_memory_with_format(&out, fmt).unwrap();
            assert_eq!((decoded.width(), decoded.height()), (400, 300));
        }

        // JPEG: transparent area becomes white, not black.
        let (_, jpg) = compress(&input, &params(Some(Format::Jpeg), None)).unwrap();
        let px = image::load_from_memory(&jpg).unwrap().to_rgb8().get_pixel(50, 50).0;
        assert!(px.iter().all(|&c| c > 240), "expected white, got {px:?}");

        // Resize keeps aspect ratio and never enlarges.
        let (_, small) = compress(&input, &params(Some(Format::Webp), Some(100))).unwrap();
        assert_eq!(image::load_from_memory(&small).unwrap().width(), 100);
        let (_, same) = compress(&input, &params(Some(Format::Webp), Some(5000))).unwrap();
        assert_eq!(image::load_from_memory(&same).unwrap().width(), 400);

        // Already-optimal PNG comes back unchanged rather than bigger.
        let (_, opt) = compress(&input, &params(None, None)).unwrap();
        let (fmt, again) = compress(&opt, &params(None, None)).unwrap();
        assert!(fmt == Format::Png && again.len() <= opt.len());

        assert!(compress(b"definitely not an image", &params(None, None)).is_err());
    }

    #[test]
    fn resizes_to_one_side_or_a_box() {
        let input = png_bytes(DynamicImage::ImageRgb8(RgbImage::from_fn(400, 200, |x, _| Rgb([(x % 256) as u8, 0, 0]))));
        let size = |width, height, fit| {
            let p = ResizeParams { format: Some(Format::Png), quality: 75, width, height, fit };
            let (_, out) = resize(&input, &p).unwrap();
            let img = image::load_from_memory(&out).unwrap();
            (img.width(), img.height())
        };
        assert_eq!(size(Some(100), None, Fit::Contain), (100, 50)); // one side keeps the shape
        assert_eq!(size(None, Some(400), Fit::Contain), (800, 400)); // and can enlarge
        assert_eq!(size(Some(100), Some(100), Fit::Contain), (100, 50)); // fits inside
        assert_eq!(size(Some(100), Some(100), Fit::Cover), (100, 100)); // crops to fill
        assert_eq!(size(Some(50), Some(300), Fit::Stretch), (50, 300));
        assert_eq!(size(None, None, Fit::Contain), (400, 200)); // convert only
        let huge = ResizeParams { format: None, quality: 75, width: Some(20000), height: None, fit: Fit::Contain };
        assert!(resize(&input, &huge).err().unwrap().contains("too big"));
    }
}
