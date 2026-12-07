use axum::Json;
use serde::Serialize;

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_words_sentences_and_paragraphs() {
        let s = count("Hello there, world! It's 3.14 — right?\n\n\nNew paragraph... still going\nsame one");
        assert_eq!((s.words, s.sentences, s.paragraphs, s.lines), (12, 4, 2, 5));
        assert_eq!(s.characters, 78); // the dash is one character
        assert_eq!(s.reading_secs, 4); // 12 words at 238 a minute, rounded up
        assert_eq!(count(""), Stats { words: 0, characters: 0, characters_no_spaces: 0, sentences: 0, paragraphs: 0, lines: 0, reading_secs: 0, speaking_secs: 0 });
    }
}
