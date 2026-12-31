//! The timestamp converter: a moment written any common way, read and written every other way.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use chrono_tz::Tz;
use serde::Deserialize;
use serde_json::json;

use crate::pdf::error;

#[derive(Deserialize)]
pub struct TimeRequest {
    input: String,
    /// The IANA zone dates without an offset are in, and local times are shown in: the browser's own.
    #[serde(default)]
    zone: String,
}

/// POST /api/time — body `{input, zone}`. Reads a Unix timestamp (seconds, milliseconds, microseconds or nanoseconds,
/// told apart by length), "now", or a date and time (ISO 8601, RFC 2822, or `2026-12-08 14:30` in `zone`).
/// `{read_as, unix, unix_ms, iso, rfc2822, local, zone, offset, relative, weekday, week, day_of_year}`.
pub async fn handler(Json(r): Json<TimeRequest>) -> Response {
    let zone: Tz = r.zone.parse().unwrap_or(Tz::UTC);
    let Some((at, read_as)) = read(r.input.trim(), zone) else {
        return error(StatusCode::BAD_REQUEST, "That isn't a date or a timestamp this can read. Try 1765200000, 2026-12-08 14:30 or 2026-12-08T14:30:00Z.");
    };
    let local = at.with_timezone(&zone);
    let format = if at.timestamp_subsec_millis() > 0 { SecondsFormat::Millis } else { SecondsFormat::Secs };
    Json(json!({
        "read_as": read_as,
        "unix": at.timestamp(),
        "unix_ms": at.timestamp_millis(),
        "iso": at.to_rfc3339_opts(format, true),
        // RFC 2822 has room for years 0 to 9999 only (chrono panics outside them).
        "rfc2822": (0..=9999).contains(&at.year()).then(|| at.to_rfc2822()),
        "local": local.format("%Y-%m-%d %H:%M:%S").to_string(),
        "local_iso": local.to_rfc3339_opts(format, false),
        "zone": zone.name(),
        "offset": local.format("%:z").to_string(),
        "relative": relative((at - Utc::now()).num_seconds()),
        "weekday": local.format("%A").to_string(),
        "week": local.iso_week().week(),
        "day_of_year": local.ordinal(),
    }))
    .into_response()
}

/// The moment the text names, and how it was read.
fn read(text: &str, zone: Tz) -> Option<(DateTime<Utc>, String)> {
    if text.is_empty() || text.eq_ignore_ascii_case("now") {
        return Some((Utc::now(), "Now".into()));
    }
    let digits = text.trim_start_matches('-');
    if !digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit()) {
        let n: i64 = text.parse().ok()?;
        // Today is 10 digits in seconds, 13 in milliseconds, 16 in microseconds, 19 in nanoseconds.
        let (at, unit) = match digits.len() {
            ..=11 => (DateTime::from_timestamp(n, 0)?, "seconds"),
            12..=14 => (DateTime::from_timestamp_millis(n)?, "milliseconds"),
            15..=17 => (DateTime::from_timestamp_micros(n)?, "microseconds"),
            _ => (DateTime::from_timestamp_nanos(n), "nanoseconds"),
        };
        return Some((at, format!("Unix time in {unit}")));
    }
    if let Some((secs, frac)) = text.split_once('.').filter(|(s, f)| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) && !f.is_empty() && f.len() <= 9 && f.bytes().all(|b| b.is_ascii_digit())) {
        let nanos = format!("{frac:0<9}").parse().ok()?;
        return Some((DateTime::from_timestamp(secs.parse().ok()?, nanos)?, "Unix time in seconds".into()));
    }
    if let Ok(at) = DateTime::parse_from_rfc3339(text) {
        return Some((at.to_utc(), "ISO 8601 date and time".into()));
    }
    if let Ok(at) = DateTime::parse_from_rfc2822(text) {
        return Some((at.to_utc(), "RFC 2822 date and time".into()));
    }
    // No offset given: it's a time on the clock in `zone`. Commas don't matter: "Dec 31, 2026, 14:30".
    let plain = text.replace(',', " ").split_whitespace().collect::<Vec<_>>().join(" ");
    // 31/12/2026 and 12/31/2026 can only be read one way; 5/6/2026 is taken as 5 June, and the answer says so.
    const DATES: [(&str, &str); 10] = [("%Y-%m-%d", ""), ("%Y/%m/%d", ""), ("%d/%m/%Y", "day/month/year"), ("%m/%d/%Y", "month/day/year"), ("%d-%m-%Y", "day-month-year"), ("%d.%m.%Y", "day.month.year"), ("%d %B %Y", ""), ("%d %b %Y", ""), ("%B %d %Y", ""), ("%b %d %Y", "")];
    const TIMES: [&str; 8] = [" %H:%M:%S%.f", " %H:%M", "T%H:%M:%S%.f", "T%H:%M", " %I:%M:%S %p", " %I:%M %p", " %I:%M:%S%p", " %I:%M%p"];
    let (naive, order) = DATES.iter().find_map(|(date, order)| {
        let timed = TIMES.iter().find_map(|time| NaiveDateTime::parse_from_str(&plain, &format!("{date}{time}")).ok());
        let at = timed.or_else(|| NaiveDate::parse_from_str(&plain, date).ok()?.and_hms_opt(0, 0, 0))?;
        (at.year() > 999).then_some((at, order)) // "31/12/26" isn't the year 26
    })?;
    // A clock time skipped by a daylight-saving change reads as the hour after it.
    let at = zone.from_local_datetime(&naive).earliest().or_else(|| zone.from_local_datetime(&(naive + chrono::Duration::hours(1))).earliest())?;
    Some((at.to_utc(), format!("{} in {}", if order.is_empty() { "Date and time" } else { order }, zone.name())))
}

/// "in 3 days", "2 hours ago", "now".
fn relative(secs: i64) -> String {
    let a = secs.unsigned_abs();
    if a < 5 {
        return "now".into();
    }
    const UNITS: [(u64, &str); 7] = [(31_556_952, "year"), (2_629_746, "month"), (604_800, "week"), (86_400, "day"), (3_600, "hour"), (60, "minute"), (1, "second")];
    let (size, unit) = UNITS.into_iter().find(|&(size, _)| a >= size).unwrap_or(UNITS[6]);
    let n = a / size;
    let words = format!("{n} {unit}{}", if n == 1 { "" } else { "s" });
    if secs < 0 { format!("{words} ago") } else { format!("in {words}") }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(text: &str, zone: &str) -> (i64, String) {
        let (t, how) = read(text, zone.parse().unwrap()).unwrap();
        (t.timestamp_millis(), how)
    }

    #[test]
    fn reads_every_way_of_writing_a_moment() {
        let ms = 1_765_200_000_000; // 2025-12-08T13:20:00Z
        assert_eq!(at("1765200000", "UTC"), (ms, "Unix time in seconds".into()));
        assert_eq!(at("1765200000000", "UTC").0, ms);
        assert_eq!(at("1765200000000000", "UTC").0, ms);
        assert_eq!(at("1765200000000000000", "UTC").0, ms);
        assert_eq!(at("1765200000.25", "UTC").0, ms + 250);
        assert_eq!(at("2025-12-08T13:20:00Z", "Asia/Colombo").0, ms);
        assert_eq!(at("2025-12-08T18:50:00+05:30", "UTC").0, ms);
        assert_eq!(at("Mon, 08 Dec 2025 13:20:00 +0000", "UTC").0, ms);
        // No offset: a time on the clock in the zone asked for.
        assert_eq!(at("2025-12-08 18:50", "Asia/Colombo"), (ms, "Date and time in Asia/Colombo".into()));
        assert_eq!(at("2025-12-08T08:20", "America/New_York").0, ms);
        assert_eq!(at("8 December 2025", "UTC").0, ms - 48_000_000);
        assert_eq!(at("08/12/2025 18:50", "Asia/Colombo"), (ms, "day/month/year in Asia/Colombo".into()));
        for text in ["12/25/2025 1:20 PM", "25/12/2025 13:20", "25.12.2025 13:20", "Dec 25, 2025, 1:20pm", "25 Dec 2025 13:20:00", "2025/12/25 13:20"] {
            assert_eq!(at(text, "UTC").0, ms + 17 * 86_400_000, "{text}");
        }
        assert!(read("31/12/26", Tz::UTC).is_none());
        // 02:30 doesn't exist in New York on 2026-03-08: the clocks jump to 03:00.
        assert!(read("2026-03-08 02:30", "America/New_York".parse().unwrap()).is_some());
        assert!(read("next tuesday", Tz::UTC).is_none());
        assert!(read("99999999999999999999", Tz::UTC).is_none());
    }

    #[tokio::test]
    async fn answers_for_years_before_0_too() {
        let res = handler(Json(TimeRequest { input: "-99999999999".into(), zone: "UTC".into() })).await;
        let body = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
        let v: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!((v["unix"].as_i64(), v["rfc2822"].clone()), (Some(-99_999_999_999), serde_json::Value::Null));
    }

    #[test]
    fn says_how_long_ago() {
        assert_eq!(relative(2), "now");
        assert_eq!(relative(-3 * 86_400 - 50), "3 days ago");
        assert_eq!(relative(3_600), "in 1 hour");
        assert_eq!(relative(400 * 86_400), "in 1 year");
    }
}
