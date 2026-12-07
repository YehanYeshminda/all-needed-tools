//! Random passwords and passphrases. The randomness is rand's thread generator: ChaCha, seeded from the OS, made for this.

use axum::{
    Json,
    extract::Query,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use diceware_wordlists::Wordlist;
use rand::{RngExt, seq::IndexedRandom};
use serde::Deserialize;
use serde_json::json;

const LOWER: &str = "abcdefghijklmnopqrstuvwxyz";
const UPPER: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &str = "0123456789";
/// Symbols that are easy to type and safe in most password fields (no quotes, backslash or space).
const SYMBOLS: &str = "!@#$%^&*()-_=+[]{};:,.?/~";
/// Characters easily mistaken for each other when read or typed by hand.
const LOOK_ALIKES: &str = "0Oo1lI";

#[derive(Deserialize, Default, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    #[default]
    Password,
    Passphrase,
}

const fn yes() -> bool {
    true
}

#[derive(Deserialize)]
pub struct Params {
    #[serde(default)]
    kind: Kind,
    /// Passwords: how many characters, and which kinds.
    #[serde(default = "default_length")]
    length: usize,
    #[serde(default = "yes")]
    lower: bool,
    #[serde(default = "yes")]
    upper: bool,
    #[serde(default = "yes")]
    digits: bool,
    #[serde(default = "yes")]
    symbols: bool,
    #[serde(default)]
    avoid_look_alikes: bool,
    /// Passphrases: how many words, joined by what, capitalized or not, with a digit added or not.
    #[serde(default = "default_words")]
    words: usize,
    #[serde(default = "default_separator")]
    separator: String,
    #[serde(default)]
    capitalize: bool,
    #[serde(default)]
    number: bool,
    /// How many to make at once.
    #[serde(default = "default_count")]
    count: usize,
}

fn default_length() -> usize {
    20
}
fn default_words() -> usize {
    5
}
fn default_separator() -> String {
    "-".into()
}
fn default_count() -> usize {
    6
}

/// GET /api/password?kind=passphrase&words=5&separator=-&count=6 — fresh each time, never cached or stored.
/// Responds with `{passwords, bits}`: how many bits of randomness each one has.
pub async fn handler(Query(p): Query<Params>) -> Response {
    match generate(&p) {
        Ok((passwords, bits)) => ([(header::CACHE_CONTROL, "no-store")], Json(json!({ "passwords": passwords, "bits": (bits * 10.0).round() / 10.0 }))).into_response(),
        Err(msg) => (StatusCode::BAD_REQUEST, Json(json!({ "error": msg }))).into_response(),
    }
}

fn generate(p: &Params) -> Result<(Vec<String>, f64), String> {
    if !(1..=20).contains(&p.count) {
        return Err("Make between 1 and 20 at a time.".into());
    }
    let mut rng = rand::rng();
    if p.kind == Kind::Passphrase {
        if !(3..=12).contains(&p.words) {
            return Err("Use between 3 and 12 words.".into());
        }
        if p.separator.chars().count() > 3 {
            return Err("Keep the separator to 3 characters or fewer.".into());
        }
        let list = Wordlist::EffLong.get_list();
        let make = || {
            let mut words: Vec<String> = (0..p.words).map(|_| list.choose(&mut rand::rng()).expect("the list isn't empty").to_string()).collect();
            if p.capitalize {
                words.iter_mut().for_each(|w| w[..1].make_ascii_uppercase());
            }
            if p.number {
                let i = rand::rng().random_range(0..words.len());
                words[i].push(char::from(b'0' + rand::rng().random_range(0..10u8)));
            }
            words.join(&p.separator)
        };
        // A digit in one of the words adds which word and which digit.
        let bits = p.words as f64 * (list.len() as f64).log2() + if p.number { (p.words as f64 * 10.0).log2() } else { 0.0 };
        return Ok(((0..p.count).map(|_| make()).collect(), bits));
    }

    if !(4..=128).contains(&p.length) {
        return Err("Use between 4 and 128 characters.".into());
    }
    let keep = |set: &str| set.chars().filter(|c| !(p.avoid_look_alikes && LOOK_ALIKES.contains(*c))).collect::<Vec<char>>();
    let classes: Vec<Vec<char>> = [(p.lower, LOWER), (p.upper, UPPER), (p.digits, DIGITS), (p.symbols, SYMBOLS)].into_iter().filter(|(on, _)| *on).map(|(_, set)| keep(set)).collect();
    if classes.is_empty() {
        return Err("Pick at least one kind of character.".into());
    }
    let pool: Vec<char> = classes.concat();
    let make = |rng: &mut rand::rngs::ThreadRng| loop {
        let pw: String = (0..p.length).map(|_| *pool.choose(rng).expect("the pool isn't empty")).collect();
        // Every kind asked for shows up at least once (redrawing keeps every such password equally likely).
        if p.length < classes.len() || classes.iter().all(|class| pw.chars().any(|c| class.contains(&c))) {
            return pw;
        }
    };
    let bits = p.length as f64 * (pool.len() as f64).log2();
    Ok(((0..p.count).map(|_| make(&mut rng)).collect(), bits))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn params(query: &str) -> Params {
        serde_json::from_value(serde_json::Value::Object(query.split('&').filter(|kv| !kv.is_empty()).map(|kv| {
            let (k, v) = kv.split_once('=').unwrap();
            let v = v.parse::<u64>().map(Into::into).or_else(|_| v.parse::<bool>().map(Into::into)).unwrap_or_else(|_| v.into());
            (k.to_string(), v)
        }).collect()))
        .unwrap()
    }

    #[test]
    fn makes_passwords_with_every_kind_asked_for() {
        let (all, bits) = generate(&params("length=12&count=20")).unwrap();
        assert_eq!(all.len(), 20);
        for pw in &all {
            assert_eq!(pw.chars().count(), 12);
            for set in [LOWER, UPPER, DIGITS, SYMBOLS] {
                assert!(pw.chars().any(|c| set.contains(c)), "{pw} is missing one of {set}");
            }
        }
        assert!((bits - 12.0 * 87f64.log2()).abs() < 0.1); // 26 + 26 + 10 + 25 characters
        assert_ne!(all[0], all[1]);

        let (digits, _) = generate(&params("length=40&lower=false&upper=false&symbols=false&avoid_look_alikes=true&count=1")).unwrap();
        assert!(digits[0].chars().all(|c| "23456789".contains(c)));
        assert!(generate(&params("lower=false&upper=false&digits=false&symbols=false")).unwrap_err().contains("at least one"));
        assert!(generate(&params("length=200")).is_err());
    }

    #[test]
    fn makes_passphrases_from_the_eff_list() {
        let (all, bits) = generate(&params("kind=passphrase&words=4&separator=.&capitalize=true&number=true&count=3")).unwrap();
        for phrase in &all {
            let words: Vec<&str> = phrase.split('.').collect();
            assert_eq!(words.len(), 4);
            assert!(words.iter().all(|w| w.starts_with(|c: char| c.is_ascii_uppercase())));
            assert_eq!(phrase.chars().filter(char::is_ascii_digit).count(), 1);
        }
        assert!((bits - (4.0 * 7776f64.log2() + 40f64.log2())).abs() < 0.1);
        assert!(generate(&params("kind=passphrase&words=2")).is_err());
    }
}
