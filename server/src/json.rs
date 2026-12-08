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
    format_json(&body, p.indent.unwrap_or(2).min(8) as usize).map_err(|e| {
        (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": e.to_string(), "line": e.line(), "column": e.column() })),
        )
    })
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
    use super::format_json;

    #[test]
    fn formats_minifies_and_reports_errors() {
        assert_eq!(format_json(r#"{"b":1,"a":[1,2]}"#, 2).unwrap(), "{\n  \"b\": 1,\n  \"a\": [\n    1,\n    2\n  ]\n}");
        assert_eq!(format_json("{ \"z\": 1, \"a\": 2 }", 0).unwrap(), r#"{"z":1,"a":2}"#);
        // big ints and trailing zeros survive untouched
        assert_eq!(format_json("[12345678901234567890123, 1.10]", 0).unwrap(), "[12345678901234567890123,1.10]");
        let e = format_json("{\n  \"a\": 1,\n}", 2).unwrap_err();
        assert_eq!((e.line(), e.column()), (3, 1));
        assert_eq!(format_json("\u{feff}[1]", 0).unwrap(), "[1]");
    }
}
