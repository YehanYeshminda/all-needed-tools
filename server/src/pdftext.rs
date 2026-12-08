//! Reading the text out of a PDF, page by page, in the order it's written.

use std::{
    panic::{AssertUnwindSafe, catch_unwind},
    sync::Arc,
};

use axum::{
    Json,
    body::Bytes,
    response::{IntoResponse, Response},
};
use hayro::{
    hayro_interpret::{
        BlendMode, ClipPath, Context, Device, DrawMode, DrawProps, Image, ImageDrawProps, InterpreterCache, InterpreterSettings, SoftMask, TransformExt,
        font::{Glyph, GlyphRun},
        hayro_cmap::BfString,
        interpret_page,
    },
    hayro_syntax::Pdf,
    kurbo::{BezPath, Point, Rect},
};
use serde_json::json;

use crate::pdf::{blocking, load};

/// POST /api/pdf/text — body is one PDF. Responds with `{pages: ["text of page 1", …]}`; a page with no text (a scan) is "".
pub async fn handler(body: Bytes) -> Response {
    match blocking(move || read(body)).await {
        Ok(pages) => Json(json!({ "pages": pages })).into_response(),
        Err(response) => response,
    }
}

fn read(bytes: Bytes) -> Result<Vec<String>, String> {
    let Ok(pdf) = Pdf::new(Arc::new(bytes.clone())) else {
        load("This file", &bytes)?; // says why: damaged, or locked with a password
        return Err("This file isn't a valid PDF or is damaged.".into());
    };
    let cache = InterpreterCache::new();
    Ok(pdf
        .pages()
        .iter()
        .map(|page| {
            // A page that trips up the reader reads as empty rather than failing the rest.
            catch_unwind(AssertUnwindSafe(|| {
                let (w, h) = page.render_dimensions();
                let mut context = Context::new(page.initial_transform(true).to_kurbo(), Rect::new(0.0, 0.0, w as f64, h as f64), &cache, page.xref(), InterpreterSettings::default());
                let mut text = Glyphs::default();
                interpret_page(page, &mut context, &mut text);
                lines(&text.0)
            }))
            .unwrap_or_default()
        })
        .collect())
}

/// A character as placed on the page: where its baseline starts and ends (y down), and the font size.
struct Placed {
    x: f64,
    y: f64,
    end: Point,
    size: f64,
    text: String,
}

/// Collects every character drawn, including invisible ones (the text layer of scanned pages that were run through OCR).
#[derive(Default)]
struct Glyphs(Vec<Placed>);

impl<'a> Device<'a> for Glyphs {
    fn draw_glyph_run(&mut self, run: &GlyphRun<'_, 'a>, props: DrawProps<'a>, _: &DrawMode) {
        for glyph in run.glyphs() {
            let Some(text) = glyph.as_unicode() else { continue };
            // Glyphs are drawn in thousandths of an em; this places one on the page (y down).
            let at = props.transform * glyph.transform();
            let origin = at * Point::ZERO;
            let advance = match &**glyph {
                Glyph::Outline(g) => g.advance_width(),
                Glyph::Type3(g) => g.advance_width(),
            };
            let end = at * Point::new(advance.unwrap_or(500.0) as f64, 0.0);
            let size = (at * Point::new(0.0, 1000.0) - origin).hypot();
            let text = match text {
                BfString::Char(c) => c.to_string(),
                BfString::String(s) => s,
            };
            self.0.push(Placed { x: origin.x, y: origin.y, end, size, text });
        }
    }
    fn draw_path(&mut self, _: &BezPath, _: DrawProps<'a>, _: &DrawMode) {}
    fn push_clip_path(&mut self, _: &ClipPath) {}
    fn push_transparency_group(&mut self, _: f32, _: Option<SoftMask<'a>>, _: BlendMode) {}
    fn draw_image(&mut self, _: Image<'a, '_>, _: ImageDrawProps<'a>) {}
    fn pop_clip(&mut self) {}
    fn pop_transparency_group(&mut self) {}
}

/// The characters as lines of text: a new line where the baseline moves, a space where there's a gap between words,
/// and an empty line where the gap between lines is more than a line's worth (a new paragraph). Measured along each
/// character's own baseline, so turned text (a diagonal watermark, a sideways heading) reads as lines too.
// ponytail: keeps the order the PDF draws in, which is reading order for most files; sort by position if columns come out mixed.
fn lines(chars: &[Placed]) -> String {
    let mut out = String::new();
    let mut last: Option<&Placed> = None;
    for c in chars {
        if let Some(p) = last {
            let size = p.size.max(c.size).max(1.0);
            let advance = (p.end.x - p.x).hypot(p.end.y - p.y);
            let (dx, dy) = if advance > 0.0 { ((p.end.x - p.x) / advance, (p.end.y - p.y) / advance) } else { (1.0, 0.0) };
            // Where this character starts from the last one's start: along its line, and below it.
            let (vx, vy) = (c.x - p.x, c.y - p.y);
            let (along, below) = (vx * dx + vy * dy, vy * dx - vx * dy);
            if below.abs() > size * 0.5 || along < -size {
                out.push('\n');
                if below > size * 1.9 {
                    out.push('\n');
                }
            } else if along - advance > size * 0.15 && !out.ends_with(' ') && !c.text.starts_with(' ') {
                out.push(' ');
            }
        }
        out.push_str(&c.text);
        last = Some(c);
    }
    out.lines().map(str::trim_end).collect::<Vec<_>>().join("\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(x: f64, y: f64, text: &str) -> Placed {
        Placed { x, y, end: Point::new(x + 6.0 * text.len() as f64, y), size: 12.0, text: text.into() }
    }

    #[test]
    fn puts_spaces_lines_and_paragraphs_where_the_page_has_them() {
        let page = [at(10.0, 100.0, "Hello"), at(46.0, 100.0, "world"), at(10.0, 114.0, "again"), at(10.0, 160.0, "Next")];
        assert_eq!(lines(&page), "Hello world\nagain\n\nNext");
        // Letters drawn one by one, side by side, stay one word.
        let word = [at(10.0, 100.0, "a"), at(16.0, 100.0, "b"), at(22.0, 100.0, "c")];
        assert_eq!(lines(&word), "abc");
        // Climbing at 45°, as a diagonal watermark does (y is down).
        let diagonal: Vec<Placed> = (0..3).map(|i| Placed { x: 10.0 + 8.0 * i as f64, y: 100.0 - 8.0 * i as f64, end: Point::new(18.0 + 8.0 * i as f64, 92.0 - 8.0 * i as f64), size: 12.0, text: "ABC"[i..=i].into() }).collect();
        assert_eq!(lines(&diagonal), "ABC");
    }
}
