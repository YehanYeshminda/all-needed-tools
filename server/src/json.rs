use axum::{Json, extract::Query, http::StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Serializer, Value, json, ser::PrettyFormatter};

#[derive(Deserialize)]
pub struct FormatParams {
    /// Spaces per level; 0 = minify. Defaults to 2.
    indent: Option<u8>,
}

/// POST /api/json/format?indent=2 — body is the raw JSON text.
pub async fn handler(
    Query(p): Query<FormatParams>,
    body: String,
) -> Result<String, (StatusCode, Json<Value>)> {
    format_json(&body, p.indent.unwrap_or(2).min(8) as usize).map_err(|e| parse_error(&e, &body))
}

/// The reply to JSON that doesn't parse: `{error, line, column}`. serde_json counts columns in bytes; people and editors
/// count characters, so "Zoë" would put it one too far.
pub fn parse_error(e: &serde_json::Error, text: &str) -> (StatusCode, Json<Value>) {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut row = e.line().max(1);
    let line = text.split('\n').nth(row - 1).unwrap_or("").as_bytes();
    let mut column = String::from_utf8_lossy(&line[..e.column().min(line.len())]).chars().count();
    // A cut-off true, false or null ("tru,") is only noticed one past it: point at the word, not at what follows.
    if e.to_string().starts_with("expected ident") {
        column = column.saturating_sub(1);
        if column == 0 && row > 1 {
            // A line break follows the word: it's the last thing on the line before.
            row -= 1;
            column = text.split('\n').nth(row - 1).unwrap_or("").trim_end().chars().count();
        }
    }
    let error = e.to_string().replace(&format!(" at line {} column {}", e.line(), e.column()), &format!(" at line {row} column {column}")).replace("expected ident", "expected true, false or null");
    (StatusCode::BAD_REQUEST, Json(json!({ "error": error, "line": row, "column": column })))
}

/// Key order and number precision are kept exactly as written
/// (serde_json `preserve_order` + `arbitrary_precision` features).
fn format_json(input: &str, indent: usize) -> Result<String, serde_json::Error> {
    // Files saved by Windows Notepad start with a byte-order mark, which JSON doesn't allow.
    let value: Value = serde_json::from_str(input.strip_prefix('\u{feff}').unwrap_or(input))?;
    if indent == 0 {
        return serde_json::to_string(&value);
    }
    let pad = vec![b' '; indent];
    let mut out = Vec::new();
    value.serialize(&mut Serializer::with_formatter(&mut out, PrettyFormatter::with_indent(&pad)))?;
    Ok(String::from_utf8(out).expect("serde_json writes UTF-8"))
}

#[cfg(test)]
mod tests {
    use super::{format_json, parse_error};

    #[test]
    fn formats_minifies_and_reports_errors() {
        assert_eq!(format_json(r#"{"b":1,"a":[1,2]}"#, 2).unwrap(), "{\n  \"b\": 1,\n  \"a\": [\n    1,\n    2\n  ]\n}");
        assert_eq!(format_json("{ \"z\": 1, \"a\": 2 }", 0).unwrap(), r#"{"z":1,"a":2}"#);
        // big ints and trailing zeros survive untouched
        assert_eq!(format_json("[12345678901234567890123, 1.10]", 0).unwrap(), "[12345678901234567890123,1.10]");
        let e = format_json("{\n  \"a\": 1,\n}", 2).unwrap_err();
        assert_eq!((e.line(), e.column()), (3, 1));
        assert_eq!(format_json("\u{feff}[1]", 0).unwrap(), "[1]");
        // the column is in characters, whatever they weigh in bytes
        for (text, column) in [(r#"{"n": "Zoe" "x": 1}"#, 13), (r#"{"n": "Zoë" "x": 1}"#, 13), (r#"{"n": "👍👍" "x": 1}"#, 12), (r#"{"n": é}"#, 7), ("\u{feff}[1 2]", 4), ("[tru, 1]", 4), ("[nul]", 4)] {
            let (_, v) = parse_error(&format_json(text, 2).unwrap_err(), text);
            assert_eq!(v["column"], column, "{text}");
            assert!(v["error"].as_str().unwrap().ends_with(&format!("at line 1 column {column}")), "{text}");
        }
        let (_, v) = parse_error(&format_json("[tru\n]", 2).unwrap_err(), "[tru\n]");
        assert_eq!((v["line"].as_u64(), v["column"].as_u64()), (Some(1), Some(4)));
        assert_eq!(v["error"], "expected true, false or null at line 1 column 4");
    }
}
