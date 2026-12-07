use std::time::{Duration, Instant};

use axum::{Json, http::StatusCode};
use serde::{Deserialize, Serialize};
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
}
