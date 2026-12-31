//! Everyday sums: converting units, percentages, loan payments, counting days between dates, and the time across time zones.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use chrono::{Datelike, Duration, Months, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc, Weekday};
use chrono_tz::{TZ_VARIANTS, Tz};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::pdf::error;

// ---- Units ----

/// Each kind of measure, and its units as (id, name, how many of the first unit's base one of it is).
/// The base is the unit with factor 1. Temperature isn't a plain factor and is worked out apart.
const KINDS: [(&str, &str, &[(&str, &str, f64)]); 8] = [
    ("length", "Length", &[("mm", "Millimetres", 0.001), ("cm", "Centimetres", 0.01), ("m", "Metres", 1.0), ("km", "Kilometres", 1000.0), ("in", "Inches", 0.0254), ("ft", "Feet", 0.3048), ("yd", "Yards", 0.9144), ("mi", "Miles", 1609.344), ("nmi", "Nautical miles", 1852.0)]),
    ("weight", "Weight", &[("mg", "Milligrams", 1e-6), ("g", "Grams", 0.001), ("kg", "Kilograms", 1.0), ("t", "Tonnes", 1000.0), ("oz", "Ounces", 0.028_349_523_125), ("lb", "Pounds", 0.453_592_37), ("st", "Stone", 6.350_293_18)]),
    ("temperature", "Temperature", &[("c", "Celsius", 1.0), ("f", "Fahrenheit", 1.0), ("k", "Kelvin", 1.0)]),
    ("volume", "Volume", &[("ml", "Millilitres", 0.001), ("l", "Litres", 1.0), ("m3", "Cubic metres", 1000.0), ("tsp", "Teaspoons (US)", 0.004_928_921_593_75), ("tbsp", "Tablespoons (US)", 0.014_786_764_781_25), ("floz", "Fluid ounces (US)", 0.029_573_529_562_5), ("cup", "Cups (US)", 0.236_588_236_5), ("pt", "Pints (US)", 0.473_176_473), ("gal", "Gallons (US)", 3.785_411_784), ("galuk", "Gallons (UK)", 4.546_09)]),
    ("area", "Area", &[("cm2", "Square centimetres", 1e-4), ("m2", "Square metres", 1.0), ("ha", "Hectares", 10_000.0), ("km2", "Square kilometres", 1e6), ("in2", "Square inches", 0.000_645_16), ("ft2", "Square feet", 0.092_903_04), ("ac", "Acres", 4_046.856_422_4), ("mi2", "Square miles", 2_589_988.110_336)]),
    ("speed", "Speed", &[("ms", "Metres a second", 1.0), ("kmh", "Kilometres an hour", 1.0 / 3.6), ("mph", "Miles an hour", 0.447_04), ("kn", "Knots", 1852.0 / 3600.0), ("fts", "Feet a second", 0.3048)]),
    ("data", "Data", &[("bit", "Bits", 0.125), ("b", "Bytes", 1.0), ("kb", "Kilobytes (1000)", 1e3), ("mb", "Megabytes", 1e6), ("gb", "Gigabytes", 1e9), ("tb", "Terabytes", 1e12), ("kib", "Kibibytes (1024)", 1024.0), ("mib", "Mebibytes", 1_048_576.0), ("gib", "Gibibytes", 1_073_741_824.0), ("tib", "Tebibytes", 1_099_511_627_776.0)]),
    ("time", "Time", &[("ms", "Milliseconds", 0.001), ("s", "Seconds", 1.0), ("min", "Minutes", 60.0), ("h", "Hours", 3600.0), ("d", "Days", 86_400.0), ("wk", "Weeks", 604_800.0), ("mo", "Months (average)", 2_629_746.0), ("yr", "Years (average)", 31_556_952.0)]),
];

#[derive(Deserialize)]
pub struct UnitsRequest {
    kind: String,
    unit: String,
    value: String,
}

/// POST /api/units — body `{kind, unit, value}`. `{kinds: [{id, name}], units: [{id, name, value}]}`: every kind, and
/// the value in every unit of its kind. `value` takes a comma or a point for decimals.
pub async fn units(Json(r): Json<UnitsRequest>) -> Response {
    let Some((kind, _, list)) = KINDS.iter().find(|(id, ..)| *id == r.kind) else {
        return error(StatusCode::BAD_REQUEST, "Unknown kind of unit.");
    };
    let Some(&(_, _, factor)) = list.iter().find(|(id, ..)| *id == r.unit) else {
        return error(StatusCode::BAD_REQUEST, "Unknown unit.");
    };
    let Some(value) = number(&r.value) else {
        return error(StatusCode::BAD_REQUEST, "Type a number, like 12 or 3.5.");
    };
    let units: Vec<Value> = list
        .iter()
        .map(|&(id, name, to)| {
            let v = if *kind == "temperature" { celsius_to(id, celsius_from(&r.unit, value)) } else { value * factor / to };
            json!({ "id": id, "name": name, "value": v })
        })
        .collect();
    Json(json!({ "kinds": KINDS.iter().map(|(id, name, _)| json!({ "id": id, "name": name })).collect::<Vec<_>>(), "units": units })).into_response()
}

// ---- Percentages ----

#[derive(Deserialize)]
pub struct PercentRequest {
    /// What is `of[0]`% of `of[1]`?
    of: [String; 2],
    /// `is[0]` is what % of `is[1]`?
    is: [String; 2],
    /// By what % did `change[0]` become `change[1]`?
    change: [String; 2],
    /// `add[1]` with `add[0]`% added (taken off, when it's negative).
    add: [String; 2],
}

/// POST /api/percent — body `{of, is, change, add}`, each a pair of numbers as typed. `{of, is, change, add}`: each answer,
/// or null where a number is missing or there's no answer (a share of 0, a change from 0).
pub async fn percent(Json(r): Json<PercentRequest>) -> Json<Value> {
    let pair = |p: &[String; 2]| Some((number(&p[0])?, number(&p[1])?));
    let finite = |v: f64| v.is_finite().then_some(v);
    Json(json!({
        "of": pair(&r.of).and_then(|(p, n)| finite(p / 100.0 * n)),
        "is": pair(&r.is).and_then(|(a, b)| finite(a / b * 100.0)),
        "change": pair(&r.change).and_then(|(a, b)| finite((b - a) / a.abs() * 100.0)),
        "add": pair(&r.add).and_then(|(p, n)| finite(n * (1.0 + p / 100.0))),
    }))
}

// ---- Loans ----

#[derive(Deserialize)]
pub struct LoanRequest {
    amount: String,
    /// Yearly interest, in percent.
    rate: String,
    years: String,
    /// Paid on top each month, to clear it sooner.
    #[serde(default)]
    extra: String,
}

/// POST /api/loan — body `{amount, rate, years, extra}` as typed. `{payment, monthly, interest, total, months, saved_months,
/// years: [{year, principal, interest, balance}]}`: the fixed monthly payment, that plus the extra, the interest and
/// everything paid over the loan, how many months it takes (and how many the extra saves), and each year's split.
/// Interest is charged monthly at a twelfth of the yearly rate, as most loans and mortgages do.
pub async fn loan(Json(r): Json<LoanRequest>) -> Response {
    let (Some(amount), Some(rate), Some(years)) = (number(&r.amount), number(&r.rate), number(&r.years)) else {
        return error(StatusCode::BAD_REQUEST, "Fill in the amount, the interest rate and the years.");
    };
    if amount <= 0.0 || !(0.0..=100.0).contains(&rate) || !(1.0 / 12.0..=100.0).contains(&years) {
        return error(StatusCode::BAD_REQUEST, "Use an amount above 0, a rate from 0 to 100% and from 1 month to 100 years.");
    }
    let n = (years * 12.0).round().max(1.0) as u32;
    let m = rate / 1200.0;
    let payment = if m == 0.0 { amount / n as f64 } else { amount * m / (1.0 - (1.0 + m).powi(-(n as i32))) };
    let extra = number(&r.extra).unwrap_or(0.0).max(0.0);
    let (mut balance, mut interest, mut months) = (amount, 0.0, 0);
    let (mut year_principal, mut year_interest, mut rows) = (0.0, 0.0, Vec::new());
    for k in 1..=n {
        let charged = balance * m;
        let paid = (payment + extra - charged).min(balance);
        balance -= paid;
        interest += charged;
        year_principal += paid;
        year_interest += charged;
        months = k;
        // Paid off to the cent: rounding leaves crumbs that would otherwise run another month.
        let done = balance < 0.005;
        if k % 12 == 0 || done || k == n {
            rows.push(json!({ "year": k.div_ceil(12), "principal": year_principal, "interest": year_interest, "balance": if done { 0.0 } else { balance } }));
            (year_principal, year_interest) = (0.0, 0.0);
        }
        if done {
            break;
        }
    }
    Json(json!({ "payment": payment, "monthly": payment + extra, "interest": interest, "total": amount + interest, "months": months, "saved_months": n - months, "years": rows })).into_response()
}

/// A number however it's grouped: "1,234.5", "1.234,5", "1 234.5", "1234,5" and "1,234,567" all read as they look. A lone
/// comma before exactly three digits groups thousands ("250,000"), unless the number starts with 0 ("0,125").
fn number(text: &str) -> Option<f64> {
    let t: String = text.chars().filter(|c| !c.is_whitespace() && !matches!(c, '_' | '\'' | '’')).collect();
    let grouped = |sep: char| {
        let mut parts = t.trim_start_matches(['-', '+']).split(sep);
        let first = parts.next().unwrap_or("");
        (1..=3).contains(&first.len()) && !first.starts_with('0') && parts.all(|p| p.len() == 3 && p.bytes().all(|b| b.is_ascii_digit()))
    };
    let t = match (t.rfind(','), t.rfind('.')) {
        // Both: the last one is the decimal point.
        (Some(comma), Some(dot)) if comma > dot => t.replace('.', "").replace(',', "."),
        (Some(_), Some(_)) => t.replace(',', ""),
        (Some(_), None) if grouped(',') => t.replace(',', ""),
        (Some(_), None) => t.replace(',', "."),
        (None, Some(_)) if t.matches('.').count() > 1 && grouped('.') => t.replace('.', ""),
        _ => t,
    };
    t.parse().ok().filter(|v: &f64| v.is_finite())
}

fn celsius_from(unit: &str, v: f64) -> f64 {
    match unit {
        "f" => (v - 32.0) * 5.0 / 9.0,
        "k" => v - 273.15,
        _ => v,
    }
}

fn celsius_to(unit: &str, c: f64) -> f64 {
    match unit {
        "f" => c * 9.0 / 5.0 + 32.0,
        "k" => c + 273.15,
        _ => c,
    }
}

// ---- Dates ----

#[derive(Deserialize)]
pub struct BetweenRequest {
    from: NaiveDate,
    to: NaiveDate,
    /// Count the last day too, as in "from Monday to Friday is 5 days".
    #[serde(default)]
    include_end: bool,
}

/// POST /api/dates/between — body `{from, to, include_end}` as YYYY-MM-DD. How far apart they are:
/// `{days, years, months, days_part, weeks, weeks_days, business_days, weekend_days, hours, minutes, from_weekday, to_weekday}`.
/// `days` is negative when `to` is earlier; the rest describe the gap either way.
pub async fn between(Json(r): Json<BetweenRequest>) -> Response {
    let (start, end) = if r.to >= r.from { (r.from, r.to) } else { (r.to, r.from) };
    // The calendar's very last day has no day after it to count to.
    let Some(end_excl) = (if r.include_end { end.succ_opt() } else { Some(end) }) else {
        return error(StatusCode::BAD_REQUEST, "That date is too far from today for a calendar.");
    };
    let days = (end_excl - start).num_days();
    // Whole months first, then the days left over, the way people count ages.
    let mut months = (end_excl.year() - start.year()) * 12 + end_excl.month() as i32 - start.month() as i32;
    if start.checked_add_months(Months::new(months.max(0) as u32)).is_none_or(|d| d > end_excl) {
        months -= 1;
    }
    let months = months.max(0) as u32;
    let rest = (end_excl - start.checked_add_months(Months::new(months)).unwrap_or(start)).num_days();
    // Weekdays: whole weeks have five, then the days left over one by one.
    let tail = (0..days % 7).filter(|i| (start + Duration::days(days / 7 * 7 + i)).weekday().number_from_monday() <= 5).count() as i64;
    let business = days / 7 * 5 + tail;
    Json(json!({
        "days": if r.to >= r.from { days } else { -days },
        "years": months / 12,
        "months": months % 12,
        "days_part": rest,
        "weeks": days / 7,
        "weeks_days": days % 7,
        "business_days": business,
        "weekend_days": days - business,
        "hours": days * 24,
        "minutes": days * 1440,
        "from_weekday": r.from.format("%A").to_string(),
        "to_weekday": r.to.format("%A").to_string(),
    }))
    .into_response()
}

#[derive(Deserialize)]
pub struct AddRequest {
    from: NaiveDate,
    /// Negative to go back.
    amount: i64,
    /// days, weeks, months, years or business_days.
    unit: String,
}

/// POST /api/dates/add — body `{from, amount, unit}`. `{date, weekday, week, day_of_year, from_today}`. Months and years
/// that land past the end of a month stop at its last day (31 January + 1 month is 28 or 29 February).
pub async fn add(Json(r): Json<AddRequest>) -> Response {
    let months = |n: i64| {
        let m = Months::new(u32::try_from(n.unsigned_abs()).ok()?);
        if n >= 0 { r.from.checked_add_months(m) } else { r.from.checked_sub_months(m) }
    };
    let date = match r.unit.as_str() {
        "days" => r.from.checked_add_signed(Duration::try_days(r.amount).unwrap_or(Duration::MAX)),
        "weeks" => r.from.checked_add_signed(Duration::try_weeks(r.amount).unwrap_or(Duration::MAX)),
        "months" => months(r.amount),
        "years" => r.amount.checked_mul(12).and_then(months),
        "business_days" => business_days(r.from, r.amount),
        _ => return error(StatusCode::BAD_REQUEST, "Unknown unit."),
    };
    let Some(date) = date else {
        return error(StatusCode::BAD_REQUEST, "That lands too far from today for a calendar.");
    };
    Json(json!({
        "date": date.to_string(),
        "weekday": date.format("%A").to_string(),
        "week": date.iso_week().week(),
        "day_of_year": date.ordinal(),
        "from_today": (date - Utc::now().date_naive()).num_days(),
    }))
    .into_response()
}

/// `n` weekdays after (or before, if negative) `from`, skipping Saturdays and Sundays.
fn business_days(from: NaiveDate, n: i64) -> Option<NaiveDate> {
    if n == 0 {
        return Some(from);
    }
    if n.unsigned_abs() > 2_000_000 {
        return None;
    }
    let step = n.signum();
    let weekend = |d: NaiveDate| matches!(d.weekday(), Weekday::Sat | Weekday::Sun);
    // From a weekend, count from the weekday before it (going forward) or after it (going back).
    let mut date = from;
    while weekend(date) {
        date = date.checked_add_signed(Duration::days(-step))?;
    }
    // Whole weeks in one go, then day by day.
    date = date.checked_add_signed(Duration::weeks(n / 5))?;
    let mut left = (n % 5).abs();
    while left > 0 {
        date = date.checked_add_signed(Duration::days(step))?;
        if !weekend(date) {
            left -= 1;
        }
    }
    Some(date)
}

// ---- Time zones ----

/// GET /api/timezones — `{zones: [{name, offset}]}`: every IANA time zone with its offset from UTC right now.
pub async fn zones() -> Json<Value> {
    let now = Utc::now();
    let zones: Vec<Value> = TZ_VARIANTS.iter().filter(|z| z.name() == "UTC" || (z.name().contains('/') && !z.name().starts_with("Etc/"))).map(|z| json!({ "name": z.name(), "offset": now.with_timezone(z).format("%:z").to_string() })).collect();
    Json(json!({ "zones": zones }))
}

#[derive(Deserialize)]
pub struct ZonesRequest {
    date: NaiveDate,
    time: NaiveTime,
    /// The zone `date` and `time` are in.
    from: String,
    /// The zones to show it in.
    zones: Vec<String>,
}

/// POST /api/timezones — body `{date, time, from, zones}`. `{rows: [{zone, city, date, time, weekday, offset, abbreviation,
/// shift, hours}]}`, the `from` zone first. `shift` is the days ahead of or behind the `from` date; `hours` is the time
/// there at each of the 24 hours of the `from` day, as `[HH:MM, shift]`, for lining days up.
pub async fn convert_zones(Json(r): Json<ZonesRequest>) -> Response {
    let Ok(from) = r.from.parse::<Tz>() else {
        return error(StatusCode::BAD_REQUEST, format!("Unknown time zone: {}", r.from));
    };
    let mut zones = vec![from];
    for name in r.zones.iter().take(24) {
        let Ok(zone) = name.parse::<Tz>() else {
            return error(StatusCode::BAD_REQUEST, format!("Unknown time zone: {name}"));
        };
        if !zones.contains(&zone) {
            zones.push(zone);
        }
    }
    let Some(at) = local(from, r.date.and_time(r.time)) else {
        return error(StatusCode::BAD_REQUEST, "That date is out of range.");
    };
    // Each hour of the day in `from`; a clock hour a daylight-saving change skips is shown as the hour after it.
    let hours: Vec<_> = (0..24).map(|h| local(from, r.date.and_hms_opt(h, 0, 0).expect("hours 0-23 are valid"))).collect();
    let rows: Vec<Value> = zones
        .iter()
        .map(|zone| {
            let there = at.with_timezone(zone);
            let shift = |d: NaiveDate| (d - r.date).num_days();
            json!({
                "zone": zone.name(),
                "city": zone.name().rsplit('/').next().unwrap_or_default().replace('_', " "),
                "date": there.date_naive().to_string(),
                "time": there.format("%H:%M").to_string(),
                "weekday": there.format("%A").to_string(),
                "offset": there.format("%:z").to_string(),
                "abbreviation": there.format("%Z").to_string(),
                "shift": shift(there.date_naive()),
                "hours": hours.iter().map(|h| h.map(|h| { let t = h.with_timezone(zone); json!([t.format("%H:%M").to_string(), shift(t.date_naive())]) })).collect::<Vec<_>>(),
            })
        })
        .collect();
    Json(json!({ "rows": rows })).into_response()
}

/// A clock time in `zone` as a moment; one skipped by a daylight-saving change reads as the hour after it.
fn local(zone: Tz, at: NaiveDateTime) -> Option<chrono::DateTime<Tz>> {
    zone.from_local_datetime(&at).earliest().or_else(|| zone.from_local_datetime(&(at + Duration::hours(1))).earliest())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn body(res: Response) -> Value {
        serde_json::from_slice(&axum::body::to_bytes(res.into_body(), 1 << 20).await.unwrap()).unwrap()
    }
    fn date(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[tokio::test]
    async fn converts_units() {
        let get = |kind: &str, unit: &str, value: &str| {
            let r = UnitsRequest { kind: kind.into(), unit: unit.into(), value: value.into() };
            async move { body(units(Json(r)).await).await }
        };
        let v = get("length", "mi", "1").await;
        let km = v["units"].as_array().unwrap().iter().find(|u| u["id"] == "km").unwrap()["value"].as_f64().unwrap();
        assert!((km - 1.609_344).abs() < 1e-9);
        let v = get("temperature", "f", "212").await;
        assert_eq!(v["units"][0]["value"], 100.0);
        assert!((v["units"][2]["value"].as_f64().unwrap() - 373.15).abs() < 1e-9);
        assert_eq!(v["kinds"].as_array().unwrap().len(), 8);
        assert_eq!(number("1,234.5"), Some(1234.5));
        for (text, value) in [("2,5", 2.5), ("1,200", 1200.0), ("250,000", 250_000.0), ("-1,234,567", -1_234_567.0), ("1.234,5", 1234.5), ("1.234.567", 1_234_567.0), ("1.234", 1.234), ("0,125", 0.125), ("1234,567", 1234.567), ("1 234 567,8", 1_234_567.8), ("1’234.5", 1234.5)] {
            assert_eq!(number(text), Some(value), "{text}");
        }
        assert_eq!(number("1,2,3"), None);
        assert_eq!(get("length", "m", "abc").await["error"], "Type a number, like 12 or 3.5.");
    }

    #[tokio::test]
    async fn counts_days_between() {
        let v = body(between(Json(BetweenRequest { from: date("2024-01-31"), to: date("2025-03-15"), include_end: false })).await).await;
        assert_eq!((v["years"].as_u64(), v["months"].as_u64(), v["days_part"].as_i64()), (Some(1), Some(1), Some(15)));
        assert_eq!(v["days"], 409);
        // Monday to Friday of the same week.
        let v = body(between(Json(BetweenRequest { from: date("2026-12-07"), to: date("2026-12-11"), include_end: true })).await).await;
        assert_eq!((v["days"].as_i64(), v["business_days"].as_i64(), v["weekend_days"].as_i64()), (Some(5), Some(5), Some(0)));
        let v = body(between(Json(BetweenRequest { from: date("2026-12-11"), to: date("2026-12-07"), include_end: false })).await).await;
        assert_eq!(v["days"], -4);
        // The calendar's last day, counted to the end: an answer, not a crash.
        let v = body(between(Json(BetweenRequest { from: date("2026-12-07"), to: NaiveDate::MAX, include_end: true })).await).await;
        assert!(v["error"].is_string());
    }

    #[tokio::test]
    async fn adds_to_dates() {
        let get = |from: &str, amount: i64, unit: &str| {
            let r = AddRequest { from: date(from), amount, unit: unit.into() };
            async move { body(add(Json(r)).await).await["date"].clone() }
        };
        assert_eq!(get("2024-01-31", 1, "months").await, "2024-02-29");
        assert_eq!(get("2026-12-08", -1, "years").await, "2025-12-08");
        assert_eq!(get("2026-12-11", 1, "business_days").await, "2026-12-14"); // Friday → Monday
        assert_eq!(get("2026-12-07", 10, "business_days").await, "2026-12-21");
        assert_eq!(get("2026-12-14", -1, "business_days").await, "2026-12-11");
        assert_eq!(get("2026-12-12", 5, "business_days").await, "2026-12-18"); // Saturday + 5 → Friday
        assert_eq!(get("2026-12-08", i64::MAX, "days").await, Value::Null);
    }

    #[tokio::test]
    async fn shows_a_time_across_zones() {
        let r = ZonesRequest { date: date("2026-12-08"), time: "09:00".parse().unwrap(), from: "Asia/Colombo".into(), zones: vec!["America/New_York".into(), "Asia/Tokyo".into()] };
        let v = body(convert_zones(Json(r)).await).await;
        let rows = v["rows"].as_array().unwrap();
        assert_eq!((rows[0]["time"].as_str(), rows[0]["offset"].as_str()), (Some("09:00"), Some("+05:30")));
        assert_eq!((rows[1]["time"].as_str(), rows[1]["date"].as_str(), rows[1]["shift"].as_i64()), (Some("22:30"), Some("2026-12-07"), Some(-1)));
        assert_eq!((rows[2]["time"].as_str(), rows[2]["city"].as_str()), (Some("12:30"), Some("Tokyo")));
        assert_eq!(rows[1]["hours"][0], json!(["13:30", -1]));
        assert_eq!(rows[0]["hours"].as_array().unwrap().len(), 24);
    }

    #[tokio::test]
    async fn works_out_percentages() {
        let s = |a: &str, b: &str| [a.to_string(), b.to_string()];
        let v = percent(Json(PercentRequest { of: s("15", "80"), is: s("12", "48"), change: s("80", "100"), add: s("-20", "1 250,5") })).await.0;
        let near = |v: &Value, k: &str, want: f64| (v[k].as_f64().unwrap() - want).abs() < 1e-9;
        assert!(near(&v, "of", 12.0) && near(&v, "is", 25.0) && near(&v, "change", 25.0) && near(&v, "add", 1000.4));
        let v = percent(Json(PercentRequest { of: s("", "80"), is: s("5", "0"), change: s("0", "3"), add: s("x", "1") })).await.0;
        assert_eq!(v, json!({ "of": null, "is": null, "change": null, "add": null }));
        let v = percent(Json(PercentRequest { of: s("1", "1"), is: s("1", "1"), change: s("-50", "-25"), add: s("1", "1") })).await.0;
        assert!(near(&v, "change", 50.0)); // -50 to -25 is up by half
    }

    #[tokio::test]
    async fn works_out_a_loan() {
        let run = |amount: &str, rate: &str, years: &str, extra: &str| {
            let r = LoanRequest { amount: amount.into(), rate: rate.into(), years: years.into(), extra: extra.into() };
            async move { body(loan(Json(r)).await).await }
        };
        // 200,000 at 6% over 30 years: the textbook 1,199.10 a month.
        let v = run("200 000", "6", "30", "").await;
        assert!((v["payment"].as_f64().unwrap() - 1199.10).abs() < 0.01);
        assert!((v["total"].as_f64().unwrap() - 1199.10 * 360.0).abs() < 5.0);
        assert_eq!((v["months"].as_u64(), v["years"].as_array().unwrap().len(), v["years"][29]["balance"].as_f64()), (Some(360), 30, Some(0.0)));
        // An extra 200 a month clears it years sooner, for less interest.
        let sooner = run("200000", "6", "30", "200").await;
        assert!(sooner["saved_months"].as_u64().unwrap() > 90 && sooner["interest"].as_f64() < v["interest"].as_f64());
        // No interest: just the amount split up.
        let free = run("1200", "0", "1", "").await;
        assert_eq!((free["payment"].as_f64(), free["interest"].as_f64()), (Some(100.0), Some(0.0)));
        assert!(run("", "5", "10", "").await["error"].is_string());
        assert!(run("1000", "5", "0", "").await["error"].is_string());
    }
}
