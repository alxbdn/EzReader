use crate::addresses::read_addresses;
use crate::capitals::read_capitals;
use crate::language::Language;
use crate::numbers::spell_digits;
use crate::roman::read_numerals;
use crate::shorthand::{expand, starts_with_month};
use crate::units::{read_rates, read_units};
use ptts::preprocess::{normalize_text, Rules};
use regex::{Captures, Regex};
use std::sync::LazyLock;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

const SENTENCE_ENDS: [char; 4] = ['.', '!', '?', '…'];
const WEAK_ENDS: [char; 7] = [',', ';', ':', '-', '–', '—', ' '];
const CLOSERS: [char; 5] = ['"', '\'', ')', ']', ' '];
const LETTER_PAIRS: [(char, &str); 7] =
    [('œ', "oe"), ('æ', "ae"), ('ß', "ss"), ('ø', "o"), ('ł', "l"), ('đ', "d"), ('ı', "i")];

static SECTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^\(?(\d{1,3}(?:\.\d{1,3})+[.)]*|\d{1,3}[.)]+|\d{1,2})\s*[–—-]?\s*([«“]?\s?\p{Lu}(?:[^€$£]|$)[^.!?…]*)$",
    )
    .expect("valid pattern")
});
static DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"([^\s.,;:!?…])\s+[–—]\s+").expect("valid pattern"));

static BARE_DECIMAL: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(^|[\s(\[=<>≤≥~±-])\.(\d)").expect("valid pattern"));
static COMPARISON: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(^|[\p{L}\p{N}\s(\[«“.,;%])([<>])\s?(=?)\s?(-?\d)").expect("valid pattern"));

fn read_comparisons(text: &str, language: Language) -> String {
    let whole = if language == Language::English { BARE_DECIMAL.replace_all(text, "${1}0.$2") } else { text.into() };
    let less = ["less than", "inférieur à", "menor que", "kleiner als", "minore di", "menor que", "kleiner dan"];
    let more = ["greater than", "supérieur à", "mayor que", "größer als", "maggiore di", "maior que", "groter dan"];
    let compared = COMPARISON.replace_all(&whole, |c: &Captures| match (&c[2], &c[3]) {
        ("<", "") => format!("{} {} {}", &c[1], language.pick(less), &c[4]),
        (">", "") => format!("{} {} {}", &c[1], language.pick(more), &c[4]),
        ("<", _) => format!("{}≤{}", &c[1], &c[4]),
        _ => format!("{}≥{}", &c[1], &c[4]),
    });
    compared.replace("  ", " ").trim_start().to_string()
}

pub fn spoken_form(text: &str, language: Language) -> String {
    let clean = text.replace(['\u{ad}', '\u{200b}'], "");
    let addressed = read_addresses(clean.trim(), language);
    let compared = read_comparisons(&addressed, language);
    let titled = read_capitals(&read_numerals(&read_rates(&compared, language), language));
    let measured = match language {
        Language::English | Language::French => read_units(&titled, language),
        _ => titled,
    };
    let sectioned = SECTION.replace(&measured, |c: &Captures| {
        let number = c[1].trim_end_matches(['.', ')']);
        let comma = if starts_with_month(&c[2]) { "" } else { "," };
        format!("{number}{comma} {}", &c[2])
    });
    let paused = DASH.replace_all(&sectioned, "$1, ");
    let expanded = expand(&paused, language);
    let written = match language {
        Language::English | Language::French => expanded,
        _ => spell_digits(&expanded, language),
    };
    let normalized = normalize_text(&written, language.rules(), Rules::DEFAULT);
    let spelled = spell_digits(&normalized, language);
    let known: String = spelled.chars().filter_map(|c| known_mark(c, language)).collect();
    let known: String = known.chars().map(|c| known_letters(c, language)).collect();
    let single_spaced = known.split_whitespace().collect::<Vec<_>>().join(" ");
    with_capital(&end_like_a_sentence(&drop_mark_after_sentence_end(&single_spaced)))
}

pub fn word_ends(text: &str, language: Language) -> Vec<usize> {
    let whole = spoken_form(text, language).chars().count();
    let mut end = 0;
    let mut reached = 0;
    let mut ends: Vec<usize> = text
        .split(' ')
        .map(|word| {
            end += word.len();
            reached = spoken_form(&text[..end], language).chars().count().clamp(reached, whole);
            end += 1;
            reached
        })
        .collect();
    if let Some(last) = ends.last_mut() {
        *last = whole;
    }
    ends
}

fn with_capital(text: &str) -> String {
    let mut letters = text.chars();
    letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
}

fn known_mark(c: char, language: Language) -> Option<char> {
    match (c, language) {
        ('’' | '‘', _) => Some('\''),
        ('–' | '—', _) => Some(','),
        ('"' | '“' | '”' | '„' | '«' | '»' | '(' | ')' | '[' | ']', _) if language != Language::English => None,
        (':' | ';', _) if language != Language::English => Some(','),
        ('¿' | '¡', _) => None,
        _ => Some(c),
    }
}

fn known_letters(c: char, language: Language) -> String {
    let kept = match c {
        'a'..='z' | 'A'..='Z' | ' ' | '.' | ',' | '!' | '?' | '\'' | '-' => true,
        ':' | ';' | '"' => language == Language::English,
        _ => c.to_lowercase().all(|small| language.accented_letters().contains(small)),
    };
    if kept {
        return c.to_string();
    }
    let small = c.to_lowercase().next().unwrap_or(c);
    let pair = LETTER_PAIRS.iter().find(|(letter, _)| *letter == small).map(|(_, pair)| pair.to_string());
    let plain = pair.unwrap_or_else(|| {
        c.nfkd().filter(|part| !is_combining_mark(*part) && part.is_ascii_alphabetic()).collect::<String>()
    });
    match plain.as_str() {
        _ if c == '…' => ".".to_string(),
        "" => " ".to_string(),
        _ if c.is_uppercase() => with_capital(&plain),
        _ => plain,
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
    fn each_written_word_ends_where_the_voice_ends_it() {
        assert_eq!(word_ends("Il lit bien", French), [3, 7, 12]);
        let year = word_ends("En 1789 il lit", French);
        assert!(year[1] - year[0] > 20, "{year:?}");
        let share = word_ends("Les 25 % du prix.", French);
        assert_eq!(share.len(), 5);
        assert!(share.is_sorted() && share[2] - share[1] >= 9, "{share:?}");
        assert_eq!(*share.last().unwrap(), spoken_form("Les 25 % du prix.", French).chars().count());
    }

    #[test]
    fn no_text_breaks_the_word_ends() {
        let pieces = [
            " ",
            "  ",
            "a",
            "Dr.",
            "XIV",
            "1789",
            "25 %",
            "1,5 s",
            "14/07/1789",
            "12 345,67 €",
            "$",
            "…",
            "—",
            "«",
            "»",
            "(",
            "]",
            "n°",
            "œ",
            "ß",
            "e\u{301}",
            "\u{ad}",
            "\u{200b}",
            "\u{202e}",
            "\0",
            "\t",
            "\n",
            "日本",
            "🙂",
            "Ж",
            "½",
            "²",
            "1".repeat(40).leak(),
            "x".repeat(200).leak(),
        ];
        let mut seed = 42u64;
        let mut pick = |most: usize| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as usize % most
        };
        for round in 0..350 {
            let text: String = (0..1 + pick(12)).map(|_| pieces[pick(pieces.len())]).collect();
            let language = Language::ALL[round % Language::ALL.len()];
            let ends = word_ends(&text, language);
            assert_eq!(ends.len(), text.split(' ').count(), "{text:?}");
            assert!(ends.is_sorted(), "{text:?} {ends:?}");
            assert_eq!(ends.last(), Some(&spoken_form(&text, language).chars().count()), "{text:?}");
        }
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
    fn a_comparison_keeps_its_sign() {
        for (text, language, spoken) in [
            ("p<0,05", French, "P inférieur à zéro virgule zéro cinq."),
            ("p < 0,05", French, "P inférieur à zéro virgule zéro cinq."),
            ("(<5 ans)", French, "Inférieur à cinq ans."),
            ("P < .001", English, "P less than zero point zero zero one."),
            ("P = .03", English, "P equals zero point zero three."),
            ("aged >65 years", English, "Aged greater than sixty-five years."),
            ("p<0,05", Language::German, "P kleiner als null Komma null fünf."),
            ("p<0,05", Language::Spanish, "P menor que cero coma cero cinco."),
            ("> 65 anni", Language::Italian, "Maggiore di sessantacinque anni."),
            ("> 65 anos", Language::Portuguese, "Maior que sessenta e cinco anos."),
            ("> 65 jaar", Language::Dutch, "Groter dan vijfenzestig jaar."),
        ] {
            assert_eq!(spoken_form(text, language), spoken);
        }
        assert!(spoken_form("p <= 0,05", French).starts_with("P inférieur ou égal à"));
    }

    #[test]
    fn soft_hyphens_do_not_cut_a_word() {
        assert_eq!(spoken_form("extra\u{ad}ordinaire", French), "Extraordinaire.");
    }

    #[test]
    fn only_letters_that_the_model_knows_are_left() {
        let hard = "Ω ≈ 3,14 • 日本語 ✅ {x} [y] #tag @moi $a^2$ §4 ½ ™ «ok» a_b ẞ ł ñ 100% 5€ | t | Привет";
        for language in Language::ALL {
            let said = spoken_form(hard, language);
            let marks = if language == English { " .,!?'-:;\"" } else { " .,!?'-" };
            let known = |c: char| {
                c.is_ascii_alphabetic()
                    || marks.contains(c)
                    || c.to_lowercase().all(|small| language.accented_letters().contains(small))
            };
            assert!(said.chars().all(known), "{said}");
            assert_eq!(spoken_form("Привет, мир!", language), "");
            assert!(spoken_form("Yes… no", language).starts_with("Yes. no"));
        }
    }

    #[test]
    fn a_letter_of_another_language_keeps_its_sound() {
        for (text, language, spoken) in [
            ("Hors d'œuvre", English, "Hors d'oeuvre."),
            ("Œuvre de Łódź", English, "Oeuvre de Lódz."),
            ("Die Straße nach Málaga", Language::German, "Die Straße nach Malaga."),
            ("La Straße de Zoë", Language::Spanish, "La Strasse de Zoe."),
            ("L'œuvre de Škoda", French, "L'œuvre de Skoda."),
        ] {
            assert_eq!(spoken_form(text, language), spoken);
        }
    }

    #[test]
    fn a_unit_of_one_letter_is_read_as_a_word() {
        for (text, language, spoken) in [
            ("Il répond en 1,5 s environ.", French, "Il répond en un virgule cinq seconde environ."),
            ("It takes 1.5 s.", English, "It takes one point five seconds."),
            ("Tarda 1,5 s y mide 5 m.", Language::Spanish, "Tarda uno coma cinco segundos y mide cinco metros."),
            ("Es dauert 1,5 s.", Language::German, "Es dauert eins Komma fünf Sekunden."),
            ("Dura 1,5 s.", Language::Italian, "Dura uno virgola cinque secondi."),
            ("Demora 1,5 s.", Language::Portuguese, "Demora um vírgula cinco segundos."),
            ("Het duurt 1,5 s.", Language::Dutch, "Het duurt één komma vijf seconden."),
        ] {
            assert_eq!(spoken_form(text, language), spoken);
        }
    }

    #[test]
    fn titles_are_read_as_titles_in_every_language() {
        for (title, language, spoken) in [
            ("2.1 Métodos", Language::Spanish, "Dos punto uno, Métodos."),
            ("3. ERGEBNISSE", Language::German, "Drei, Ergebnisse."),
            ("IV. La fuga", Language::Italian, "Quattro, La fuga."),
            ("PARTE II – Os métodos", Language::Portuguese, "Parte dois, Os métodos."),
            ("HOOFDSTUK XII", Language::Dutch, "Hoofdstuk twaalf."),
        ] {
            assert_eq!(spoken_form(title, language), spoken);
        }
    }
}
