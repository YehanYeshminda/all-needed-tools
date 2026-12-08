use std::{
    cmp::{Ordering, Reverse},
    collections::HashSet,
    iter::Peekable,
    str::Chars,
    time::{Duration, Instant},
};

use axum::{Json, http::StatusCode};
use pulldown_cmark::{CowStr, Event, Options, Parser, Tag};
use rand::{RngExt, seq::IndexedRandom};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use similar::{Algorithm, ChangeTag, DiffTag, TextDiff, capture_diff_slices_deadline};

#[derive(Serialize, Debug, PartialEq)]
pub struct Stats {
    words: usize,
    characters: usize,
    characters_no_spaces: usize,
    sentences: usize,
    paragraphs: usize,
    lines: usize,
    /// At 238 words a minute, the average for silent reading.
    reading_secs: usize,
    /// At 150 words a minute, a steady talk.
    speaking_secs: usize,
}

/// POST /api/text/stats — body is the text.
pub async fn stats(body: String) -> Json<Stats> {
    Json(count(&body))
}

// ponytail: words are runs between spaces and characters are code points: right for spaced
// languages, off for Chinese/Japanese (no spaces) and for emoji built from several code points.
// unicode-segmentation if those matter.
fn count(text: &str) -> Stats {
    let words = text.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric)).count();

    // A sentence ends at . ! ? or … followed by a space or the end; "e.g. this" counts as two.
    let mut sentences = 0;
    let mut open = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c.is_alphanumeric() {
            open = true;
        } else if open && matches!(c, '.' | '!' | '?' | '…') && chars.peek().is_none_or(|n| n.is_whitespace()) {
            sentences += 1;
            open = false;
        }
    }
    if open {
        sentences += 1; // the last one, without its full stop yet
    }

    let mut paragraphs = 0;
    let mut blank = true;
    for line in text.lines() {
        let now_blank = line.trim().is_empty();
        if blank && !now_blank {
            paragraphs += 1;
        }
        blank = now_blank;
    }

    let secs = |wpm: usize| (words * 60).div_ceil(wpm);
    Stats {
        words,
        characters: text.chars().count(),
        characters_no_spaces: text.chars().filter(|c| !c.is_whitespace()).count(),
        sentences,
        paragraphs,
        lines: text.lines().count(),
        reading_secs: secs(238),
        speaking_secs: secs(150),
    }
}

#[derive(Deserialize)]
pub struct Compare {
    before: String,
    after: String,
    #[serde(default)]
    ignore_case: bool,
    #[serde(default)]
    ignore_whitespace: bool,
}

/// A run of text within a line; `true` when it's what changed in a line that was edited.
type Part = (String, bool);

/// One line of the comparison: in both ("same"), only in the first text ("removed") or only in the second ("added").
#[derive(Serialize, Debug)]
struct Line {
    kind: &'static str,
    old: Option<usize>,
    new: Option<usize>,
    parts: Vec<Part>,
}

#[derive(Serialize, Debug)]
pub struct Comparison {
    lines: Vec<Line>,
    same: usize,
    removed: usize,
    added: usize,
}

/// POST /api/text/diff — body is `{before, after, ignore_case, ignore_whitespace}`.
pub async fn diff(Json(c): Json<Compare>) -> Result<Json<Comparison>, StatusCode> {
    tokio::task::spawn_blocking(move || compare(&c)).await.map(Json).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn compare(c: &Compare) -> Comparison {
    let old: Vec<&str> = c.before.lines().collect();
    let new: Vec<&str> = c.after.lines().collect();
    // Lines are matched without what's ignored, but shown as written.
    let key = |line: &&str| {
        let line = if c.ignore_whitespace { line.split_whitespace().collect::<Vec<_>>().join(" ") } else { line.to_string() };
        if c.ignore_case { line.to_lowercase() } else { line }
    };
    let (old_keys, new_keys): (Vec<String>, Vec<String>) = (old.iter().map(key).collect(), new.iter().map(key).collect());
    // Very different long texts give a rougher (still correct) answer instead of taking forever.
    let deadline = Instant::now() + Duration::from_secs(2);

    let mut out = Comparison { lines: vec![], same: 0, removed: 0, added: 0 };
    let whole = |line: &str| vec![(line.to_string(), false)];
    for op in capture_diff_slices_deadline(Algorithm::Histogram, &old_keys, &new_keys, Some(deadline)) {
        let (tag, o, n) = op.as_tag_tuple();
        if tag == DiffTag::Equal {
            out.same += o.len();
            out.lines.extend(o.zip(n).map(|(i, j)| Line { kind: "same", old: Some(i + 1), new: Some(j + 1), parts: whole(new[j]) }));
            continue;
        }
        // Removed lines first, then the added ones; lines edited in place get the words that changed marked.
        let (mut removed, mut added) = (vec![], vec![]);
        for k in 0..o.len().max(n.len()) {
            let (i, j) = (o.start + k, n.start + k);
            let (a, b) = if i < o.end && j < n.end { words(old[i], new[j]) } else { (whole(old.get(i).unwrap_or(&"")), whole(new.get(j).unwrap_or(&""))) };
            if i < o.end {
                removed.push(Line { kind: "removed", old: Some(i + 1), new: None, parts: a });
            }
            if j < n.end {
                added.push(Line { kind: "added", old: None, new: Some(j + 1), parts: b });
            }
        }
        out.removed += removed.len();
        out.added += added.len();
        out.lines.extend(removed.into_iter().chain(added));
    }
    out
}

/// The two versions of an edited line, as runs that are in both and runs that changed.
fn words(before: &str, after: &str) -> (Vec<Part>, Vec<Part>) {
    let diff = TextDiff::configure().timeout(Duration::from_millis(50)).diff_words(before, after);
    let (mut a, mut b): (Vec<Part>, Vec<Part>) = (vec![], vec![]);
    for change in diff.iter_all_changes() {
        let text = change.value();
        let push = |parts: &mut Vec<Part>, changed: bool| match parts.last_mut() {
            Some((run, c)) if *c == changed => run.push_str(text),
            _ => parts.push((text.to_string(), changed)),
        };
        match change.tag() {
            ChangeTag::Equal => {
                push(&mut a, false);
                push(&mut b, false);
            }
            ChangeTag::Delete => push(&mut a, true),
            ChangeTag::Insert => push(&mut b, true),
        }
    }
    (a, b)
}

// ---- Sort and clean lines ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Order {
    #[default]
    Keep,
    Az,
    Za,
    /// A–Z with numbers by value: "file 2" before "file 10".
    Natural,
    /// Shortest first.
    Length,
    /// Last line first.
    Reverse,
}

#[derive(Deserialize)]
pub struct LinesRequest {
    text: String,
    #[serde(default)]
    order: Order,
    #[serde(default)]
    unique: bool,
    #[serde(default)]
    trim: bool,
    #[serde(default)]
    drop_empty: bool,
    /// "Apple" and "apple" count as a repeat. (Sorting always puts them together.)
    #[serde(default)]
    ignore_case: bool,
}

/// POST /api/text/lines — body `{text, order, unique, trim, drop_empty, ignore_case}`. `{text, before, after}`: the lines
/// trimmed, blank ones dropped, repeats dropped (the first kept) and sorted, in that order, and how many lines there were and are.
pub async fn lines(Json(r): Json<LinesRequest>) -> Json<Value> {
    let key = |l: &str| if r.ignore_case { l.to_lowercase() } else { l.to_string() };
    // Alphabetical as people expect it: "apple" next to "Apple", not after every capital.
    let alpha = |l: &&str| (l.to_lowercase(), l.to_string());
    let mut lines: Vec<&str> = r.text.lines().map(|l| if r.trim { l.trim() } else { l }).collect();
    let before = lines.len();
    if r.drop_empty {
        lines.retain(|l| !l.trim().is_empty());
    }
    if r.unique {
        let mut seen = HashSet::new();
        lines.retain(|l| seen.insert(key(l)));
    }
    match r.order {
        Order::Keep => {}
        Order::Az => lines.sort_by_cached_key(alpha),
        Order::Za => lines.sort_by_cached_key(|l| Reverse(alpha(l))),
        Order::Natural => lines.sort_by(|a, b| natural(&a.to_lowercase(), &b.to_lowercase()).then(a.cmp(b))),
        Order::Length => lines.sort_by_key(|l| l.chars().count()),
        Order::Reverse => lines.reverse(),
    }
    Json(json!({ "text": lines.join("\n"), "before": before, "after": lines.len() }))
}

/// Compares runs of digits by their value and everything else character by character.
fn natural(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    let number = |it: &mut Peekable<Chars>| {
        let mut digits = String::new();
        while let Some(c) = it.next_if(char::is_ascii_digit) {
            digits.push(c);
        }
        digits.trim_start_matches('0').to_string()
    };
    loop {
        let order = match (a.peek(), b.peek()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let (x, y) = (number(&mut a), number(&mut b));
                x.len().cmp(&y.len()).then(x.cmp(&y))
            }
            (Some(&x), Some(&y)) => {
                a.next();
                b.next();
                x.cmp(&y)
            }
        };
        if order != Ordering::Equal {
            return order;
        }
    }
}

// ---- Markdown ----

/// POST /api/markdown — body is Markdown. `{html}`: it as HTML, with GitHub's tables, task lists, ~~strikethrough~~ and
/// footnotes. HTML typed into the Markdown comes out as text, and links that would run a script lead nowhere, so the page
/// can show the result as it is.
pub async fn markdown(body: String) -> Json<Value> {
    Json(json!({ "html": to_html(&body) }))
}

fn to_html(md: &str) -> String {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS | Options::ENABLE_FOOTNOTES;
    let events = Parser::new_ext(md, options).map(|e| match e {
        Event::Html(h) | Event::InlineHtml(h) => Event::Text(h),
        Event::Start(Tag::Link { link_type, dest_url, title, id }) => Event::Start(Tag::Link { link_type, dest_url: safe(dest_url), title, id }),
        Event::Start(Tag::Image { link_type, dest_url, title, id }) => Event::Start(Tag::Image { link_type, dest_url: safe(dest_url), title, id }),
        e => e,
    });
    let mut html = String::new();
    pulldown_cmark::html::push_html(&mut html, events);
    html
}

/// Links to web pages, email, phone numbers and the same site stay; `javascript:` and every other scheme become `#`.
fn safe(url: CowStr) -> CowStr {
    // Browsers skip tabs and line breaks in a link, so "java\tscript:" counts as "javascript:".
    let clean: String = url.chars().filter(|c| !c.is_ascii_whitespace() && !c.is_control()).collect();
    let scheme = clean.split(['/', '?', '#']).next().and_then(|s| s.split_once(':')).map(|(s, _)| s.to_ascii_lowercase());
    match scheme.as_deref() {
        None | Some("http" | "https" | "mailto" | "tel") => url,
        _ => "#".into(),
    }
}

// ---- Lorem ipsum ----

#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Unit {
    #[default]
    Paragraphs,
    Sentences,
    Words,
}

#[derive(Deserialize)]
pub struct LoremRequest {
    count: usize,
    #[serde(default)]
    unit: Unit,
    /// Start with the usual "Lorem ipsum dolor sit amet…".
    #[serde(default)]
    classic: bool,
    /// Each paragraph in <p>…</p>.
    #[serde(default)]
    html: bool,
}

const LOREM_START: &str = "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.";
const LATIN: &[&str] = &[
    "lorem", "ipsum", "dolor", "sit", "amet", "consectetur", "adipiscing", "elit", "sed", "do", "eiusmod", "tempor", "incididunt", "ut", "labore", "et", "dolore", "magna", "aliqua", "enim", "ad", "minim", "veniam", "quis",
    "nostrud", "exercitation", "ullamco", "laboris", "nisi", "aliquip", "ex", "ea", "commodo", "consequat", "duis", "aute", "irure", "in", "reprehenderit", "voluptate", "velit", "esse", "cillum", "fugiat", "nulla",
    "pariatur", "excepteur", "sint", "occaecat", "cupidatat", "non", "proident", "sunt", "culpa", "qui", "officia", "deserunt", "mollit", "anim", "id", "est", "laborum", "at", "vero", "eos", "accusamus", "iusto", "odio",
    "dignissimos", "ducimus", "blanditiis", "praesentium", "voluptatum", "deleniti", "atque", "corrupti", "quos", "dolores", "quas", "molestias", "excepturi", "obcaecati", "cupiditate", "provident", "similique",
    "mollitia", "animi", "nam", "libero", "tempore", "cum", "soluta", "nobis", "eligendi", "optio", "cumque", "nihil", "impedit", "quo", "minus", "quod", "maxime", "placeat", "facere", "possimus", "omnis", "voluptas",
    "assumenda", "repellendus", "temporibus", "autem", "quibusdam", "officiis", "debitis", "aut", "rerum", "necessitatibus", "saepe", "eveniet", "voluptates", "repudiandae", "recusandae", "itaque", "earum", "hic",
    "tenetur", "sapiente", "delectus", "reiciendis", "maiores", "alias", "perferendis", "doloribus", "asperiores", "repellat",
];

/// POST /api/lorem — body `{count, unit, classic, html}`. `{text, words}`: that many paragraphs (up to 100), sentences
/// (500) or words (5,000) of placeholder Latin, paragraphs apart by a blank line or in <p> tags.
pub async fn lorem(Json(r): Json<LoremRequest>) -> Json<Value> {
    let mut rng = rand::rng();
    let mut word = || *LATIN.choose(&mut rng).expect("the list isn't empty");
    let mut sentence = |first: bool| {
        if first {
            return LOREM_START.to_string();
        }
        let n = rand::rng().random_range(6..=14);
        let comma = rand::rng().random_bool(0.5).then(|| rand::rng().random_range(3..n - 2));
        let mut s: String = (0..n).map(|i| if Some(i) == comma { format!("{},", word()) } else { word().to_string() }).collect::<Vec<_>>().join(" ");
        s[..1].make_ascii_uppercase();
        s + "."
    };
    let paragraphs: Vec<String> = match r.unit {
        Unit::Paragraphs => (0..r.count.clamp(1, 100)).map(|p| (0..rand::rng().random_range(4..=7)).map(|i| sentence(r.classic && p == 0 && i == 0)).collect::<Vec<_>>().join(" ")).collect(),
        Unit::Sentences => vec![(0..r.count.clamp(1, 500)).map(|i| sentence(r.classic && i == 0)).collect::<Vec<_>>().join(" ")],
        Unit::Words => {
            let start = LOREM_START.trim_end_matches('.').split(' ');
            let mut words: Vec<String> = if r.classic { start.map(String::from).collect() } else { vec![] };
            let n = r.count.clamp(1, 5000);
            words.truncate(n);
            while words.len() < n {
                words.push(word().to_string());
            }
            let mut s = words.join(" ");
            s[..1].make_ascii_uppercase();
            vec![s.trim_end_matches(',').to_string() + "."]
        }
    };
    let words = paragraphs.iter().map(|p| p.split_whitespace().count()).sum::<usize>();
    let text = if r.html { paragraphs.iter().map(|p| format!("<p>{p}</p>")).collect::<Vec<_>>().join("\n") } else { paragraphs.join("\n\n") };
    Json(json!({ "text": text, "words": words }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_lines_and_marks_the_words_that_changed() {
        let c = |before: &str, after: &str, ignore: bool| compare(&Compare { before: before.into(), after: after.into(), ignore_case: ignore, ignore_whitespace: ignore });
        let r = c("one
two three
four
", "one
two 3
four
five", false);
        assert_eq!((r.same, r.removed, r.added), (2, 1, 2));
        let rows: Vec<_> = r.lines.iter().map(|l| (l.kind, l.old, l.new)).collect();
        assert_eq!(rows, [("same", Some(1), Some(1)), ("removed", Some(2), None), ("added", None, Some(2)), ("same", Some(3), Some(3)), ("added", None, Some(4))]);
        assert_eq!(r.lines[1].parts, [("two ".to_string(), false), ("three".to_string(), true)]);
        assert_eq!(r.lines[2].parts, [("two ".to_string(), false), ("3".to_string(), true)]);
        assert_eq!(r.lines[4].parts, [("five".to_string(), false)]);

        let r = c("Hello   World
end", "hello world
end", true);
        assert_eq!((r.same, r.removed, r.added), (2, 0, 0));
        assert_eq!(c("Hello", "hello", false).removed, 1);
    }

    #[test]
    fn counts_words_sentences_and_paragraphs() {
        let s = count("Hello there, world! It's 3.14 — right?\n\n\nNew paragraph... still going\nsame one");
        assert_eq!((s.words, s.sentences, s.paragraphs, s.lines), (12, 4, 2, 5));
        assert_eq!(s.characters, 78); // the dash is one character
        assert_eq!(s.reading_secs, 4); // 12 words at 238 a minute, rounded up
        assert_eq!(count(""), Stats { words: 0, characters: 0, characters_no_spaces: 0, sentences: 0, paragraphs: 0, lines: 0, reading_secs: 0, speaking_secs: 0 });
    }
    #[tokio::test]
    async fn sorts_and_cleans_lines() {
        let run = |order, unique, ignore_case| {
            let r = LinesRequest { text: " b\nfile 10\n\nB\nfile 2\n b".into(), order, unique, trim: true, drop_empty: true, ignore_case };
            async move { lines(Json(r)).await.0 }
        };
        let v = run(Order::Keep, true, false).await;
        assert_eq!((v["text"].as_str().unwrap(), v["before"].as_u64(), v["after"].as_u64()), ("b\nfile 10\nB\nfile 2", Some(6), Some(4)));
        assert_eq!(run(Order::Keep, true, true).await["text"], "b\nfile 10\nfile 2");
        assert_eq!(run(Order::Natural, true, true).await["text"], "b\nfile 2\nfile 10");
        assert_eq!(run(Order::Az, true, true).await["text"], "b\nfile 10\nfile 2");
        assert_eq!(run(Order::Za, false, false).await["text"], "file 2\nfile 10\nb\nb\nB");
        assert_eq!(natural("a2b", "a02c"), Ordering::Less);
        let r = LinesRequest { text: "pear
Apple
apple".into(), order: Order::Az, unique: false, trim: false, drop_empty: false, ignore_case: false };
        assert_eq!(lines(Json(r)).await.0["text"], "Apple
apple
pear");
    }

    #[test]
    fn turns_markdown_into_html_that_runs_nothing() {
        let html = to_html("# Hi\n\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[ok](https://x.com) [bad](JavaScript:alert(1)) [tab](<java\tscript:x>) [here](/page#top) ~~old~~ <img src=x onerror=alert(1)>");
        assert!(html.contains("<h1>Hi</h1>") && html.contains("<table>") && html.contains("type=\"checkbox\"") && html.contains("<del>old</del>"));
        assert!(html.contains("&lt;script&gt;") && !html.contains("<script") && !html.contains("<img"));
        assert!(html.contains("href=\"https://x.com\"") && html.contains("href=\"/page#top\""));
        assert!(!html.to_lowercase().contains("href=\"java") && html.matches("href=\"#\"").count() == 2, "{html}");
    }

    #[tokio::test]
    async fn makes_placeholder_text() {
        let run = |count, unit, classic, html| async move { lorem(Json(LoremRequest { count, unit, classic, html })).await.0 };
        let v = run(3, Unit::Paragraphs, true, false).await;
        let text = v["text"].as_str().unwrap();
        assert!(text.starts_with("Lorem ipsum dolor sit amet, consectetur") && text.split("\n\n").count() == 3);
        assert_eq!(v["words"].as_u64().unwrap() as usize, text.split_whitespace().count());
        let v = run(5, Unit::Words, true, false).await;
        assert_eq!(v["text"], "Lorem ipsum dolor sit amet.");
        let v = run(40, Unit::Words, false, false).await;
        let t = v["text"].as_str().unwrap();
        assert!(v["words"] == 40 && t.chars().next().unwrap().is_uppercase() && t.ends_with('.'));
        let v = run(4, Unit::Sentences, false, true).await;
        let t = v["text"].as_str().unwrap();
        assert!(t.starts_with("<p>") && t.ends_with("</p>") && t.matches(". ").count() == 3);
        assert_eq!(run(0, Unit::Paragraphs, false, false).await["text"].as_str().unwrap().split("\n\n").count(), 1);
    }
}
