//! CSV ↔ JSON ↔ Excel: a table read from any of them and written as any other.

use std::io::{Cursor, Read};

use axum::{
    body::Bytes,
    extract::Query,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use calamine::{Data, Reader, Sheets};
use serde::Deserialize;
use serde_json::{Map, Value, json};

use crate::{
    office,
    pdf::{blocking, error},
};

/// The largest file or pasted text the converter reads.
pub const MAX_BYTES: usize = 50 * 1024 * 1024;
/// Cells held at once. A 50 MB CSV has a few million; an Excel file can claim far more than its size suggests.
const MAX_CELLS: usize = 10_000_000;
/// Rows sent back to show the table, header included.
const PREVIEW_ROWS: usize = 201;
const OLD_EXCEL: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

#[derive(Deserialize)]
pub struct Options {
    /// preview, json, csv or xlsx.
    #[serde(default)]
    to: String,
    /// Which sheet of a workbook, from 0.
    #[serde(default)]
    sheet: usize,
    /// Whether the first row names the columns.
    #[serde(default = "yes")]
    header: bool,
    /// For CSV out: `,` (the default), `;`, `|` or a tab.
    delimiter: Option<char>,
}

fn yes() -> bool {
    true
}

/// A table as read: rows of cells (null, text, number or true/false), all the same length.
struct Table {
    kind: &'static str,
    sheets: Vec<String>,
    delimiter: Option<char>,
    rows: Vec<Vec<Value>>,
}

/// POST /api/table?to=preview|json|csv|xlsx&sheet=0&header=true&delimiter=, — body: CSV or TSV text (any common
/// separator, found by looking), JSON (a list of objects or of lists), or an .xlsx or .xls file.
/// `preview` gives `{kind, sheets, delimiter, columns, total_rows, rows}` with the first 200 rows after the header;
/// the others give the whole table as that file. CSV numbers and true/false become typed values in JSON and Excel.
pub async fn handler(Query(o): Query<Options>, body: Bytes) -> Response {
    if body.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Paste a table or open a file first.");
    }
    let made = blocking(move || {
        let table = read(&body, o.sheet)?;
        let out = match o.to.as_str() {
            "" | "preview" => ("application/json", serde_json::to_vec(&preview(&table)).map_err(|e| e.to_string())?),
            "json" => ("application/json", to_json(&table.rows, o.header)?),
            "csv" => ("text/csv; charset=utf-8", to_csv(&table.rows, o.delimiter.unwrap_or(','))?),
            "xlsx" => ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", to_xlsx(&table.rows, o.header)?),
            _ => return Err("Unknown format.".into()),
        };
        Ok(out)
    })
    .await;
    match made {
        Ok((mime, bytes)) => ([(header::CONTENT_TYPE, mime)], bytes).into_response(),
        Err(res) => res,
    }
}

fn preview(t: &Table) -> Value {
    json!({
        "kind": t.kind,
        "sheets": t.sheets,
        "delimiter": t.delimiter.map(String::from),
        "columns": t.rows.first().map_or(0, Vec::len),
        "total_rows": t.rows.len(),
        "rows": &t.rows[..t.rows.len().min(PREVIEW_ROWS)],
    })
}

// ---- Reading ----

fn read(bytes: &[u8], sheet: usize) -> Result<Table, String> {
    let mut table = if bytes.starts_with(b"PK\x03\x04") || bytes.starts_with(&OLD_EXCEL) {
        excel(bytes, sheet)?
    } else {
        let text = if let Some(utf16) = bytes.strip_prefix(&[0xFF, 0xFE]) {
            // Excel's "Unicode text" export.
            String::from_utf16_lossy(&utf16.chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).collect::<Vec<_>>())
        } else {
            match String::from_utf8(bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes).to_vec()) {
                Ok(text) => text,
                // Excel's plain "CSV" on Windows, where é is one byte. Anything with a zero byte isn't text at all.
                Err(_) if !bytes.contains(&0) => encoding_rs::WINDOWS_1252.decode_without_bom_handling(bytes).0.into_owned(),
                Err(_) => return Err("This isn't CSV, JSON or an Excel file.".into()),
            }
        };
        let trimmed = text.trim_start();
        if trimmed.starts_with('[') || trimmed.starts_with('{') { from_json(trimmed)? } else { from_csv(&text)? }
    };
    // Every row as long as the longest.
    let width = table.rows.iter().map(Vec::len).max().unwrap_or(0);
    for row in &mut table.rows {
        row.resize(width, Value::Null);
    }
    Ok(table)
}

fn too_big() -> String {
    format!("This table has more than {} million cells, too many to convert here.", MAX_CELLS / 1_000_000)
}

fn from_csv(text: &str) -> Result<Table, String> {
    let d = sniff(text);
    let mut reader = csv::ReaderBuilder::new().delimiter(d as u8).has_headers(false).flexible(true).from_reader(text.as_bytes());
    let (mut rows, mut cells) = (vec![], 0);
    for record in reader.records() {
        let record = record.map_err(|e| format!("This CSV couldn't be read: {e}"))?;
        cells += record.len();
        if cells > MAX_CELLS {
            return Err(too_big());
        }
        rows.push(record.iter().map(typed).collect());
    }
    Ok(Table { kind: if d == '\t' { "TSV" } else { "CSV" }, sheets: vec![], delimiter: Some(d), rows })
}

/// The separator the first lines use most steadily: comma, tab, semicolon (Excel in much of Europe) or pipe.
fn sniff(text: &str) -> char {
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).take(10).collect();
    // Comma last, so it wins ties.
    ['|', ';', '\t', ',']
        .into_iter()
        .max_by_key(|&d| {
            let counts: Vec<usize> = lines.iter().map(|l| l.matches(d).count()).collect();
            let first = counts.first().copied().unwrap_or(0);
            (first > 0, counts.iter().filter(|&&c| c == first).count(), first)
        })
        .unwrap_or(',')
}

/// A CSV field as a value: empty is null, true/false are booleans, plain numbers are numbers. Numbers with a leading
/// zero (007, phone numbers) or more than 15 digits (card numbers, which Excel would round) stay text.
fn typed(field: &str) -> Value {
    let t = field.trim();
    match t {
        "" => return Value::Null,
        "true" | "TRUE" | "True" => return Value::Bool(true),
        "false" | "FALSE" | "False" => return Value::Bool(false),
        _ => {}
    }
    let digits = t.strip_prefix('-').unwrap_or(t);
    let (int, frac) = digits.split_once('.').unwrap_or((digits, ""));
    let plain = !int.is_empty() && int.bytes().all(|b| b.is_ascii_digit()) && frac.bytes().all(|b| b.is_ascii_digit()) && (int == "0" || !int.starts_with('0')) && !(digits.contains('.') && frac.is_empty());
    // Kept digit for digit (serde_json's arbitrary_precision), so a price of 2.50 doesn't come out as 2.5.
    if plain && int.len() + frac.len() <= 15
        && let Ok(n) = t.parse::<serde_json::Number>()
    {
        return Value::Number(n);
    }
    Value::String(field.to_string())
}

fn from_json(text: &str) -> Result<Table, String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("This JSON has a mistake: {e}."))?;
    // A list, or the first list inside an object ({"data": [...]}), or the object as one row.
    let items = match v {
        Value::Array(a) => a,
        Value::Object(o) => match o.values().find_map(Value::as_array).cloned() {
            Some(a) => a,
            None => vec![Value::Object(o)],
        },
        other => vec![other],
    };
    let mut rows = Vec::with_capacity(items.len() + 1);
    if !items.is_empty() && items.iter().all(Value::is_object) {
        // Columns in the order they first appear.
        let mut columns: Vec<String> = vec![];
        let mut seen = std::collections::HashSet::new();
        for key in items.iter().flat_map(|i| i.as_object().into_iter().flat_map(Map::keys)) {
            if seen.insert(key.as_str()) {
                columns.push(key.clone());
            }
        }
        if columns.len().saturating_mul(items.len() + 1) > MAX_CELLS {
            return Err(too_big());
        }
        rows.push(columns.iter().map(|c| Value::String(c.clone())).collect());
        for item in &items {
            let o = item.as_object().expect("checked above");
            rows.push(columns.iter().map(|c| flat(o.get(c).cloned().unwrap_or(Value::Null))).collect());
        }
    } else {
        let mut cells = 0;
        for item in items {
            let row: Vec<Value> = match item {
                Value::Array(a) => a.into_iter().map(flat).collect(),
                other => vec![flat(other)],
            };
            cells += row.len();
            if cells > MAX_CELLS {
                return Err(too_big());
            }
            rows.push(row);
        }
    }
    Ok(Table { kind: "JSON", sheets: vec![], delimiter: None, rows })
}

/// Lists and objects inside a cell are kept as their JSON text.
fn flat(v: Value) -> Value {
    match v {
        Value::Array(_) | Value::Object(_) => Value::String(v.to_string()),
        other => other,
    }
}

fn excel(bytes: &[u8], sheet: usize) -> Result<Table, String> {
    const UNREADABLE: &str = "This isn't an Excel workbook (.xlsx or .xls), or it's damaged.";
    // The same guards as the document preview: an old .xls can claim billions of cells, and a few MB of .xlsx can
    // unpack to gigabytes.
    if bytes.starts_with(&OLD_EXCEL) {
        let mut cfb = cfb::CompoundFile::open(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
        let name = if cfb.exists("Workbook") { "Workbook" } else { "Book" };
        let mut stream = vec![];
        cfb.open_stream(name).and_then(|mut s| s.read_to_end(&mut stream)).map_err(|_| UNREADABLE)?;
        if office::xls_cells(&stream) > office::MAX_XLS_CELLS {
            return Err(too_big());
        }
    } else {
        let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
        let unpacked = (0..zip.len()).map(|i| zip.by_index_raw(i).map_or(u64::MAX, |f| f.size())).fold(0, u64::saturating_add);
        if u128::from(unpacked) > office::MAX_UNPACKED {
            return Err("This workbook unpacks to more than 256 MB, too big to convert here.".into());
        }
    }
    let mut book = calamine::open_workbook_auto_from_rs(Cursor::new(bytes)).map_err(|_| UNREADABLE)?;
    let sheets = book.sheet_names();
    let name = sheets.get(sheet).ok_or("That sheet isn't in this workbook.")?.clone();
    let mut cells: Vec<((u32, u32), Value)> = vec![];
    let mut add = |at: (u32, u32), v: Data| {
        let v = cell(v);
        if !v.is_null() {
            cells.push((at, v));
        }
        if cells.len() > MAX_CELLS { Err(too_big()) } else { Ok(()) }
    };
    let unreadable = |e: &dyn std::fmt::Display| format!("This sheet couldn't be read: {e}");
    match &mut book {
        Sheets::Xlsx(b) => {
            let mut r = b.worksheet_cells_reader(&name).map_err(|e| unreadable(&e))?;
            while let Some(c) = r.next_cell().map_err(|e| unreadable(&e))? {
                add(c.get_position(), c.get_value().clone().into())?;
            }
        }
        Sheets::Xlsb(b) => {
            let mut r = b.worksheet_cells_reader(&name).map_err(|e| unreadable(&e))?;
            while let Some(c) = r.next_cell().map_err(|e| unreadable(&e))? {
                add(c.get_position(), c.get_value().clone().into())?;
            }
        }
        Sheets::Xls(b) => {
            let range = b.worksheet_range(&name).map_err(|e| unreadable(&e))?;
            let (top, left) = range.start().unwrap_or((0, 0));
            for (r, c, v) in range.used_cells() {
                add((top + r as u32, left + c as u32), v.clone())?;
            }
        }
        _ => return Err("Save this workbook as .xlsx first.".into()),
    }
    // From the first filled cell to the last, gaps left empty.
    let (top, left) = cells.iter().fold((u32::MAX, u32::MAX), |(t, l), ((r, c), _)| (t.min(*r), l.min(*c)));
    let (bottom, right) = cells.iter().fold((0, 0), |(b, r), ((row, col), _)| (b.max(*row), r.max(*col)));
    let mut rows = vec![];
    if !cells.is_empty() {
        let (height, width) = ((bottom - top + 1) as usize, (right - left + 1) as usize);
        if height.saturating_mul(width) > MAX_CELLS {
            return Err(too_big());
        }
        rows = vec![vec![Value::Null; width]; height];
        for ((r, c), v) in cells {
            rows[(r - top) as usize][(c - left) as usize] = v;
        }
    }
    Ok(Table { kind: "Excel", sheets, delimiter: None, rows })
}

/// An Excel cell as a value: whole numbers without ".0", no floating-point noise, dates as Excel shows them.
fn cell(d: Data) -> Value {
    match d {
        Data::Empty => Value::Null,
        Data::Int(n) => n.into(),
        Data::Bool(b) => b.into(),
        Data::String(s) => s.into(),
        Data::Float(f) if f.fract() == 0.0 && f.abs() < 9e15 => (f as i64).into(),
        Data::Float(f) => office::show(Data::Float(f)).parse::<f64>().ok().and_then(serde_json::Number::from_f64).map_or(Value::Null, Value::Number),
        other => office::show(other).into(),
    }
}

// ---- Writing ----

/// A cell as CSV text.
fn text(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// Column names from the first row: blank ones become column_3, repeats get _2, _3…
fn names(first: &[Value]) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    for (i, v) in first.iter().enumerate() {
        let base = Some(text(v).trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| format!("column_{}", i + 1));
        let mut name = base.clone();
        let mut n = 2;
        while out.contains(&name) {
            name = format!("{base}_{n}");
            n += 1;
        }
        out.push(name);
    }
    out
}

/// With a header: a list of objects named by it. Without: a list of lists.
fn to_json(rows: &[Vec<Value>], header: bool) -> Result<Vec<u8>, String> {
    let out = match rows.split_first() {
        Some((first, rest)) if header => {
            let names = names(first);
            Value::Array(rest.iter().map(|r| Value::Object(names.iter().cloned().zip(r.iter().cloned()).collect())).collect())
        }
        _ => json!(rows),
    };
    serde_json::to_vec_pretty(&out).map_err(|e| e.to_string())
}

fn to_csv(rows: &[Vec<Value>], delimiter: char) -> Result<Vec<u8>, String> {
    if !matches!(delimiter, ',' | ';' | '|' | '\t') {
        return Err("Separate with a comma, semicolon, pipe or tab.".into());
    }
    let mut w = csv::WriterBuilder::new().delimiter(delimiter as u8).from_writer(vec![]);
    for row in rows {
        w.write_record(row.iter().map(text)).map_err(|e| e.to_string())?;
    }
    w.into_inner().map_err(|e| e.to_string())
}

fn to_xlsx(rows: &[Vec<Value>], header: bool) -> Result<Vec<u8>, String> {
    use rust_xlsxwriter::{Format, Workbook};
    if rows.len() > 1_048_576 || rows.first().is_some_and(|r| r.len() > 16_384) {
        return Err("Excel holds at most 1,048,576 rows and 16,384 columns.".into());
    }
    let mut book = Workbook::new();
    let sheet = book.add_worksheet();
    let bold = Format::new().set_bold();
    for (r, row) in rows.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            let (r, c) = (r as u32, c as u16);
            let written = match v {
                Value::Null => continue,
                _ if header && r == 0 => sheet.write_string_with_format(r, c, text(v), &bold),
                Value::Number(n) => sheet.write_number(r, c, n.as_f64().unwrap_or_default()),
                Value::Bool(b) => sheet.write_boolean(r, c, *b),
                // A cell holds 32,767 characters at most.
                Value::String(s) if s.chars().count() > 32_767 => sheet.write_string(r, c, s.chars().take(32_767).collect::<String>()),
                other => sheet.write_string(r, c, text(other)),
            };
            written.map_err(|e| e.to_string())?;
        }
    }
    if header && !rows.is_empty() {
        sheet.set_freeze_panes(1, 0).map_err(|e| e.to_string())?;
    }
    sheet.autofit();
    book.save_to_buffer().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_csv_of_any_separator_with_types() {
        let t = read("name;age;zip;member\nAnn;31;02134;true\nBo, Jr.;;10001;FALSE\n".as_bytes(), 0).unwrap();
        assert_eq!(t.delimiter, Some(';'));
        assert_eq!(t.rows[1], vec![json!("Ann"), json!(31), json!("02134"), json!(true)]);
        assert_eq!(t.rows[2], vec![json!("Bo, Jr."), Value::Null, json!(10001), json!(false)]);
        let t = read(b"a,b\n\"x, y\",2.50\n4111111111111111,-0.5\n", 0).unwrap();
        assert_eq!((&t.rows[1][0], text(&t.rows[1][1]).as_str()), (&json!("x, y"), "2.50"));
        assert_eq!(t.rows[2], vec![json!("4111111111111111"), json!(-0.5)]);
        assert_eq!(read(b"a\tb\n1\t2\n", 0).unwrap().kind, "TSV");
    }

    #[test]
    fn reads_json_lists_of_objects_and_of_lists() {
        let t = read(br#"{"data": [{"id": 1, "tags": ["a"]}, {"id": 2, "name": "Bo"}]}"#, 0).unwrap();
        assert_eq!(t.rows, vec![vec![json!("id"), json!("tags"), json!("name")], vec![json!(1), json!(r#"["a"]"#), Value::Null], vec![json!(2), Value::Null, json!("Bo")]]);
        let t = read(b"[[1, 2, 3], [4]]", 0).unwrap();
        assert_eq!(t.rows[1], vec![json!(4), Value::Null, Value::Null]);
        assert!(read(b"[1, 2", 0).err().unwrap().starts_with("This JSON has a mistake"));
    }

    #[test]
    fn writes_json_csv_and_excel_and_reads_excel_back() {
        let t = read(b"name,score,,score\nAnn,9.5,x,1\n", 0).unwrap();
        let json: Value = serde_json::from_slice(&to_json(&t.rows, true).unwrap()).unwrap();
        assert_eq!(json, json!([{ "name": "Ann", "score": 9.5, "column_3": "x", "score_2": 1 }]));
        assert_eq!(to_csv(&t.rows, ';').unwrap(), b"name;score;;score\nAnn;9.5;x;1\n");
        let xlsx = to_xlsx(&t.rows, true).unwrap();
        let back = read(&xlsx, 0).unwrap();
        assert_eq!((back.kind, back.sheets.as_slice()), ("Excel", &["Sheet1".to_string()][..]));
        assert_eq!(back.rows, t.rows);
        assert!(read(&xlsx, 3).is_err());
    }
}
