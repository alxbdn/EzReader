use crate::language::Language;
use crate::numbers::in_words;
use regex::{Captures, Regex};
use std::sync::LazyLock;

type Reading = fn(&Captures) -> String;

struct Shorthand {
    pattern: Regex,
    reading: Reading,
}

static ENGLISH: LazyLock<Vec<Shorthand>> = LazyLock::new(|| {
    compile(&[
        (r"\bpp\.\s*(\d)", |c| format!("pages {}", &c[1])),
        (r"\bp\.\s*(\d)", |c| format!("page {}", &c[1])),
        (r"\b([Cc])hap\.\s*(\w)", |c| format!("{}hapter {}", &c[1], &c[2])),
        (r"\b([Ff])ig\.\s*(\d)", |c| format!("{}igure {}", &c[1], &c[2])),
        (r"\b([Vv])ol\.\s*(\w)", |c| format!("{}olume {}", &c[1], &c[2])),
        (r"\b[Nn]o\.\s*(\d)", |c| format!("number {}", &c[1])),
        (r"\s*&\s*", |_| " and ".into()),
    ])
});

static FRENCH: LazyLock<Vec<Shorthand>> = LazyLock::new(|| {
    compile(&[
        (r"\b([01]?\d|2[0-3])\s?(?:h|H|:)\s?([0-5]\d)\b", |c| french_time(&c[1], &c[2])),
        (r"\b([01]?\d|2[0-3])\s?h\b", |c| french_time(&c[1], "00")),
        (r"\b1er\b", |_| "premier".into()),
        (r"\b1(?:re|ère)\b", |_| "première".into()),
        (r"\b(\d{1,4})(?:e|è|ème|eme)\b", |c| french_ordinal(number(&c[1]))),
        (r"\bpp\.\s*(\d)", |c| format!("pages {}", &c[1])),
        (r"\bp\.\s*(\d)", |c| format!("page {}", &c[1])),
        (r"\b([Cc])hap\.\s*(\w)", |c| format!("{}hapitre {}", &c[1], &c[2])),
        (r"\b([Ff])ig\.\s*(\d)", |c| format!("{}igure {}", &c[1], &c[2])),
        (r"\b([Aa])rt\.\s*(\w)", |c| format!("{}rticle {}", &c[1], &c[2])),
        (r"\b([Vv])ol\.\s*(\w)", |c| format!("{}olume {}", &c[1], &c[2])),
        (r"\b[Nn][°ºo]\s*(\d)", |c| format!("numéro {}", &c[1])),
        (r"\b[Cc]f\.\s*(\w)", |c| format!("voir {}", &c[1])),
        (r"(\d)\s*%", |c| format!("{} pour cent", &c[1])),
        (r"\s*&\s*", |_| " et ".into()),
    ])
});

static SPANISH: LazyLock<Vec<Shorthand>> = LazyLock::new(|| {
    compile(&[
        (r"\b([01]?\d|2[0-3]):([0-5]\d)\b", |c| spanish_time(&c[1], &c[2])),
        (r"\b(\d{1,2})\.?(?:º|°|er)", |c| spanish_ordinal(&c[1], 'o')),
        (r"\b(\d{1,2})\.?ª", |c| spanish_ordinal(&c[1], 'a')),
        (r"\b(?:pp|págs)\.\s*(\d)", |c| format!("páginas {}", &c[1])),
        (r"\b(?:p|pág)\.\s*(\d)", |c| format!("página {}", &c[1])),
        (r"\b([Cc])ap\.\s*(\w)", |c| format!("{}apítulo {}", &c[1], &c[2])),
        (r"\b([Ff])ig\.\s*(\d)", |c| format!("{}igura {}", &c[1], &c[2])),
        (r"\b([Aa])rt\.\s*(\w)", |c| format!("{}rtículo {}", &c[1], &c[2])),
        (r"\b([Vv])ol\.\s*(\w)", |c| format!("{}olumen {}", &c[1], &c[2])),
        (r"\b[Nn](?:\.º|º|°|úm\.)\s*(\d)", |c| format!("número {}", &c[1])),
        (r"(\d)\s*%", |c| format!("{} por ciento", &c[1])),
        (r"\s*&\s*", |_| " y ".into()),
    ])
});

const SPANISH_ORDINALS: [&str; 10] =
    ["primer", "segund", "tercer", "cuart", "quint", "sext", "séptim", "octav", "noven", "décim"];

fn compile(entries: &[(&str, Reading)]) -> Vec<Shorthand> {
    entries
        .iter()
        .map(|&(pattern, reading)| Shorthand { pattern: Regex::new(pattern).expect("valid pattern"), reading })
        .collect()
}

pub fn expand(text: &str, language: Language) -> String {
    let shorthands = match language {
        Language::English => &ENGLISH,
        Language::French => &FRENCH,
        Language::Spanish => &SPANISH,
    };
    shorthands.iter().fold(text.to_string(), |text, shorthand| {
        shorthand.pattern.replace_all(&text, |captures: &Captures| (shorthand.reading)(captures)).into_owned()
    })
}

fn number(digits: &str) -> u64 {
    digits.parse().unwrap_or(0)
}

fn french_time(hours: &str, minutes: &str) -> String {
    let feminine = |n: u64| match in_words(n, Language::French) {
        words if n % 10 == 1 && n != 11 => format!("{words}e"),
        words => words,
    };
    let hours = number(hours);
    let unit = if hours < 2 { "heure" } else { "heures" };
    match number(minutes) {
        0 => format!("{} {unit}", feminine(hours)),
        minutes => format!("{} {unit} {}", feminine(hours), feminine(minutes)),
    }
}

fn french_ordinal(n: u64) -> String {
    let words = in_words(n, Language::French);
    let stem = words.strip_suffix('e').or_else(|| words.strip_suffix('s').filter(|_| n >= 80)).unwrap_or(&words);
    let stem = match stem.strip_suffix("neuf") {
        Some(start) => format!("{start}neuv"),
        None if stem.ends_with("cinq") => format!("{stem}u"),
        None => stem.to_string(),
    };
    format!("{stem}ième")
}

fn spanish_time(hours: &str, minutes: &str) -> String {
    let feminine = |n: u64| in_words(n, Language::Spanish).replace("uno", "una");
    match number(minutes) {
        0 => feminine(number(hours)),
        minutes => format!("{} y {}", feminine(number(hours)), in_words(minutes, Language::Spanish)),
    }
}

fn spanish_ordinal(digits: &str, ending: char) -> String {
    let n = number(digits);
    match SPANISH_ORDINALS.get((n as usize).wrapping_sub(1)) {
        Some(stem) => format!("{stem}{ending}"),
        None => in_words(n, Language::Spanish),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French, Spanish};

    #[test]
    fn french_shorthand_is_read_in_full() {
        for (written, read) in [
            ("à 10h30", "à dix heures trente"),
            ("à 21 h", "à vingt et une heures"),
            ("à 1:00", "à une heure"),
            ("le 1er août", "le premier août"),
            ("la 1re page", "la première page"),
            ("au 2e étage", "au deuxième étage"),
            ("le 9ème", "le neuvième"),
            ("le 5e", "le cinquième"),
            ("le 21e", "le vingt et unième"),
            ("le 80e", "le quatre-vingtième"),
            ("cf. p. 12", "voir page 12"),
            ("n° 7", "numéro 7"),
            ("25 %", "25 pour cent"),
            ("Dupont & fils", "Dupont et fils"),
        ] {
            assert_eq!(expand(written, French), read);
        }
    }

    #[test]
    fn spanish_shorthand_is_read_in_full() {
        for (written, read) in [
            ("a las 10:30", "a las diez y treinta"),
            ("a la 1:00", "a la una"),
            ("el 3º y la 2.ª", "el tercero y la segunda"),
            ("pág. 12", "página 12"),
            ("25%", "25 por ciento"),
        ] {
            assert_eq!(expand(written, Spanish), read);
        }
    }

    #[test]
    fn english_shorthand_is_read_in_full() {
        assert_eq!(expand("Fig. 2, p. 12", English), "Figure 2, page 12");
        assert_eq!(expand("pp. 3 & 4", English), "pages 3 and 4");
    }

    #[test]
    fn ordinary_words_are_left_alone() {
        for text in ["Il est venu p. exemple.", "Une 2CV verte", "Le chapitre premier"] {
            assert_eq!(expand(text, French), text);
        }
    }
}
