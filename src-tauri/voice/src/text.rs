use crate::capitals::read_capitals;
use crate::language::Language;
use crate::numbers::spell_digits;
use crate::roman::read_numerals;
use crate::shorthand::{expand, starts_with_month};
use crate::units::read_units;
use ptts::preprocess::{normalize_text, Rules};
use regex::{Captures, Regex};
use std::sync::LazyLock;

const SENTENCE_ENDS: [char; 4] = ['.', '!', '?', '…'];
const WEAK_ENDS: [char; 7] = [',', ';', ':', '-', '–', '—', ' '];
const CLOSERS: [char; 5] = ['"', '\'', ')', ']', ' '];

static SECTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^\(?(\d{1,3}(?:\.\d{1,3})+[.)]*|\d{1,3}[.)]+|\d{1,2})\s*[–—-]?\s*([«“]?\s?\p{Lu}(?:[^€$£]|$)[^.!?…]*)$",
    )
    .expect("valid pattern")
});
static DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([^\s.,;:!?…])\s+[–—]\s+").expect("valid pattern"));

pub fn spoken_form(text: &str, language: Language) -> String {
    let clean = text.replace(['\u{ad}', '\u{200b}'], "");
    let titled = read_capitals(&read_numerals(clean.trim(), language));
    let measured = read_units(&titled, language);
    let sectioned = SECTION.replace(&measured, |c: &Captures| {
        let number = c[1].trim_end_matches(['.', ')']);
        let comma = if starts_with_month(&c[2]) { "" } else { "," };
        format!("{number}{comma} {}", &c[2])
    });
    let paused = DASH.replace_all(&sectioned, "$1, ");
    let written = expand(&paused, language);
    let normalized = normalize_text(&written, language.rules(), Rules::DEFAULT);
    let spelled = spell_digits(&normalized, language);
    let known: String = spelled.chars().filter_map(|c| known_character(c, language)).collect();
    let single_spaced = known.split_whitespace().collect::<Vec<_>>().join(" ");
    with_capital(&end_like_a_sentence(&drop_mark_after_sentence_end(&single_spaced)))
}

fn with_capital(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
}

fn known_character(c: char, language: Language) -> Option<char> {
    match (c, language) {
        ('’' | '‘', _) => Some('\''),
        ('–' | '—', _) => Some(','),
        ('"' | '“' | '”' | '„' | '«' | '»' | '(' | ')' | '[' | ']', Language::French) => None,
        (':' | ';', Language::French) => Some(','),
        _ => Some(c),
    }
}

fn drop_mark_after_sentence_end(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        let after_end = out.trim_end().ends_with(SENTENCE_ENDS);
        if after_end && matches!(c, ',' | ';' | ':') {
            out.truncate(out.trim_end().len());
        } else {
            out.push(c);
        }
    }
    out
}

fn end_like_a_sentence(text: &str) -> String {
    let core = text.trim_start_matches(|c| SENTENCE_ENDS.contains(&c) || WEAK_ENDS.contains(&c));
    if !core.chars().any(char::is_alphanumeric) {
        return String::new();
    }
    if core.trim_end_matches(CLOSERS).ends_with(SENTENCE_ENDS) {
        return core.to_string();
    }
    format!("{}.", core.trim_end_matches(WEAK_ENDS))
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French};

    #[test]
    fn spoken_text_ends_like_a_sentence() {
        assert_eq!(spoken_form("Chapitre premier", French), "Chapitre premier.");
        assert_eq!(spoken_form("Il dit :", French), "Il dit.");
        assert_eq!(spoken_form("Is it?", English), "Is it?");
    }

    #[test]
    fn french_quotes_do_not_leave_a_stray_comma() {
        assert_eq!(spoken_form("« Bonjour ! », dit-elle.", French), "Bonjour ! dit-elle.");
    }

    #[test]
    fn text_without_a_word_is_silent() {
        for text in ["", "  ", "…", "* * *", "—", "• • •"] {
            assert_eq!(spoken_form(text, French), "", "{text:?}");
        }
    }

    #[test]
    fn numbers_are_written_out_where_the_model_cannot_read_digits() {
        for (text, language) in [
            ("En 1984, il avait 35 ans et 12,50 € en poche.", French),
            ("Le 14/07/1789, 25 % des 1 200 pages (p. 12).", French),
            ("On July 14, 1789, 25% of 12,345.67 km for $12.50.", English),
        ] {
            let spoken = spoken_form(text, language);
            assert!(!spoken.contains(|c: char| c.is_ascii_digit()), "{spoken}");
        }
    }

    #[test]
    fn titles_are_read_as_titles() {
        for (title, language, spoken) in [
            ("CHAPITRE IV", French, "Chapitre quatre."),
            ("2.1 Méthodes", French, "Deux point un, Méthodes."),
            ("3. RÉSULTATS", French, "Trois, Résultats."),
            ("IV. La fuite", French, "Quatre, La fuite."),
            ("Louis XIV", French, "Louis quatorze."),
            ("CHAPTER XII: THE ESCAPE", English, "Chapter twelve, The escape."),
            ("3.2.1 Data analysis", English, "Three point two point one, Data analysis."),
            ("1984", English, "Nineteen eighty-four."),
            ("14 July 1789", English, "The fourteenth of July seventeen eighty-nine."),
            ("Partie II – Les méthodes", French, "Partie deux, Les méthodes."),
            ("15 M€", French, "Quinze millions d'euros."),
        ] {
            assert_eq!(spoken_form(title, language), spoken);
        }
    }

    #[test]
    fn numbers_are_read_as_a_person_does() {
        for (text, language, spoken) in [
            ("3,14159", French, "Trois virgule un quatre un cinq neuf."),
            ("1 h 30 min", French, "Une heure trente."),
            ("3.14", English, "Three point one four."),
            ("12.5%", English, "Twelve point five percent."),
            ("$12.50", English, "Twelve dollars and fifty cents."),
            ("12,345.67", English, "Twelve thousand three hundred forty-five point six seven."),
        ] {
            assert_eq!(spoken_form(text, language), spoken);
        }
    }

    #[test]
    fn soft_hyphens_do_not_cut_a_word() {
        assert_eq!(spoken_form("extra\u{ad}ordinaire", French), "Extraordinaire.");
    }
}
