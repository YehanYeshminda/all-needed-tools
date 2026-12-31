use std::{
    collections::{BTreeSet, HashSet},
    io::{Cursor, Write},
    panic::{AssertUnwindSafe, catch_unwind},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};

use axum::{
    Json,
    body::Bytes,
    extract::{Multipart, Query},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use hayro::{
    PixmapSettings, RenderCache, RenderSettings,
    hayro_interpret::InterpreterSettings,
    hayro_syntax::{Pdf, page::Page},
    vello_cpu::color::palette::css::WHITE,
};
use image::{
    DynamicImage, RgbImage,
    codecs::png::{CompressionType, FilterType as PngFilter, PngEncoder},
};
use lopdf::{Bookmark, Dictionary, Document, Object, ObjectId, dictionary};
use serde::Deserialize;
use serde_json::json;
use tokio::sync::Semaphore;
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

use crate::img;

// ponytail: fixed 4 concurrent PDF jobs (each holds its inputs parsed in memory); tune to the deploy box.
static JOBS: Semaphore = Semaphore::const_new(4);
/// Upload limit: all files together for a merge, the one file for a split.
pub const MAX_TOTAL_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_FILES: usize = 30;
/// Most files one split can make.
const MAX_SPLIT_FILES: usize = 500;
/// Page pictures fit this box, twice the tile on screen so they stay sharp on HiDPI screens.
const THUMB_BOX: (f32, f32) = (200.0, 260.0);
// ponytail: pages not drawn by then get no picture (a page already being drawn still finishes);
// render on demand per page if very long or heavy PDFs need every one.
const THUMB_BUDGET: Duration = Duration::from_secs(4);
/// Pages drawn as images are scaled down to stay under this many pixels each.
const MAX_PAGE_PIXELS: f32 = 25e6;
/// And one request draws at most this many pixels in all (about 57 A4 pages at 300 DPI, 230 at 150).
const MAX_DRAWN_PIXELS: f64 = 5e8;

pub(crate) fn error(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(json!({ "error": msg.into() }))).into_response()
}

/// Runs CPU-heavy PDF work off the async threads, a few jobs at a time.
pub(crate) async fn blocking<T: Send + 'static>(job: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, Response> {
    let _permit = JOBS.acquire().await.expect("semaphore is never closed");
    match tokio::task::spawn_blocking(job).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(msg)) => Err(error(StatusCode::BAD_REQUEST, msg)),
        Err(_) => Err(error(StatusCode::INTERNAL_SERVER_ERROR, "Could not process this file.")),
    }
}

pub(crate) fn load(name: &str, bytes: &[u8]) -> Result<Document, String> {
    let locked = || format!("{name} is password-protected. Remove the password and try again.");
    let doc = Document::load_mem(bytes).map_err(|e| match e {
        lopdf::Error::InvalidPassword | lopdf::Error::Decryption(_) => locked(),
        _ => format!("{name} isn't a valid PDF or is damaged."),
    })?;
    // lopdf opens PDFs that only restrict editing (empty open-password) itself; if it couldn't, it loads them still locked.
    if doc.is_encrypted() && !doc.was_encrypted() {
        return Err(locked());
    }
    Ok(doc)
}

pub(crate) fn save(mut doc: Document) -> Result<Vec<u8>, String> {
    doc.prune_objects(); // drops what nothing points to any more
    doc.compress();
    let mut pdf = Vec::new();
    doc.save_to(&mut pdf).map_err(|e| e.to_string())?;
    Ok(pdf)
}

/// POST /api/pdf/merge — multipart form, one `files` part per PDF, merged in the order sent.
pub async fn handler(form: Multipart) -> Response {
    let files = match files(form, MAX_FILES, &format!("You can merge up to {MAX_FILES} files at once.")).await {
        Ok(files) => files,
        Err(response) => return response,
    };
    if files.len() < 2 {
        return error(StatusCode::BAD_REQUEST, "Add at least two PDF files to merge.");
    }

    match blocking(move || merge(&files)).await {
        Ok(pdf) => ([(header::CONTENT_TYPE, "application/pdf")], pdf).into_response(),
        Err(response) => response,
    }
}

/// Every file in a multipart form, with its name, up to `max` of them.
pub(crate) async fn files(mut form: Multipart, max: usize, too_many: &str) -> Result<Vec<(String, Bytes)>, Response> {
    let mut files = Vec::new();
    while let Some(field) = form.next_field().await.map_err(upload_error)? {
        let name = field.file_name().unwrap_or("file").to_string();
        files.push((name, field.bytes().await.map_err(upload_error)?));
        if files.len() > max {
            return Err(error(StatusCode::BAD_REQUEST, too_many));
        }
    }
    Ok(files)
}

pub(crate) fn upload_error(e: axum::extract::multipart::MultipartError) -> Response {
    if e.status() == StatusCode::PAYLOAD_TOO_LARGE {
        return error(StatusCode::PAYLOAD_TOO_LARGE, "Files are over 50 MB in total. Remove some and try again.");
    }
    error(e.status(), e.body_text())
}

/// Appends every page of every file, in order, into one new document with a bookmark per file.
fn merge(files: &[(String, Bytes)]) -> Result<Vec<u8>, String> {
    let mut out = Document::with_version("1.7");
    let pages_id = out.new_object_id();
    let mut kids: Vec<ObjectId> = Vec::new();
    let mut bookmarks = Vec::new();

    for (name, bytes) in files {
        let mut doc = load(name, bytes)?;

        // Pages can inherit size, rotation and fonts from the tree we're about to drop: copy them onto each page.
        for id in doc.get_pages().into_values() {
            let page = with_inherited_attributes(&doc, id).map_err(|_| format!("{name} has a damaged page."))?;
            doc.objects.insert(id, Object::Dictionary(page));
        }
        // Give this file's objects IDs that can't collide with the files before it.
        doc.renumber_objects_with(out.max_id + 1);
        out.max_id = doc.max_id;

        let pages: Vec<ObjectId> = doc.get_pages().into_values().collect();
        let Some(&first) = pages.first() else {
            return Err(format!("{name} has no pages."));
        };
        for (id, object) in doc.objects {
            // The file's own catalog and page tree are replaced by the merged ones.
            if !matches!(object.type_name(), Ok(b"Catalog" | b"Pages")) {
                out.objects.insert(id, object);
            }
        }
        for &id in &pages {
            out.get_dictionary_mut(id).map_err(|e| e.to_string())?.set("Parent", pages_id);
        }
        let title = name.strip_suffix(".pdf").or_else(|| name.strip_suffix(".PDF")).unwrap_or(name);
        bookmarks.push((title.to_string(), first));
        kids.extend(pages);
    }

    let count = kids.len() as i64;
    out.objects.insert(
        pages_id,
        dictionary! {
            "Type" => "Pages",
            "Kids" => kids.into_iter().map(Object::Reference).collect::<Vec<_>>(),
            "Count" => count,
        }
        .into(),
    );
    let catalog_id = out.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    out.trailer.set("Root", catalog_id);

    for (title, page) in bookmarks {
        out.add_bookmark(Bookmark::new(title, [0.0; 3], 0, page), None);
    }
    if let Some(outline) = out.build_outline() {
        out.catalog_mut().map_err(|e| e.to_string())?.set("Outlines", outline);
    }

    save(out) // pruning drops what only the old catalogs used (forms, name trees)
}

#[derive(Deserialize)]
pub struct InfoParams {
    /// Draw only this many pages from the start, e.g. 1 for just the first page. All of them by default.
    thumbs: Option<usize>,
}

/// POST /api/pdf/info?thumbs=1 — body is one PDF. Responds with each page's size in points, as shown (rotation applied),
/// and a small picture of each page drawn as a WebP `data:` URL, or `null` where one couldn't be drawn.
pub async fn info(Query(p): Query<InfoParams>, body: Bytes) -> Response {
    let job = move || {
        let pages = page_sizes(&body)?;
        let thumbs = thumbnails(body, pages.len(), p.thumbs.unwrap_or(usize::MAX));
        Ok((pages, thumbs))
    };
    match blocking(job).await {
        Ok((pages, thumbs)) => Json(json!({ "pages": pages, "thumbs": thumbs })).into_response(),
        Err(response) => response,
    }
}

/// Draws the first `draw` of the `count` pages on all cores, until they're done or the time budget runs out.
fn thumbnails(bytes: Bytes, count: usize, draw: usize) -> Vec<Option<String>> {
    let pages: Vec<usize> = (0..draw.min(count)).collect();
    each_page(&bytes, count, &pages, cores(), Some(THUMB_BUDGET), thumbnail)
}

pub(crate) fn cores() -> usize {
    std::thread::available_parallelism().map_or(4, |n| n.get())
}

/// Runs `draw` on `pages` (counted from 0) of a PDF with `count` pages, on up to `threads` threads.
/// With a `budget`, pages not started by then are skipped. A page that can't be drawn or trips up the renderer
/// comes back as `None`, and so do all of them if hayro can't read the file or counts its pages differently.
fn each_page<T: Send>(
    bytes: &Bytes,
    count: usize,
    pages: &[usize],
    threads: usize,
    budget: Option<Duration>,
    draw: impl for<'a> Fn(&'a Page<'a>, &RenderCache<'a>) -> Option<T> + Sync,
) -> Vec<Option<T>> {
    let data = Arc::new(bytes.clone());
    let start = Instant::now();
    let next = AtomicUsize::new(0);
    let mut out: Vec<Option<T>> = pages.iter().map(|_| None).collect();
    std::thread::scope(|s| {
        let workers: Vec<_> = (0..threads.min(pages.len()))
            .map(|_| {
                s.spawn(|| {
                    let mut drawn = Vec::new();
                    // Each thread parses its own copy: hayro's render cache isn't shared across threads.
                    let Ok(pdf) = Pdf::new(data.clone()) else { return drawn };
                    let all = pdf.pages();
                    if all.len() != count {
                        return drawn; // numbered differently from lopdf: nothing rather than the wrong pages
                    }
                    let cache = RenderCache::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        if i >= pages.len() || budget.is_some_and(|b| start.elapsed() > b) {
                            return drawn;
                        }
                        drawn.push((i, catch_unwind(AssertUnwindSafe(|| draw(&all[pages[i]], &cache))).ok().flatten()));
                    }
                })
            })
            .collect();
        for worker in workers {
            for (i, value) in worker.join().unwrap_or_default() {
                out[i] = value;
            }
        }
    });
    out
}

/// The page drawn on white at `scale` (1 = 72 DPI).
fn render<'a>(page: &'a Page<'a>, cache: &RenderCache<'a>, scale: f32) -> Option<RgbImage> {
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let settings = PixmapSettings { x_scale: scale, y_scale: scale, bg_color: WHITE };
    let pixmap = hayro::render(page, cache, &InterpreterSettings::default(), &RenderSettings::default(), &settings);
    // Drawn on white, so every pixel is opaque: keep just the colour.
    let rgb = pixmap.data_as_u8_slice().chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
    RgbImage::from_raw(pixmap.width() as u32, pixmap.height() as u32, rgb).filter(|img| img.width() > 0 && img.height() > 0)
}

fn thumbnail<'a>(page: &'a Page<'a>, cache: &RenderCache<'a>) -> Option<String> {
    let (w, h) = page.render_dimensions();
    let rgb = render(page, cache, (THUMB_BOX.0 / w).min(THUMB_BOX.1 / h))?;
    let webp = webp::Encoder::from_rgb(&rgb, rgb.width(), rgb.height()).encode(70.0);
    Some(format!("data:image/webp;base64,{}", STANDARD.encode(&*webp)))
}

/// Points to pixels at this DPI, scaled down if the page would be too big an image.
fn image_scale(w: f32, h: f32, dpi: f32) -> f32 {
    let s = dpi / 72.0;
    let fit = (16383.0 / w).min(16383.0 / h).min((MAX_PAGE_PIXELS / (w * h)).sqrt());
    s.min(fit)
}

fn default_image_format() -> img::Format {
    img::Format::Jpeg
}

#[derive(Deserialize)]
pub struct ImagesParams {
    /// Pages like `1-3,5`. All of them when left out.
    #[serde(default)]
    pages: String,
    #[serde(default = "default_image_format")]
    format: img::Format,
    #[serde(default = "default_dpi")]
    dpi: u32,
    /// 1–100, for JPEG and WebP.
    #[serde(default = "default_image_quality")]
    quality: u8,
    /// The PDF's name without `.pdf`, to name the images.
    #[serde(default = "default_name")]
    name: String,
}

fn default_dpi() -> u32 {
    150
}

fn default_image_quality() -> u8 {
    85
}

/// POST /api/pdf/images?pages=1-3&format=jpeg&dpi=150&quality=85&name=report — body is one PDF.
/// One page comes back as an image, several as a ZIP of images named `report-page-01.jpg` and so on.
pub async fn images_handler(Query(p): Query<ImagesParams>, body: Bytes) -> Response {
    match blocking(move || images(&body, &p)).await {
        Ok((content_type, bytes)) => ([(header::CONTENT_TYPE, content_type)], bytes).into_response(),
        Err(response) => response,
    }
}

pub(crate) fn images(bytes: &Bytes, p: &ImagesParams) -> Result<(&'static str, Vec<u8>), String> {
    let sizes = page_sizes(bytes)?;
    let count = sizes.len() as u32;
    let pages = if p.pages.trim().is_empty() { (1..=count).collect() } else { parse_pages(&p.pages, count)? };
    let dpi = p.dpi.clamp(36, 600) as f32;
    let pixels: f64 = pages.iter().map(|&n| {
        let [w, h] = sizes[n as usize - 1];
        let s = image_scale(w, h, dpi);
        (w * s) as f64 * (h * s) as f64
    }).sum();
    if pixels > MAX_DRAWN_PIXELS {
        return Err(format!("That's too much to draw at {dpi} DPI. Pick fewer pages or a lower resolution."));
    }

    let index: Vec<usize> = pages.iter().map(|&n| n as usize - 1).collect();
    // Each thread holds a page as RGBA and RGB (7 bytes a pixel) while drawing it: as many threads as fit in about 1 GB.
    // ponytail: fixed 1 GB per request; tie it to the box's RAM if several big jobs run at once.
    let biggest = index.iter().map(|&i| sizes[i]).map(|[w, h]| (w * h) as f64 * (image_scale(w, h, dpi) as f64).powi(2)).fold(1.0, f64::max);
    let threads = ((1e9 / (biggest * 7.0)) as usize).clamp(1, cores());
    let drawn = each_page(bytes, sizes.len(), &index, threads, None, |page, cache| {
        let (w, h) = page.render_dimensions();
        let rgb = render(page, cache, image_scale(w, h, dpi))?;
        match p.format {
            // ponytail: zlib's best level, many times faster than oxipng on full pages for files a little bigger.
            img::Format::Png => {
                let mut png = Vec::new();
                let encoder = PngEncoder::new_with_quality(&mut png, CompressionType::Best, PngFilter::Adaptive);
                rgb.write_with_encoder(encoder).ok().map(|_| png)
            }
            format => img::encode(&DynamicImage::ImageRgb8(rgb), format, p.quality).ok(),
        }
    });
    let mut files = pages.iter().zip(drawn).map(|(n, file)| file.map(|f| (n, f)).ok_or_else(|| format!("Page {n} couldn't be drawn.")));
    let kind = p.format.image_format();
    if pages.len() == 1 {
        return Ok((kind.to_mime_type(), files.next().expect("one page")?.1));
    }

    let name = p.name.replace(['/', '\\'], "_");
    let (ext, digits) = (kind.extensions_str()[0], count.to_string().len());
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for file in files {
        let (n, image) = file?;
        // Images are already compressed, so the ZIP just stores them.
        zip.start_file(format!("{name}-page-{n:0digits$}.{ext}"), SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).map_err(|e| e.to_string())?;
        zip.write_all(&image).map_err(|e| e.to_string())?;
    }
    Ok(("application/zip", zip.finish().map_err(|e| e.to_string())?.into_inner()))
}

fn page_sizes(bytes: &[u8]) -> Result<Vec<[f32; 2]>, String> {
    let doc = load("This file", bytes)?;
    let damaged = |_| "This file has a damaged page.".to_string();
    doc.get_pages()
        .into_values()
        .map(|id| {
            let page = with_inherited_attributes(&doc, id).map_err(damaged)?;
            let corners = doc.dereference(page.get(b"CropBox").map_err(damaged)?).map_err(damaged)?.1.as_array().map_err(damaged)?;
            let n: Vec<f32> = corners.iter().map(|c| doc.dereference(c).and_then(|(_, c)| c.as_float()).unwrap_or(0.0)).collect();
            let [x1, y1, x2, y2] = n[..] else { return Err("This file has a damaged page.".to_string()) };
            let (w, h) = ((x2 - x1).abs(), (y2 - y1).abs());
            let turned = page.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0).rem_euclid(180) == 90;
            Ok(if turned { [h, w] } else { [w, h] })
        })
        .collect()
}

#[derive(Deserialize)]
pub struct SplitParams {
    /// One output file per `;`-separated part, each a page list like `1-3,5` or `9-` (to the end).
    ranges: String,
    /// The original file name without `.pdf`, to name the files in a ZIP.
    #[serde(default = "default_name")]
    name: String,
}

fn default_name() -> String {
    "document".into()
}

/// POST /api/pdf/split?ranges=1-3;4-6&name=report — body is one PDF.
/// One part comes back as a PDF, several as a ZIP of PDFs. Pages keep their order in the document.
pub async fn split_handler(Query(p): Query<SplitParams>, body: Bytes) -> Response {
    match blocking(move || split(&body, &p.ranges, &p.name)).await {
        Ok((content_type, bytes)) => ([(header::CONTENT_TYPE, content_type)], bytes).into_response(),
        Err(response) => response,
    }
}

fn split(bytes: &[u8], ranges: &str, name: &str) -> Result<(&'static str, Vec<u8>), String> {
    let doc = load("This file", bytes)?;
    let count = doc.get_pages().len() as u32;
    let parts = ranges.split(';').filter(|r| !r.trim().is_empty()).map(|r| parse_pages(r, count)).collect::<Result<Vec<_>, _>>()?;
    match parts.len() {
        0 => return Err("Choose at least one page.".into()),
        1 => return Ok(("application/pdf", extract(&doc, &parts[0])?)),
        n if n > MAX_SPLIT_FILES => return Err(format!("That would make {n} files. The most is {MAX_SPLIT_FILES}.")),
        _ => {}
    }

    let name = name.replace(['/', '\\'], "_");
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    for pages in &parts {
        let label = if pages.len() == 1 { "page" } else { "pages" };
        // PDFs are already compressed, so the ZIP just stores them.
        zip.start_file(format!("{name}-{label}-{}.pdf", compact(pages)), SimpleFileOptions::default().compression_method(CompressionMethod::Stored)).map_err(|e| e.to_string())?;
        zip.write_all(&extract(&doc, pages)?).map_err(|e| e.to_string())?;
    }
    Ok(("application/zip", zip.finish().map_err(|e| e.to_string())?.into_inner()))
}

#[derive(Deserialize)]
pub struct OrganizeParams {
    /// The pages to keep, in their new order, each with an optional clockwise turn: `3,1:90,2:180`.
    order: String,
}

/// POST /api/pdf/organize?order=3,1:90,2 — body is one PDF. Responds with a PDF of just those pages, in that order, turned.
pub async fn organize_handler(Query(p): Query<OrganizeParams>, body: Bytes) -> Response {
    match blocking(move || organize(&body, &p.order)).await {
        Ok(pdf) => ([(header::CONTENT_TYPE, "application/pdf")], pdf).into_response(),
        Err(response) => response,
    }
}

fn organize(bytes: &[u8], order: &str) -> Result<Vec<u8>, String> {
    let mut doc = load("This file", bytes)?;
    let count = doc.get_pages().len() as u32;
    let mut plan: Vec<(u32, i64)> = Vec::new();
    for part in order.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let bad = || format!("\"{part}\" isn't a page. Use numbers like 3 or 3:90.");
        let (n, turn) = part.split_once(':').unwrap_or((part, "0"));
        let n: u32 = n.trim().parse().map_err(|_| bad())?;
        let turn: i64 = turn.trim().parse().map_err(|_| bad())?;
        if n == 0 || n > count {
            return Err(format!("There's no page {n}: this PDF has {count} {}.", if count == 1 { "page" } else { "pages" }));
        }
        if turn % 90 != 0 {
            return Err(format!("Page {n} can only turn in quarter turns: 90, 180 or 270."));
        }
        if plan.iter().any(|&(m, _)| m == n) {
            return Err(format!("Page {n} is listed twice."));
        }
        plan.push((n, turn));
    }
    if plan.is_empty() {
        return Err("Keep at least one page.".into());
    }

    let others: Vec<u32> = (1..=count).filter(|n| !plan.iter().any(|&(m, _)| m == *n)).collect();
    doc.delete_pages(&others);
    let ids = doc.get_pages(); // still keyed by number in the original order, now with gaps
    let damaged = |_| "This file has a damaged page.".to_string();
    let root = doc.catalog().and_then(|c| c.get(b"Pages")).and_then(Object::as_reference).map_err(damaged)?;
    let mut kids = Vec::new();
    for &(n, turn) in &plan {
        // The n-th of the kept pages, counting in document order.
        let kept = plan.iter().filter(|&&(m, _)| m < n).count();
        let id = *ids.values().nth(kept).ok_or("This file has a damaged page.")?;
        // Hang every page straight off the root, carrying what it inherited from the nodes in between.
        let mut page = with_inherited_attributes(&doc, id).map_err(damaged)?;
        let rotate = page.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0);
        page.set("Rotate", (rotate + turn).rem_euclid(360));
        page.set("Parent", root);
        doc.objects.insert(id, Object::Dictionary(page));
        kids.push(Object::Reference(id));
    }
    let tree = doc.get_dictionary_mut(root).map_err(damaged)?;
    tree.set("Count", kids.len() as i64);
    tree.set("Kids", kids);
    save(doc) // pruning drops the nodes in between, now unused
}

/// Page numbers from a list like `1-3, 5, 9-` (to the end), checked against the page count, sorted and without repeats.
pub(crate) fn parse_pages(spec: &str, count: u32) -> Result<Vec<u32>, String> {
    let mut pages = BTreeSet::new();
    for part in spec.split(',').map(str::trim).filter(|p| !p.is_empty()) {
        let bad = || format!("\"{part}\" isn't a page or range. Use numbers like 1-3, 5 or 9-.");
        let num = |s: &str| s.trim().parse::<u32>().map_err(|_| bad());
        let (from, to) = match part.split_once('-') {
            Some((a, b)) => (num(a)?, if b.trim().is_empty() { count } else { num(b)? }),
            None => (num(part)?, num(part)?),
        };
        let last = from.max(to);
        if from == 0 || last > count {
            let pages = if count == 1 { "page" } else { "pages" };
            return Err(format!("There's no page {}: this PDF has {count} {pages}.", if from == 0 { 0 } else { last }));
        }
        if from > to {
            return Err(format!("\"{part}\" runs backwards. Write it as {to}-{from}."));
        }
        pages.extend(from..=to);
    }
    if pages.is_empty() {
        return Err("Choose at least one page.".into());
    }
    Ok(pages.into_iter().collect())
}

/// `[1, 2, 3, 5]` → `1-3,5`
fn compact(pages: &[u32]) -> String {
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for &p in pages {
        match runs.last_mut() {
            Some((_, end)) if *end + 1 == p => *end = p,
            _ => runs.push((p, p)),
        }
    }
    runs.iter().map(|&(a, b)| if a == b { a.to_string() } else { format!("{a}-{b}") }).collect::<Vec<_>>().join(",")
}

/// A copy of the document with only these pages (sorted page numbers).
// ponytail: clones the whole document per output file; copy just the pages' objects if big splits get slow.
fn extract(doc: &Document, keep: &[u32]) -> Result<Vec<u8>, String> {
    let mut out = doc.clone();
    let others: Vec<u32> = out.get_pages().into_keys().filter(|n| keep.binary_search(n).is_err()).collect();
    out.delete_pages(&others);
    save(out)
}

/// The page dictionary with MediaBox, CropBox, Resources and Rotate resolved through its parents.
pub(crate) fn with_inherited_attributes(doc: &Document, page_id: ObjectId) -> lopdf::Result<Dictionary> {
    let mut page = doc.get_dictionary(page_id)?.clone();
    let letter = || Object::Array(vec![0.into(), 0.into(), 612.into(), 792.into()]);
    let media_box = inherited(doc, page_id, b"MediaBox")?.unwrap_or_else(letter);
    page.set("CropBox", inherited(doc, page_id, b"CropBox")?.unwrap_or_else(|| media_box.clone()));
    page.set("MediaBox", media_box);
    page.set("Resources", inherited(doc, page_id, b"Resources")?.unwrap_or_else(|| Dictionary::new().into()));
    page.set("Rotate", inherited(doc, page_id, b"Rotate")?.unwrap_or(Object::Integer(0)));
    Ok(page)
}

fn inherited(doc: &Document, page_id: ObjectId, key: &[u8]) -> lopdf::Result<Option<Object>> {
    let mut current = page_id;
    let mut seen = HashSet::new();
    while seen.insert(current) {
        let node = doc.get_dictionary(current)?;
        if let Ok(value) = node.get(key)
            && !matches!(doc.dereference(value), Ok((_, Object::Null)) | Err(_))
        {
            return Ok(Some(value.clone()));
        }
        match node.get(b"Parent").and_then(Object::as_reference) {
            Ok(parent) => current = parent,
            Err(_) => return Ok(None),
        }
    }
    Err(lopdf::Error::ReferenceCycle(current))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{Stream, content::{Content, Operation}};

    /// A PDF whose pages say "<label> page N", with size and font inherited from the page tree.
    fn sample(label: &str, pages: usize, width: i64) -> Bytes {
        let mut doc = Document::with_version("1.5");
        let pages_id = doc.new_object_id();
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let kids: Vec<Object> = (1..=pages)
            .map(|n| {
                let ops = vec![
                    Operation::new("BT", vec![]),
                    Operation::new("Tf", vec!["F1".into(), 24.into()]),
                    Operation::new("Td", vec![50.into(), 700.into()]),
                    Operation::new("Tj", vec![Object::string_literal(format!("{label} page {n}"))]),
                    Operation::new("ET", vec![]),
                ];
                let content = doc.add_object(Stream::new(dictionary! {}, Content { operations: ops }.encode().unwrap()));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => pages_id, "Contents" => content }).into()
            })
            .collect();
        doc.objects.insert(
            pages_id,
            dictionary! {
                "Type" => "Pages", "Kids" => kids, "Count" => pages as i64,
                "MediaBox" => vec![0.into(), 0.into(), width.into(), 792.into()],
                "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } },
            }
            .into(),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out.into()
    }

    #[test]
    fn merges_in_order_keeps_inherited_attributes_and_bookmarks_each_file() {
        let files = vec![
            ("intro.pdf".to_string(), sample("A", 2, 612)),
            ("appendix.pdf".to_string(), sample("B", 3, 842)),
            ("intro.pdf".to_string(), sample("A", 2, 612)), // same file twice must not collide
        ];
        let merged = Document::load_mem(&merge(&files).unwrap()).unwrap();
        let pages = merged.get_pages();
        assert_eq!(pages.len(), 7);

        let text: Vec<String> = (1..=7).map(|n| merged.extract_text(&[n]).unwrap().trim().to_string()).collect();
        assert_eq!(text, ["A page 1", "A page 2", "B page 1", "B page 2", "B page 3", "A page 1", "A page 2"]);

        // Page 3 came from the 842-wide file; its inherited MediaBox must have been copied onto it.
        let page3 = merged.get_dictionary(pages[&3]).unwrap();
        assert_eq!(page3.get(b"MediaBox").unwrap().as_array().unwrap()[2].as_i64().unwrap(), 842);

        let toc = merged.get_toc().unwrap();
        let titles: Vec<_> = toc.toc.iter().map(|t| (t.title.as_str(), t.page)).collect();
        assert_eq!(titles, [("intro", 1), ("appendix", 3), ("intro", 6)]);
    }

    #[test]
    fn splits_into_one_pdf_or_a_zip_and_reads_page_sizes() {
        let pdf = sample("A", 5, 842);
        assert_eq!(page_sizes(&pdf).unwrap(), vec![[842.0, 792.0]; 5]);

        let (kind, one) = split(&pdf, "4-, 2", "doc").unwrap();
        assert_eq!(kind, "application/pdf");
        let one = Document::load_mem(&one).unwrap();
        let text: Vec<String> = (1..=3).map(|n| one.extract_text(&[n]).unwrap().trim().to_string()).collect();
        assert_eq!(text, ["A page 2", "A page 4", "A page 5"]); // document order, not the order asked

        let (kind, zip) = split(&pdf, "1-2;3;4-5", "doc").unwrap();
        assert_eq!(kind, "application/zip");
        let mut zip = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        let names: Vec<_> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().to_string()).collect();
        assert_eq!(names, ["doc-pages-1-2.pdf", "doc-page-3.pdf", "doc-pages-4-5.pdf"]);

        assert_eq!(parse_pages("1-3, 3, 5", 5).unwrap(), [1, 2, 3, 5]);
        assert!(parse_pages("6", 5).unwrap_err().contains("no page 6"));
        assert!(parse_pages("4-2", 5).unwrap_err().contains("backwards"));
        assert!(parse_pages("two", 5).is_err());
        assert_eq!(compact(&[1, 2, 3, 5, 7, 8]), "1-3,5,7-8");
    }

    #[test]
    fn reorders_turns_and_drops_pages() {
        let pdf = sample("A", 4, 842);
        let out = Document::load_mem(&organize(&pdf, "3, 1:90, 4:-90").unwrap()).unwrap();
        let text: Vec<String> = (1..=3).map(|n| out.extract_text(&[n]).unwrap().trim().to_string()).collect();
        assert_eq!(text, ["A page 3", "A page 1", "A page 4"]);
        let mut saved = Vec::new();
        out.clone().save_to(&mut saved).unwrap();
        assert_eq!(page_sizes(&saved).unwrap(), [[842.0, 792.0], [792.0, 842.0], [792.0, 842.0]]);

        assert!(organize(&pdf, "2,2").unwrap_err().contains("twice"));
        assert!(organize(&pdf, "5").unwrap_err().contains("no page 5"));
        assert!(organize(&pdf, "1:45").unwrap_err().contains("quarter"));
        assert!(organize(&pdf, "").unwrap_err().contains("at least one"));
    }

    #[test]
    fn draws_a_picture_of_each_page() {
        let pdf = Bytes::from(sample("A", 3, 842));
        assert_eq!(thumbnails(pdf.clone(), 3, 1).len(), 1); // just the first page
        let thumbs = thumbnails(pdf.clone(), 3, usize::MAX);
        for thumb in &thumbs {
            let data = thumb.as_deref().unwrap().strip_prefix("data:image/webp;base64,").unwrap();
            let img = image::load_from_memory(&STANDARD.decode(data).unwrap()).unwrap().to_luma8();
            assert_eq!(img.dimensions(), (200, 188)); // 842 × 792 pt, fitted into the box
            assert!(img.pixels().any(|p| p.0[0] < 128), "the page's text is drawn");
        }
        // Drawn as images: one page alone, several in a ZIP with numbered names.
        let params = |pages: &str| ImagesParams { pages: pages.into(), format: img::Format::Png, dpi: 72, quality: 85, name: "doc".into() };
        let (kind, one) = images(&pdf, &params("2")).unwrap();
        assert_eq!(kind, "image/png");
        assert_eq!(image::load_from_memory(&one).unwrap().width(), 842); // 72 DPI: a pixel per point
        let (kind, zip) = images(&pdf, &params("")).unwrap();
        assert_eq!(kind, "application/zip");
        let mut zip = zip::ZipArchive::new(Cursor::new(zip)).unwrap();
        let names: Vec<_> = (0..zip.len()).map(|i| zip.by_index(i).unwrap().name().unwrap().to_string()).collect();
        assert_eq!(names, ["doc-page-1.png", "doc-page-2.png", "doc-page-3.png"]);
        assert!(images(&pdf, &ImagesParams { dpi: 600, ..params("1-3") }).is_ok());

        // Not a PDF hayro can read: no pictures, and no failure.
        assert_eq!(thumbnails(Bytes::from_static(b"not a pdf"), 2, 2), [None, None]);
    }

    #[test]
    fn rejects_garbage_with_the_file_name() {
        let files = vec![("good.pdf".to_string(), sample("A", 1, 612)), ("notes.txt".to_string(), Bytes::from_static(b"hello"))];
        assert!(merge(&files).unwrap_err().contains("notes.txt"));
    }
}
