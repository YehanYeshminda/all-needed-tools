use std::{
    collections::{HashMap, HashSet},
    io::Cursor,
};

use axum::{
    Json,
    body::Bytes,
    extract::Query,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use image::{
    DynamicImage, GenericImageView, ImageDecoder, ImageError, ImageFormat, ImageReader, Limits, Rgb, RgbImage,
    imageops,
    metadata::Orientation,
};
use fast_image_resize::{self as fir, ResizeAlg, ResizeOptions, Resizer};
use oxipng::{BitDepth, ColorType, RGBA8, RawImage};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;
use webp::{Encoder, WebPConfig};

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
    /// 1–100. For PNG, below 100 means up to 256 colours (fewer at low quality), dithered.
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

#[derive(Deserialize)]
pub struct EditParams {
    format: Option<Format>,
    /// Higher than the compressor's default: an edit shouldn't visibly cost quality.
    #[serde(default = "edit_quality")]
    quality: u8,
    /// Clockwise: 0, 90, 180 or 270.
    #[serde(default)]
    rotate: u16,
    /// Mirrored left to right, and top to bottom, after turning.
    #[serde(default)]
    flip_h: bool,
    #[serde(default)]
    flip_v: bool,
    /// `x,y,width,height` in pixels of the turned and flipped image.
    crop: Option<String>,
}

fn edit_quality() -> u8 {
    90
}

/// POST /api/image/edit?rotate=90&flip_h=true&crop=10,20,800,600&format=jpeg — body is the raw image file.
/// Turns, then flips, then crops.
pub async fn edit_handler(Query(p): Query<EditParams>, body: Bytes) -> Response {
    run(move || edit(&body, &p)).await
}

fn edit(input: &[u8], p: &EditParams) -> Result<(Format, Vec<u8>), String> {
    let (_, default_out, img) = decode(input)?;
    let mut img = match p.rotate {
        0 => img,
        90 => img.rotate90(),
        180 => img.rotate180(),
        270 => img.rotate270(),
        _ => return Err("Turn by 90, 180 or 270 degrees.".into()),
    };
    if p.flip_h {
        img = img.fliph();
    }
    if p.flip_v {
        img = img.flipv();
    }
    if let Some(crop) = &p.crop {
        let n: Vec<u32> = crop.split(',').map(|v| v.trim().parse()).collect::<Result<_, _>>().map_err(|_| "The crop should be x,y,width,height in pixels.")?;
        let [x, y, w, h] = n[..] else { return Err("The crop should be x,y,width,height in pixels.".into()) };
        if w == 0 || h == 0 || x.saturating_add(w) > img.width() || y.saturating_add(h) > img.height() {
            return Err(format!("The crop has to fit inside the {} × {} image.", img.width(), img.height()));
        }
        img = img.crop_imm(x, y, w, h);
    }
    let format = p.format.unwrap_or(default_out);
    Ok((format, encode(&img, format, p.quality)?))
}

/// Runs an image job off the async threads, a few at a time, and sends back the image.
pub(crate) async fn run(job: impl FnOnce() -> Result<(Format, Vec<u8>), String> + Send + 'static) -> Response {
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
    let lanczos = fir::FilterType::Lanczos3;
    let img = match target {
        None => img,
        Some((tw, th, _)) if tw > MAX_SIDE || th > MAX_SIDE || tw as u64 * th as u64 * 4 > MAX_DECODED_BYTES => {
            return Err(format!("{tw} × {th} is too big. Keep each side under {} px and the image under 64 megapixels.", MAX_SIDE + 1));
        }
        Some((tw, th, Fit::Contain)) => fit_within(&img, tw, th, lanczos),
        Some((tw, th, Fit::Cover)) => scale(&img, tw, th, ResizeOptions::new().resize_alg(ResizeAlg::Convolution(lanczos)).fit_into_destination(None)),
        Some((tw, th, Fit::Stretch)) => resized(&img, tw, th, lanczos),
    };
    let format = p.format.unwrap_or(default_out);
    Ok((format, encode(&img, format, p.quality)?))
}

fn scale(img: &DynamicImage, w: u32, h: u32, options: ResizeOptions) -> DynamicImage {
    let mut out = DynamicImage::new(w.max(1), h.max(1), img.color());
    match Resizer::new().resize(img, &mut out, &options) {
        Ok(()) => out,
        Err(_) => img.resize_exact(w.max(1), h.max(1), imageops::FilterType::Lanczos3), // a pixel type it doesn't take
    }
}

/// The image at exactly this size. Uses the processor's vector instructions: many times quicker than the image crate's own.
pub(crate) fn resized(img: &DynamicImage, w: u32, h: u32, filter: fir::FilterType) -> DynamicImage {
    scale(img, w, h, ResizeOptions::new().resize_alg(ResizeAlg::Convolution(filter)))
}

/// The image as big as fits in this box, up or down, keeping its shape.
pub(crate) fn fit_within(img: &DynamicImage, w: u32, h: u32, filter: fir::FilterType) -> DynamicImage {
    let ratio = (w as f64 / img.width() as f64).min(h as f64 / img.height() as f64);
    let side = |v: u32| ((v as f64 * ratio).round() as u32).max(1);
    resized(img, side(img.width()), side(img.height()), filter)
}

/// How many jobs that each hold `bytes` to run at once: as many as fit in about 1 GB, one a core at most.
pub(crate) fn at_once(bytes: f64) -> usize {
    ((1e9 / bytes.max(1.0)) as usize).clamp(1, crate::pdf::cores())
}

/// A picture's stored size, from its header alone.
pub(crate) fn dimensions(input: &[u8]) -> Option<(u32, u32)> {
    ImageReader::new(Cursor::new(input)).with_guessed_format().ok()?.into_dimensions().ok()
}

/// The image upright, its file type, and the format to write when none is asked for (GIF becomes PNG).
pub(crate) fn decode(input: &[u8]) -> Result<(Option<ImageFormat>, Format, DynamicImage), String> {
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
        Format::Jpeg => encode_jpeg(img, quality, false),
        Format::Png => encode_png(img),
        Format::Webp => encode_webp(img, quality),
    }
}

fn compress(input: &[u8], p: &Params) -> Result<(Format, Vec<u8>), String> {
    let (in_format, default_out, mut img) = decode(input)?;
    let resized = match p.max_width {
        Some(w) if w > 0 && w < img.width() => {
            img = fit_within(&img, w, u32::MAX, fir::FilterType::Lanczos3);
            true
        }
        _ => false,
    };

    let out_format = p.format.unwrap_or(default_out);
    let out = match out_format {
        // Only the compressor makes PNGs lossy; resizing, cropping and the rest keep them exact.
        Format::Png => encode_png_palette(&img, p.quality)?,
        _ => encode(&img, out_format, p.quality)?,
    };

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

/// Like `encode`, but JPEGs skip mozjpeg's slow search for the smallest file. Measured on a 12-megapixel photo: 0.2 s instead
/// of 2.2 s, looks the same, about a fifth bigger. For tools that redraw the picture as you work, not the compressor.
pub(crate) fn encode_quick(img: &DynamicImage, format: Format, quality: u8) -> Result<Vec<u8>, String> {
    match format {
        Format::Jpeg => encode_jpeg(img, quality.clamp(1, 100) as f32, true),
        _ => encode(img, format, quality),
    }
}

/// mozjpeg with its default max-compression profile (progressive + trellis quantization), unless `quick`.
fn encode_jpeg(img: &DynamicImage, quality: f32, quick: bool) -> Result<Vec<u8>, String> {
    // Grey pictures (scans, mostly) are written as grey: one channel instead of three.
    let (space, pixels) = if img.color().has_color() {
        (mozjpeg::ColorSpace::JCS_RGB, flatten_on_white(img).into_raw())
    } else {
        let blend = |[l, a]: [u8; 2]| ((l as u32 * a as u32 + 255 * (255 - a as u32)) / 255) as u8;
        (mozjpeg::ColorSpace::JCS_GRAYSCALE, img.to_luma_alpha8().pixels().map(|p| blend(p.0)).collect())
    };
    let mut c = mozjpeg::Compress::new(space);
    if quick {
        c.set_fastest_defaults();
        c.set_optimize_coding(true); // 4% smaller for next to no time
    }
    c.set_size(img.width() as usize, img.height() as usize);
    c.set_quality(quality);
    let mut c = c.start_compress(Vec::new()).map_err(|e| e.to_string())?;
    c.write_scanlines(&pixels).map_err(|e| e.to_string())?;
    c.finish().map_err(|e| e.to_string())
}

/// JPEG has no transparency; blend onto white so transparent areas don't turn black.
pub(crate) fn flatten_on_white(img: &DynamicImage) -> RgbImage {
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
    let (color, data) = if img.color().has_alpha() {
        (ColorType::RGBA, img.to_rgba8().into_raw())
    } else {
        (ColorType::RGB { transparent_color: None }, img.to_rgb8().into_raw())
    };
    optimized_png(img.width(), img.height(), color, data)
}

fn optimized_png(width: u32, height: u32, color: ColorType, data: Vec<u8>) -> Result<Vec<u8>, String> {
    // ponytail: measured on a 4K photo, preset 3 = 11.6 s vs preset 0 = 0.3 s (21% bigger file).
    // Thorough for normal graphics/screenshots, fast above 4 MP; a background job queue if big PNGs matter.
    let preset = if width as u64 * height as u64 > 4_000_000 { 0 } else { 3 };
    RawImage::new(width, height, color, BitDepth::Eight, data)
        .and_then(|raw| raw.create_optimized_png(&oxipng::Options::from_preset(preset)))
        .map_err(|e| e.to_string())
}

/// The compressor's PNG: like TinyPNG, at most 256 colours (fewer at low quality) with dithering to hide the steps,
/// then oxipng. Pictures that already have that few colours, and quality 100, stay exact.
/// Measured: a photo saved as PNG 1,424 → 471 KB, a screenshot 191 → 77 KB (lossless managed 1,255 and 146).
fn encode_png_palette(img: &DynamicImage, quality: u8) -> Result<Vec<u8>, String> {
    let colors = match quality {
        100.. => return encode_png(img),
        70.. => 256,
        40.. => 128,
        _ => 64,
    };
    if few_colors(img, colors) {
        return encode_png(img);
    }
    let mut rgba = img.to_rgba8();
    // NeuQuant over Wu or k-means (quantette): sharpest gradients and exact flat colours in a side-by-side, and it keeps alpha.
    let nq = color_quant::NeuQuant::new(10, colors, rgba.as_raw());
    imageops::dither(&mut rgba, &nq);
    let palette: Vec<RGBA8> = nq.color_map_rgba().chunks_exact(4).map(|c| RGBA8::new(c[0], c[1], c[2], c[3])).collect();
    // Dithering left only palette colours, so each pixel's index is a lookup.
    let index: HashMap<[u8; 4], u8> = palette.iter().enumerate().map(|(i, c)| ([c.r, c.g, c.b, c.a], i as u8)).collect();
    let indices = rgba.pixels().map(|p| index.get(&p.0).copied().unwrap_or_else(|| nq.index_of(&p.0) as u8)).collect();
    optimized_png(rgba.width(), rgba.height(), ColorType::Indexed { palette }, indices)
}

/// Whether the picture uses no more than `cap` colours (transparency included). Stops counting once past it.
fn few_colors(img: &DynamicImage, cap: usize) -> bool {
    let mut seen = HashSet::new();
    img.pixels().all(|(_, _, p)| {
        seen.insert(p.0);
        seen.len() <= cap
    })
}

fn encode_webp(img: &DynamicImage, quality: f32) -> Result<Vec<u8>, String> {
    if img.width() > MAX_SIDE || img.height() > MAX_SIDE {
        return Err(format!("WebP pictures can be at most {MAX_SIDE} pixels a side, and this one is {} × {}. Make it smaller, or pick another format.", img.width(), img.height()));
    }
    let (rgba, rgb);
    let encoder = if img.color().has_alpha() {
        rgba = img.to_rgba8();
        Encoder::from_rgba(&rgba, rgba.width(), rgba.height())
    } else {
        rgb = img.to_rgb8();
        Encoder::from_rgb(&rgb, rgb.width(), rgb.height())
    };
    let mut config = WebPConfig::new().map_err(|_| "Could not set up the WebP encoder.")?;
    config.quality = quality;
    config.method = 6; // libwebp's slowest, most thorough search: ~4% smaller photos for ~30% more time
    let encode = |config: &WebPConfig| encoder.encode_advanced(config).map(|m| m.to_vec()).map_err(|e| format!("Could not write WebP: {e:?}"));
    let lossy = encode(&config)?;
    // Screenshots, logos and other graphics (few colours) often come out smaller lossless, and then lose nothing:
    // a screenshot was 21 KB lossless against 197 KB lossy. Photos are many times bigger lossless, so they skip it.
    if few_colors(img, 1 << 15) {
        config.lossless = 1;
        config.method = 4;
        config.quality = 75.0; // for lossless, how hard to try
        let lossless = encode(&config)?;
        if lossless.len() < lossy.len() {
            return Ok(lossless);
        }
    }
    Ok(lossy)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use image::{GrayImage, Luma, Rgba, RgbaImage};

    fn png_bytes(img: DynamicImage) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    fn params(format: Option<Format>, max_width: Option<u32>) -> Params {
        Params { format, quality: 75, max_width }
    }

    #[test]
    fn turns_flips_then_crops() {
        // 4 × 2, every pixel its own colour: red value = x, green = y.
        let src = DynamicImage::ImageRgb8(RgbImage::from_fn(4, 2, |x, y| Rgb([x as u8 * 60, y as u8 * 200, 0])));
        let input = png_bytes(src);
        let edited = |rotate, flip_h, crop: Option<&str>| {
            let p = EditParams { format: Some(Format::Png), quality: 90, rotate, flip_h, flip_v: false, crop: crop.map(Into::into) };
            image::load_from_memory(&edit(&input, &p).unwrap().1).unwrap().to_rgb8()
        };
        // A quarter turn clockwise: 2 × 4, and the old bottom-left corner is now top-left.
        let turned = edited(90, false, None);
        assert_eq!(turned.dimensions(), (2, 4));
        assert_eq!(turned.get_pixel(0, 0).0, [0, 200, 0]);
        // Then mirrored: the old top-left corner is top-left again.
        assert_eq!(edited(90, true, None).get_pixel(0, 0).0, [0, 0, 0]);
        // Then cropped, in the turned image's pixels.
        let cropped = edited(90, false, Some("1,1,1,3"));
        assert_eq!(cropped.dimensions(), (1, 3));
        assert_eq!(cropped.get_pixel(0, 0).0, [60, 0, 0]);

        let bad = |rotate, crop: &str| edit(&input, &EditParams { format: None, quality: 90, rotate, flip_h: false, flip_v: false, crop: Some(crop.into()) }).err().unwrap();
        assert!(bad(0, "0,0,5,1").contains("fit inside the 4 × 2"));
        assert!(bad(0, "1,2").contains("x,y,width,height"));
        assert!(bad(45, "0,0,1,1").contains("90, 180 or 270"));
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

    /// A different, unguessable-looking number for each input: noise PNG and Flate can't squeeze.
    pub(crate) fn scramble(i: u32) -> u32 {
        let h = (i ^ (i >> 16)).wrapping_mul(0x85EB_CA6B);
        let h = (h ^ (h >> 13)).wrapping_mul(0xC2B2_AE35);
        h ^ (h >> 16)
    }

    #[test]
    fn palettes_photos_keeps_graphics_exact_and_writes_grey_as_grey() {
        let at = |input: &[u8], format, quality| compress(input, &Params { format: Some(format), quality, max_width: None }).unwrap().1;
        let has = |bytes: &[u8], chunk: &[u8]| bytes.windows(4).any(|w| w == chunk);
        // Noise stands in for a photo: thousands of colours, and a transparent left half.
        let noise = RgbaImage::from_fn(300, 200, |x, y| {
            let h = scramble(y * 300 + x);
            Rgba([h as u8, (h >> 8) as u8, (h >> 16) as u8, if x < 150 { 0 } else { 255 }])
        });
        let photo = png_bytes(DynamicImage::ImageRgba8(noise.clone()));
        let (lossy, exact) = (at(&photo, Format::Png, 75), at(&photo, Format::Png, 100));
        assert!(has(&lossy, b"PLTE") && !has(&exact, b"PLTE"));
        assert!(lossy.len() < exact.len() / 2, "{} vs {}", lossy.len(), exact.len());
        assert_eq!(image::load_from_memory(&lossy).unwrap().to_rgba8().get_pixel(10, 10).0[3], 0);
        assert_eq!(image::load_from_memory(&exact).unwrap().to_rgba8(), noise);
        assert!(!has(&at(&photo, Format::Webp, 75), b"VP8L"));

        // Four flat colours: exact even at low quality, and WebP picks lossless.
        let colors = [Rgb([255, 0, 0]), Rgb([0, 0, 255]), Rgb([250, 250, 250]), Rgb([10, 10, 10])];
        let flat = RgbImage::from_fn(300, 200, |x, y| colors[((x / 50 + y / 50) % 4) as usize]);
        let graphic = png_bytes(DynamicImage::ImageRgb8(flat.clone()));
        assert_eq!(image::load_from_memory(&at(&graphic, Format::Png, 20)).unwrap().to_rgb8(), flat);
        let webp = at(&graphic, Format::Webp, 75);
        assert!(has(&webp, b"VP8L"));
        assert_eq!(image::load_from_memory(&webp).unwrap().to_rgb8(), flat);

        let grey = DynamicImage::ImageLuma8(GrayImage::from_fn(64, 64, |x, _| Luma([x as u8 * 4])));
        let jpeg = encode(&grey, Format::Jpeg, 80).unwrap();
        assert_eq!(image::load_from_memory(&jpeg).unwrap().color(), image::ColorType::L8);
    }
}
