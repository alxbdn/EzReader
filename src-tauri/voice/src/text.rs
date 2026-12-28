use crate::language::Language;
use crate::numbers::spell_digits;
use crate::shorthand::expand;
use ptts::preprocess::{normalize_text, Rules};

const SENTENCE_ENDS: [char; 4] = ['.', '!', '?', '…'];
const WEAK_ENDS: [char; 7] = [',', ';', ':', '-', '–', '—', ' '];
const CLOSERS: [char; 5] = ['"', '\'', ')', ']', ' '];

pub fn spoken_form(text: &str, language: Language) -> String {
    let written = expand(&text.replace(['\u{ad}', '\u{200b}'], ""), language);
    let normalized = normalize_text(&written, language.rules(), Rules::DEFAULT);
    let spelled = if language == Language::English { normalized } else { spell_digits(&normalized, language) };
    let known: String = spelled.chars().filter_map(|c| known_character(c, language)).collect();
    let single_spaced = known.split_whitespace().collect::<Vec<_>>().join(" ");
    end_like_a_sentence(&drop_mark_after_sentence_end(&single_spaced))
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
    use Language::{English, French, Spanish};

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
            ("En 1605, 350 páginas y el 25 % de 1.200 libros.", Spanish),
        ] {
            let spoken = spoken_form(text, language);
            assert!(!spoken.contains(|c: char| c.is_ascii_digit()), "{spoken}");
        }
    }

    #[test]
    fn soft_hyphens_do_not_cut_a_word() {
        assert_eq!(spoken_form("extra\u{ad}ordinaire", French), "extraordinaire.");
    }
}
