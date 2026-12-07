//! A look inside Word documents and spreadsheets, as plain data the page draws itself (so nothing in the file runs).

use std::{
    collections::HashMap,
    io::{Cursor, Read, Seek},
};

use axum::{Json, body::Bytes, http::StatusCode};
use base64::{Engine, engine::general_purpose::STANDARD};
use calamine::{DataRef, Reader, Sheets};
use roxmltree::{Document, Node, ParsingOptions};
use serde::Serialize;
use serde_json::{Value, json};
use zip::ZipArchive;

const W: &str = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
/// Unpacked, a file may be this big at most: a few MB that unpack to gigabytes are refused before they're read.
const MAX_UNPACKED: u128 = 256 << 20;
/// Paragraphs and tables shown, and the pictures' total size.
const MAX_BLOCKS: usize = 5000;
const MAX_PICTURES: usize = 20 << 20;
/// Of each sheet, this many rows and columns from the first used cell, and this many sheets.
const MAX_ROWS: u32 = 500;
const MAX_COLS: u32 = 50;
const MAX_SHEETS: usize = 20;

/// POST /api/document/preview — body is a .docx, .xlsx or .xlsb file.
/// `{kind: "document", blocks, truncated}` or `{kind: "spreadsheet", sheets: [{name, first_row, first_col, rows, more_rows, more_cols}], more_sheets}`.
pub async fn preview(body: Bytes) -> (StatusCode, Json<Value>) {
    match tokio::task::spawn_blocking(move || read(&body)).await {
        Ok(Ok(v)) => (StatusCode::OK, Json(v)),
        Ok(Err(msg)) => (StatusCode::UNPROCESSABLE_ENTITY, Json(json!({ "error": msg }))),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "This file couldn't be read." }))),
    }
}

fn read(bytes: &[u8]) -> Result<Value, String> {
    const UNSUPPORTED: &str = "Previews work for Word documents (.docx) and Excel spreadsheets (.xlsx, .xlsb).";
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| UNSUPPORTED)?;
    // Entries read from the archive stop at their declared size, so the declared sizes bound what unpacking costs.
    let unpacked = (0..zip.len()).map(|i| zip.by_index_raw(i).map_or(u64::MAX, |f| f.size())).fold(0, u64::saturating_add);
    if u128::from(unpacked) > MAX_UNPACKED {
        return Err("This file unpacks to more than 256 MB, too big to preview.".into());
    }
    if zip.index_for_name("word/document.xml").is_some() {
        return word(&mut zip);
    }
    match calamine::open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|_| UNSUPPORTED)? {
        // ponytail: .xls and .ods only open as whole sheets, which a tiny file can make gigabytes big; add them with a size check.
        Sheets::Xlsx(mut book) => Ok(sheets(book.sheet_names(), |name, add| {
            let mut cells = book.worksheet_cells_reader(name).map_err(|e| e.to_string())?;
            while let Some(cell) = cells.next_cell().map_err(|e| e.to_string())? {
                if !add(cell.get_position(), show(cell.get_value())) {
                    break;
                }
            }
            Ok(())
        })),
        Sheets::Xlsb(mut book) => Ok(sheets(book.sheet_names(), |name, add| {
            let mut cells = book.worksheet_cells_reader(name).map_err(|e| e.to_string())?;
            while let Some(cell) = cells.next_cell().map_err(|e| e.to_string())? {
                if !add(cell.get_position(), show(cell.get_value())) {
                    break;
                }
            }
            Ok(())
        })),
        _ => Err(UNSUPPORTED.into()),
    }
}

// ---- Spreadsheets ----

#[derive(Serialize, Debug)]
struct Sheet {
    name: String,
    /// Where the rows start, counted from 0 (row 1, column A).
    first_row: u32,
    first_col: u32,
    rows: Vec<Vec<String>>,
    more_rows: bool,
    more_cols: bool,
}

/// Each sheet's first rows and columns. `cells(name, add)` feeds a sheet's cells in row order to `add`, which says when it has enough.
fn sheets(names: Vec<String>, mut cells: impl FnMut(&str, &mut dyn FnMut((u32, u32), String) -> bool) -> Result<(), String>) -> Value {
    let mut out = vec![];
    for name in names.iter().take(MAX_SHEETS) {
        let mut found: Vec<((u32, u32), String)> = vec![];
        let (mut more_rows, mut more_cols) = (false, false);
        let read = cells(name, &mut |(row, col), text| {
            let first = found.first().map_or(row, |((r, _), _)| *r);
            if row >= first + MAX_ROWS {
                more_rows = true;
                return false;
            }
            if col >= MAX_COLS {
                more_cols = true;
            } else if !text.is_empty() {
                found.push(((row, col), text));
            }
            true
        });
        if read.is_err() {
            continue; // a chart sheet, say
        }
        let first_row = found.first().map_or(0, |((r, _), _)| *r);
        let first_col = found.iter().map(|((_, c), _)| *c).min().unwrap_or(0);
        let last_row = found.iter().map(|((r, _), _)| *r).max().unwrap_or(0);
        let last_col = found.iter().map(|((_, c), _)| *c).max().unwrap_or(0);
        let mut rows = if found.is_empty() { vec![] } else { vec![vec![String::new(); (last_col - first_col + 1) as usize]; (last_row - first_row + 1) as usize] };
        for ((r, c), text) in found {
            rows[(r - first_row) as usize][(c - first_col) as usize] = text;
        }
        out.push(Sheet { name: name.clone(), first_row, first_col, rows, more_rows, more_cols });
    }
    json!({ "kind": "spreadsheet", "sheets": out, "more_sheets": names.len() > MAX_SHEETS })
}

/// A cell as Excel would show it, near enough: dates as dates, no floating-point noise.
fn show(value: &DataRef) -> String {
    match value {
        DataRef::Empty => String::new(),
        DataRef::Bool(b) => (if *b { "TRUE" } else { "FALSE" }).into(),
        DataRef::Float(f) => {
            let s = format!("{f:.10}");
            s.trim_end_matches('0').trim_end_matches('.').to_string()
        }
        DataRef::DateTime(d) if d.is_duration() => d.as_duration().map_or_else(|| d.to_string(), |t| format!("{}:{:02}:{:02}", t.num_hours(), t.num_minutes() % 60, t.num_seconds() % 60)),
        DataRef::DateTime(d) => d.as_datetime().map_or_else(|| d.to_string(), |t| t.format(if t.format("%T").to_string() == "00:00:00" { "%Y-%m-%d" } else { "%Y-%m-%d %H:%M" }).to_string()),
        other => calamine::Data::from(other.clone()).to_string(),
    }
}

// ---- Word documents ----

/// A run of text with its look, or a picture.
#[derive(Serialize, Debug, PartialEq)]
#[serde(untagged)]
enum Inline {
    Text {
        text: String,
        #[serde(skip_serializing_if = "no")]
        b: bool,
        #[serde(skip_serializing_if = "no")]
        i: bool,
        #[serde(skip_serializing_if = "no")]
        u: bool,
        #[serde(skip_serializing_if = "no")]
        s: bool,
    },
    Picture {
        picture: String,
    },
}

fn no(b: &bool) -> bool {
    !b
}

#[derive(Serialize, Debug)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Block {
    /// A paragraph; `heading` 0 is a title, 1–6 headings. `marker` is a list item's bullet or number, `level` how deep it is.
    P {
        #[serde(skip_serializing_if = "Option::is_none")]
        heading: Option<u8>,
        #[serde(skip_serializing_if = "Option::is_none")]
        marker: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        level: Option<u8>,
        #[serde(skip_serializing_if = "Option::is_none")]
        align: Option<&'static str>,
        inlines: Vec<Inline>,
    },
    Table {
        rows: Vec<Vec<Cell>>,
    },
}

#[derive(Serialize, Debug)]
struct Cell {
    #[serde(skip_serializing_if = "Option::is_none")]
    span: Option<u32>,
    blocks: Vec<Block>,
}

/// How a list level is numbered: its format ("decimal", "bullet"…), text like "%1.", and first number.
struct Level {
    format: String,
    text: String,
    start: u32,
}

/// What the document's other parts say: style names, list formats, where pictures are, and list counters so far.
struct Word<'z, R> {
    zip: &'z mut ZipArchive<R>,
    links: HashMap<String, String>,
    styles: HashMap<String, (String, Option<(String, u8)>)>,
    lists: HashMap<String, Vec<Level>>,
    counters: HashMap<String, [u32; 9]>,
    picture_bytes: usize,
    blocks: usize,
}

fn word<R: Read + Seek>(zip: &mut ZipArchive<R>) -> Result<Value, String> {
    let main = text_of(zip, "word/document.xml").ok_or("This Word document couldn't be read.")?;
    let doc = parse(&main).ok_or("This Word document couldn't be read.")?;
    let links = text_of(zip, "word/_rels/document.xml.rels").map(|xml| relationships(&xml)).unwrap_or_default();
    let styles = text_of(zip, "word/styles.xml").map(|xml| styles(&xml)).unwrap_or_default();
    let lists = text_of(zip, "word/numbering.xml").map(|xml| numbering(&xml)).unwrap_or_default();
    let mut ctx = Word { zip, links, styles, lists, counters: HashMap::new(), picture_bytes: 0, blocks: 0 };
    let body = doc.root_element().children().find(|n| is(*n, "body")).ok_or("This Word document has no body.")?;
    let blocks = ctx.blocks(body);
    Ok(json!({ "kind": "document", "blocks": blocks, "truncated": ctx.blocks > MAX_BLOCKS }))
}

impl<R: Read + Seek> Word<'_, R> {
    fn blocks(&mut self, parent: Node) -> Vec<Block> {
        let mut out = vec![];
        for n in parent.children().filter(Node::is_element) {
            if self.blocks > MAX_BLOCKS {
                break;
            }
            match n.tag_name().name() {
                "p" if is(n, "p") => {
                    self.blocks += 1;
                    out.push(self.paragraph(n));
                }
                "tbl" if is(n, "tbl") => {
                    self.blocks += 1;
                    let rows = n.children().filter(|r| is(*r, "tr")).map(|r| r.children().filter(|c| is(*c, "tc")).map(|c| self.cell(c)).collect()).collect();
                    out.push(Block::Table { rows });
                }
                // Content controls and custom XML wrap ordinary paragraphs.
                "sdt" | "sdtContent" | "customXml" => out.extend(self.blocks(n)),
                _ => {}
            }
        }
        out
    }

    fn cell(&mut self, c: Node) -> Cell {
        let span = child(c, "tcPr").and_then(|p| child(p, "gridSpan")).and_then(val).and_then(|v| v.parse().ok()).filter(|n| *n > 1);
        Cell { span, blocks: self.blocks(c) }
    }

    fn paragraph(&mut self, p: Node) -> Block {
        let props = child(p, "pPr");
        let style = props.and_then(|pp| child(pp, "pStyle")).and_then(val).and_then(|id| self.styles.get(id));
        let name = style.map(|(name, _)| name.as_str()).unwrap_or("");
        let heading = match name {
            "title" => Some(0),
            _ => name.strip_prefix("heading ").and_then(|n| n.parse::<u8>().ok()).filter(|n| (1..=9).contains(n)).map(|n| n.min(6)),
        };
        // A list item says which list and level itself, or gets them from its style ("List Bullet").
        let own = props.and_then(|pp| child(pp, "numPr")).map(|np| (child(np, "numId").and_then(val).unwrap_or("0").to_string(), child(np, "ilvl").and_then(val).and_then(|v| v.parse().ok()).unwrap_or(0)));
        let list = own.or_else(|| style.and_then(|(_, list)| list.clone())).filter(|(id, _)| id != "0");
        let marker = list.as_ref().map(|(id, level)| self.marker(id, *level));
        let align = props.and_then(|pp| child(pp, "jc")).and_then(val).and_then(|v| match v {
            "center" => Some("center"),
            "right" | "end" => Some("right"),
            "both" | "distribute" => Some("justify"),
            _ => None,
        });
        let mut inlines = vec![];
        self.inlines(p, &mut inlines);
        Block::P { heading, level: list.as_ref().map(|(_, l)| *l).filter(|l| *l > 0), marker, align, inlines }
    }

    /// A list item's bullet, or its number in the list so far ("3.", "b)", "2.1.").
    fn marker(&mut self, id: &str, level: u8) -> String {
        let level = level.min(8) as usize;
        let Some(levels) = self.lists.get(id) else { return "•".into() };
        let counts = self.counters.entry(id.to_string()).or_insert([0; 9]);
        let start = |l: usize| levels.get(l).map_or(1, |lv| lv.start);
        counts[level] = if counts[level] == 0 { start(level) } else { counts[level] + 1 };
        counts[level + 1..].fill(0);
        let Some(this) = levels.get(level) else { return "•".into() };
        if this.format == "bullet" || this.format == "none" {
            return ["•", "◦", "▪"][level % 3].into();
        }
        let mut text = this.text.clone();
        for l in (0..=level).rev() {
            let format = levels.get(l).map_or("decimal", |lv| lv.format.as_str());
            text = text.replace(&format!("%{}", l + 1), &number(counts[l].max(start(l)), format));
        }
        if text.is_empty() { format!("{}.", counts[level]) } else { text }
    }

    fn inlines(&mut self, parent: Node, out: &mut Vec<Inline>) {
        for n in parent.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "r" => self.run(n, out),
                // Links, tracked insertions and fields hold ordinary runs; deleted text stays out.
                "hyperlink" | "ins" | "smartTag" | "sdt" | "sdtContent" | "fldSimple" | "customXml" | "moveTo" => self.inlines(n, out),
                _ => {}
            }
        }
    }

    fn run(&mut self, r: Node, out: &mut Vec<Inline>) {
        let props = child(r, "rPr");
        let on = |name| props.and_then(|p| child(p, name)).is_some_and(|t| !matches!(val(t), Some("0" | "false" | "none")));
        let (b, i, u, s) = (on("b"), on("i"), on("u"), on("strike") || on("dstrike"));
        let mut text = String::new();
        for n in r.children().filter(Node::is_element) {
            match n.tag_name().name() {
                "t" => text.push_str(n.text().unwrap_or("")),
                "tab" => text.push('\t'),
                "br" | "cr" => text.push('\n'),
                "noBreakHyphen" => text.push('-'),
                "drawing" | "pict" | "AlternateContent" | "object" => {
                    if let Some(picture) = self.picture(n) {
                        push_text(out, std::mem::take(&mut text), (b, i, u, s));
                        out.push(Inline::Picture { picture });
                    }
                }
                _ => {}
            }
        }
        push_text(out, text, (b, i, u, s));
    }

    /// The picture a drawing shows, as a data URL, if it's a kind browsers show (not EMF or WMF).
    fn picture(&mut self, drawing: Node) -> Option<String> {
        let id = drawing.descendants().find_map(|n| match n.tag_name().name() {
            "blip" => n.attribute((R, "embed")),
            "imagedata" => n.attribute((R, "id")),
            _ => None,
        })?;
        let target = self.links.get(id)?;
        let path = target.strip_prefix('/').map_or_else(|| format!("word/{target}"), str::to_string);
        let mime = match path.rsplit('.').next()?.to_ascii_lowercase().as_str() {
            "png" => "image/png",
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            "webp" => "image/webp",
            _ => return None,
        };
        let bytes = bytes_of(self.zip, &path, MAX_PICTURES.saturating_sub(self.picture_bytes))?;
        self.picture_bytes += bytes.len();
        Some(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
    }
}

/// Adds text to the paragraph, joined to the run before when it looks the same.
fn push_text(out: &mut Vec<Inline>, text: String, (b, i, u, s): (bool, bool, bool, bool)) {
    if text.is_empty() {
        return;
    }
    if let Some(Inline::Text { text: last, b: lb, i: li, u: lu, s: ls }) = out.last_mut()
        && (*lb, *li, *lu, *ls) == (b, i, u, s)
    {
        last.push_str(&text);
        return;
    }
    out.push(Inline::Text { text, b, i, u, s });
}

/// 3 as "3", "c", "C", "iii" or "III".
fn number(n: u32, format: &str) -> String {
    let letters = |n: u32| char::from(b'a' + ((n.max(1) - 1) % 26) as u8).to_string().repeat(((n.max(1) - 1) / 26 + 1) as usize);
    let roman = |mut n: u32| {
        let mut s = String::new();
        for (v, r) in [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")] {
            while n >= v {
                s.push_str(r);
                n -= v;
            }
        }
        s
    };
    match format {
        "lowerLetter" => letters(n),
        "upperLetter" => letters(n).to_uppercase(),
        "lowerRoman" => roman(n),
        "upperRoman" => roman(n).to_uppercase(),
        "decimalZero" => format!("{n:02}"),
        _ => n.to_string(),
    }
}

/// Relationship ids to where they point, for pictures.
fn relationships(xml: &str) -> HashMap<String, String> {
    let Some(doc) = parse(xml) else { return HashMap::new() };
    doc.root_element()
        .children()
        .filter(|n| n.tag_name().name() == "Relationship" && n.attribute("TargetMode") != Some("External"))
        .filter_map(|n| Some((n.attribute("Id")?.to_string(), n.attribute("Target")?.to_string())))
        .collect()
}

/// Paragraph style ids to their names in lower case ("heading 1"), and the list a style makes its paragraphs part of.
fn styles(xml: &str) -> HashMap<String, (String, Option<(String, u8)>)> {
    let Some(doc) = parse(xml) else { return HashMap::new() };
    doc.root_element()
        .children()
        .filter(|n| is(*n, "style"))
        .filter_map(|s| {
            let id = s.attribute((W, "styleId"))?.to_string();
            let name = child(s, "name").and_then(val).unwrap_or("").to_lowercase();
            let list = child(s, "pPr").and_then(|p| child(p, "numPr")).and_then(|np| Some((child(np, "numId").and_then(val)?.to_string(), child(np, "ilvl").and_then(val).and_then(|v| v.parse().ok()).unwrap_or(0))));
            Some((id, (name, list)))
        })
        .collect()
}

/// List ids to how each of their levels is numbered.
fn numbering(xml: &str) -> HashMap<String, Vec<Level>> {
    let Some(doc) = parse(xml) else { return HashMap::new() };
    let root = doc.root_element();
    let abstracts: HashMap<&str, Node> = root.children().filter(|n| is(*n, "abstractNum")).filter_map(|n| Some((n.attribute((W, "abstractNumId"))?, n))).collect();
    root.children()
        .filter(|n| is(*n, "num"))
        .filter_map(|num| {
            let abs = abstracts.get(child(num, "abstractNumId").and_then(val)?)?;
            let levels = abs
                .children()
                .filter(|n| is(*n, "lvl"))
                .map(|lvl| Level {
                    format: child(lvl, "numFmt").and_then(val).unwrap_or("decimal").to_string(),
                    text: child(lvl, "lvlText").and_then(val).unwrap_or("").to_string(),
                    start: child(lvl, "start").and_then(val).and_then(|v| v.parse().ok()).unwrap_or(1),
                })
                .collect();
            Some((num.attribute((W, "numId"))?.to_string(), levels))
        })
        .collect()
}

fn parse(xml: &str) -> Option<Document<'_>> {
    Document::parse_with_options(xml, ParsingOptions { allow_dtd: false, nodes_limit: 4_000_000, ..Default::default() }).ok()
}

fn is(n: Node, name: &str) -> bool {
    n.is_element() && n.tag_name().name() == name && n.tag_name().namespace() == Some(W)
}

fn child<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    n.children().find(|c| is(*c, name))
}

fn val<'a>(n: Node<'a, '_>) -> Option<&'a str> {
    n.attribute((W, "val"))
}

fn text_of<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str) -> Option<String> {
    String::from_utf8(bytes_of(zip, name, MAX_UNPACKED as usize)?).ok()
}

/// An entry's bytes, if it's there and no bigger than `max`.
fn bytes_of<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str, max: usize) -> Option<Vec<u8>> {
    let mut out = vec![];
    zip.by_name(name).ok()?.take(max as u64 + 1).read_to_end(&mut out).ok()?;
    (out.len() <= max).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::{ZipWriter, write::SimpleFileOptions};

    fn zipped(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
        for (name, bytes) in files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    const NS: &str = r#"xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main""#;

    #[test]
    fn reads_a_word_document() {
        let document = format!(
            r#"<w:document {NS}><w:body>
            <w:p><w:pPr><w:pStyle w:val="T"/><w:jc w:val="center"/></w:pPr><w:r><w:t>Report</w:t></w:r></w:p>
            <w:p><w:r><w:t xml:space="preserve">Plain </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>bold</w:t></w:r><w:r><w:rPr><w:b w:val="0"/></w:rPr><w:t> not</w:t></w:r><w:del><w:r><w:delText>gone</w:delText></w:r></w:del></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>first</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>inner</w:t></w:r></w:p>
            <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>second</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr><w:p><w:r><w:t>wide</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
            <w:p><w:r><w:drawing><a:blip r:embed="rId9"/></w:drawing></w:r></w:p>
            </w:body></w:document>"#
        );
        let styles = format!(r#"<w:styles {NS}><w:style w:styleId="T"><w:name w:val="Title"/></w:style></w:styles>"#);
        let numbering = format!(
            r#"<w:numbering {NS}><w:abstractNum w:abstractNumId="5"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="5"/></w:num></w:numbering>"#
        );
        let rels = r#"<Relationships><Relationship Id="rId9" Target="media/dot.png"/></Relationships>"#;
        let png = b"\x89PNG\r\n\x1a\n";
        let file = zipped(&[("word/document.xml", document.as_bytes()), ("word/styles.xml", styles.as_bytes()), ("word/numbering.xml", numbering.as_bytes()), ("word/_rels/document.xml.rels", rels.as_bytes()), ("word/media/dot.png", png)]);

        let v = read(&file).unwrap();
        assert_eq!(v["kind"], "document");
        let b = &v["blocks"];
        assert_eq!((b[0]["heading"].as_u64(), b[0]["align"].as_str()), (Some(0), Some("center")));
        assert_eq!(b[1]["inlines"], json!([{ "text": "Plain " }, { "text": "bold", "b": true }, { "text": " not" }]));
        let markers: Vec<_> = (2..5).map(|i| b[i]["marker"].as_str().unwrap()).collect();
        assert_eq!(markers, ["1.", "1.a)", "2."]);
        assert_eq!(b[3]["level"], 1);
        assert_eq!(b[5]["rows"][0][0]["span"], 2);
        assert_eq!(b[6]["inlines"][0]["picture"], format!("data:image/png;base64,{}", STANDARD.encode(png)));
    }

    #[test]
    fn reads_the_first_rows_of_each_sheet() {
        let names = vec!["Sales".to_string(), "Empty".to_string()];
        let v = sheets(names, |name, add| {
            if name == "Sales" {
                for (pos, text) in [((2, 1), "Name"), ((2, 2), "Total"), ((3, 1), "Ada"), ((3, 2), "12.5"), ((3, 60), "far right"), ((600, 1), "far down")] {
                    if !add(pos, text.into()) {
                        break;
                    }
                }
            }
            Ok(())
        });
        let sales = &v["sheets"][0];
        assert_eq!((sales["first_row"].as_u64(), sales["first_col"].as_u64()), (Some(2), Some(1)));
        assert_eq!(sales["rows"], json!([["Name", "Total"], ["Ada", "12.5"]]));
        assert_eq!((sales["more_rows"].as_bool(), sales["more_cols"].as_bool()), (Some(true), Some(true)));
        assert_eq!(v["sheets"][1]["rows"], json!([]));

        assert_eq!(show(&DataRef::Float(0.1 + 0.2)), "0.3");
        assert_eq!(show(&DataRef::Float(3.0)), "3");
        assert!(read(b"not a zip").unwrap_err().contains(".docx"));
    }
}
