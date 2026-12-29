use crate::language::Language;
use crate::numbers::{ordinal, ordinal_feminine};
use regex::{Captures, Regex};
use std::sync::LazyLock;

const DIGITS: [(u64, &str); 13] = [
    (1000, "M"),
    (900, "CM"),
    (500, "D"),
    (400, "CD"),
    (100, "C"),
    (90, "XC"),
    (50, "L"),
    (40, "XL"),
    (10, "X"),
    (9, "IX"),
    (5, "V"),
    (4, "IV"),
    (1, "I"),
];

const LONGEST_TITLE_WORDS: usize = 14;
const YEARS: std::ops::RangeInclusive<u64> = 1400..=2100;

const NAMES: &str = "Albert|Alexander|Alexandre|Alphonse|Benedict|Benoît|Boniface|Carlos|Catherine|Charles|Christian|\
Clement|Clément|Constantine|Constantin|Edward|Édouard|Edouard|Elizabeth|Élisabeth|Elisabeth|Ferdinand|Francis|François|\
Frederick|Frédéric|Frederic|George|Georges|Gregory|Grégoire|Guillaume|Gustav|Gustave|Harald|Henri|Henry|Innocent|Isabella|\
Isabelle|Ivan|Jacques|James|Jean|John|Joseph|Juan|Jules|Julius|Leo|Léon|Leopold|Léopold|Louis|Margaret|Mary|Marie|Napoleon|\
Napoléon|Nicholas|Nicolas|Otto|Othon|Paul|Peter|Philip|Philippe|Pie|Pierre|Pius|Ramesses|Ramses|Ramsès|Richard|Robert|Sixtus|\
Sixte|Umberto|Urban|Urbain|Victor|Wilhelm|William|Felipe|Alfonso|Fernando|Isabel|Enrique|Pío|Pablo|Sancho|Emanuele|Pio|\
Paolo|Luigi|Carlo|Enrico|Leone|Giovanni|João|Pedro|Luís|Manuel|Afonso|Friedrich|Ludwig|Heinrich|Karl|Franz|Leopold|Willem|Karel|\
Filips|Paulus|Johannes";

const PARTS_FR: &str = "actes?|annexes?|appendices?|articles?|cahiers?|chants?|chapitres?|classes?|épisodes?|étapes?|figures?|\
groupes?|leçons?|livres?|niveaux?|parties?|phases?|planches?|saisons?|scènes?|sections?|tableaux?|titres?|tomes?|types?|volumes?";
const PARTS_EN: &str = "acts?|appendix|appendices|articles?|books?|cantos?|chapters?|class|episodes?|exhibits?|figures?|grades?|\
groups?|lessons?|levels?|parts?|phases?|plates?|scenes?|seasons?|sections?|stages?|steps?|tables?|titles?|types?|units?|volumes?|wars?";

const PARTS_ES: &str =
    "actos?|anexos?|artículos?|capítulos?|clases?|escenas?|fases?|grupos?|libros?|niveles?|partes?|secciones|\
sección|siglos?|temas?|tipos?|títulos?|tomos?|volúmenes|volumen";
const PARTS_DE: &str =
    "abschnitt|akt|anhang|artikel|band|bände|buch|gruppe|kapitel|klasse|phase|stufe|szene|teil|typ|weltkrieg";
const PARTS_IT: &str =
    "allegato|allegati|articolo|articoli|atto|atti|capitolo|capitoli|classe|fase|gruppo|libro|libri|livello|\
parte|parti|scena|secoli|secolo|sezione|sezioni|tipo|titolo|tomo|tomi|volume|volumi";
const PARTS_PT: &str =
    "anexos?|artigos?|atos?|capítulos?|cenas?|classes?|fases?|grupos?|livros?|nível|partes?|seções|seção|séculos?|\
tipos?|títulos?|tomos?|volumes?";
const PARTS_NL: &str = "afdeling|akte|artikel|band|bijlage|boek|deel|fase|groep|hoofdstuk|klasse|scène|type";

static ORDINAL: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b([IVX]+)(er|re|ère|e|è|ème|eme|ième)\b"));
static CENTURY: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"\b([IVX]+|\d{1,2})(?:\s(?:e|è|ème|eme)|\s?(?:E|È|ÈME|EME))\s+(?i:(si[èe]cles?))\b"));
static PARTS: LazyLock<[Regex; 7]> =
    LazyLock::new(|| [PARTS_EN, PARTS_FR, PARTS_ES, PARTS_DE, PARTS_IT, PARTS_PT, PARTS_NL].map(part));
static ITALIAN_CENTURY: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b([IVX]+)\s(secolo|sec\.|Congresso|Olimpiade)"));
static GERMAN_RANK: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b([IVX]+)\.\s(Weltkrieg\w*|Jahrhundert\w*|Akt)\b"));
static TITLE_NUMBER: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"^\(?([IVXLC]+)((?:\.\d{1,3})*)(\)?[.):]?\s+[–—-]?\s*|\s*[.):]?\s*$)"));
static NAME: LazyLock<Regex> = LazyLock::new(|| pattern(&format!(r"\b({NAMES})\s([IVX]+)\b(\.\s\p{{Ll}})?")));
static SERIES: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(\p{Lu}[\p{L}'’-]*\p{Ll}|\p{Lu}{4,})\s([IVX]{2,}|[LX]{1,3}[IVX]{2,})\b"));
static YEAR: LazyLock<Regex> = LazyLock::new(|| pattern(r"\bM[MDCLXVI]{3,}\b"));

fn pattern(source: &str) -> Regex {
    Regex::new(source).expect("valid pattern")
}

fn part(words: &str) -> Regex {
    let number = r"(?:[IVX]+|[LXC]+[IVX]+)";
    pattern(&format!(
        r"\b((?i:{words})\s)({number}(?:\s?[–—-]\s?{number}|,\s{number}|\s(?:et|à|ou|and|to|or|ET|AND|y|a|o|e|und|bis|en|tot|Y|E|UND|EN)\s{number})*)\b"
    ))
}

pub fn value(numeral: &str) -> Option<u64> {
    let mut rest = numeral;
    let mut total = 0;
    for (worth, sign) in DIGITS {
        while let Some(shorter) = rest.strip_prefix(sign) {
            total += worth;
            rest = shorter;
        }
    }
    (rest.is_empty() && total > 0 && written(total) == numeral).then_some(total)
}

fn written(mut number: u64) -> String {
    let mut out = String::new();
    for (worth, sign) in DIGITS {
        while number >= worth {
            out.push_str(sign);
            number -= worth;
        }
    }
    out
}

fn in_digits(numeral: &str) -> String {
    value(numeral).map_or_else(|| numeral.to_string(), |number| number.to_string())
}

pub fn read_numerals(text: &str, language: Language) -> String {
    if !text.contains(['I', 'V', 'X', 'L', 'C', 'M']) {
        return text.to_string();
    }
    let ordinals = match language {
        Language::French => read_ordinals(text),
        Language::Italian => ITALIAN_CENTURY
            .replace_all(text, |c: &Captures| {
                let read = value(&c[1]).map_or_else(|| c[1].to_string(), |number| ordinal(number, language));
                format!("{read} {}", c[2].replace("sec.", "secolo"))
            })
            .into_owned(),
        Language::German => {
            GERMAN_RANK.replace_all(text, |c: &Captures| format!("{}. {}", in_digits(&c[1]), &c[2])).into_owned()
        }
        _ => text.to_string(),
    };
    let parts = read_parts(&ordinals, language);
    let titled = read_title_number(&parts);
    let named = NAME.replace_all(&titled, |c: &Captures| read_reign(c, &titled, language));
    let series = SERIES.replace_all(&named, |c: &Captures| format!("{} {}", &c[1], in_digits(&c[2])));
    YEAR.replace_all(&series, |c: &Captures| match value(&c[0]) {
        Some(year) if YEARS.contains(&year) => year.to_string(),
        _ => c[0].to_string(),
    })
    .into_owned()
}

fn read_ordinals(text: &str) -> String {
    let centuries = CENTURY.replace_all(text, |c: &Captures| match value(&c[1]).or_else(|| c[1].parse().ok()) {
        Some(number) => format!("{} {}", ordinal(number, Language::French), c[2].to_lowercase()),
        None => c[0].to_string(),
    });
    ORDINAL
        .replace_all(&centuries, |c: &Captures| match (value(&c[1]), &c[2]) {
            (Some(1), "er") => "premier".to_string(),
            (Some(1), "re" | "ère") => ordinal_feminine(1, Language::French),
            (Some(number), "e" | "è" | "ème" | "eme" | "ième") => ordinal(number, Language::French),
            _ => c[0].to_string(),
        })
        .into_owned()
}

fn read_parts(text: &str, language: Language) -> String {
    PARTS[language as usize]
        .replace_all(text, |c: &Captures| {
            let after = &text[c.get(0).map_or(text.len(), |all| all.end())..];
            let pronoun = language == Language::English && &c[2] == "I" && reads_as_pronoun(&c[1], after);
            if pronoun {
                return c[0].to_string();
            }
            let numbers = Regex::new("[IVXLC]+").expect("valid pattern");
            format!("{}{}", &c[1], numbers.replace_all(&c[2], |n: &Captures| in_digits(&n[0])))
        })
        .into_owned()
}

fn reads_as_pronoun(before: &str, after: &str) -> bool {
    let next = after.trim_start().split(|c: char| !c.is_alphabetic()).next().unwrap_or_default();
    let glued = after.starts_with(['\'', '’']);
    let goes_on = after.starts_with(' ') && next.starts_with(char::is_lowercase);
    glued
        || goes_on
            && before.starts_with(char::is_lowercase)
            && !matches!(next, "of" | "and" | "to" | "or" | "in" | "is" | "was")
}

fn read_title_number(text: &str) -> String {
    let Some(found) = TITLE_NUMBER.captures(text) else { return text.to_string() };
    let (numeral, decimals, mark) = (&found[1], &found[2], &found[3]);
    let rest = &text[found[0].len()..];
    let sure = numeral.len() > 1 || !decimals.is_empty();
    let marked = mark.contains(['.', ')', ':', '–', '—', '-']);
    let title = rest.split_whitespace().count() <= LONGEST_TITLE_WORDS && !rest.trim_end().ends_with(['.', ',', ';']);
    let capital = rest.starts_with(|c: char| c.is_uppercase() || "«“\"'‘".contains(c));
    let numbers = numeral.chars().all(|c| "IVX".contains(c)) || numeral.len() > 2;
    let reads = if rest.is_empty() { numbers } else { numbers && title && capital && (marked || sure) };
    match value(numeral).filter(|_| reads) {
        Some(number) if rest.is_empty() => format!("{number}{decimals}"),
        Some(number) => format!("{number}{decimals}, {rest}"),
        None => text.to_string(),
    }
}

fn with_capital(word: &str) -> String {
    let mut letters = word.chars();
    letters.next().map_or_else(String::new, |first| first.to_uppercase().chain(letters).collect())
}

fn tail<'a>(c: &'a Captures) -> &'a str {
    c.get(3).map_or("", |rest| rest.as_str().trim_start_matches('.'))
}

fn read_reign(c: &Captures, text: &str, language: Language) -> String {
    let Some(number) = value(&c[2]) else { return c[0].to_string() };
    let after = &text[c.get(0).map_or(text.len(), |all| all.end())..];
    if &c[2] == "I" && (after.starts_with(['\'', '’', '.']) || reads_as_pronoun("a", after)) {
        return c[0].to_string();
    }
    match language {
        Language::French if number == 1 => format!("{} premier", &c[1]),
        Language::French => format!("{} {number}", &c[1]),
        Language::English => {
            format!("{} the {}{}", &c[1], ordinal(number, language), c.get(3).map_or("", |m| m.as_str()))
        }
        Language::German => format!("{} der {}{}", &c[1], with_capital(&ordinal(number, language)), tail(c)),
        Language::Dutch => format!("{} de {}{}", &c[1], with_capital(&ordinal(number, language)), tail(c)),
        Language::Spanish | Language::Portuguese if number > 10 => format!("{} {number}{}", &c[1], tail(c)),
        _ => format!("{} {}{}", &c[1], ordinal(number, language), tail(c)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French};

    #[test]
    fn numerals_have_a_value_only_when_they_are_well_written() {
        for (numeral, number) in [("I", 1), ("IV", 4), ("XIX", 19), ("XLII", 42), ("MCMXCIV", 1994)] {
            assert_eq!(value(numeral), Some(number), "{numeral}");
        }
        for numeral in ["", "IIII", "IC", "VX", "MIXI"] {
            assert_eq!(value(numeral), None, "{numeral}");
        }
    }

    #[test]
    fn french_numerals_are_read() {
        for (text, read) in [
            ("CHAPITRE IV", "CHAPITRE 4"),
            ("Chapitre XII : La fuite", "Chapitre 12 : La fuite"),
            ("Chapitres II et III", "Chapitres 2 et 3"),
            ("Acte V, scène 2", "Acte 5, scène 2"),
            ("IV. La fuite", "4, La fuite"),
            ("I. Contexte", "1, Contexte"),
            ("II – Les méthodes", "2, Les méthodes"),
            ("IV.2 Résultats", "4.2, Résultats"),
            ("IV", "4"),
            ("Louis XIV et François Ier", "Louis 14 et François premier"),
            ("Henri V et Charles X", "Henri 5 et Charles 10"),
            ("les XVIIe et XVIIIe siècles", "les dix-septième et dix-huitième siècles"),
            ("le XIX e siècle", "le dix-neuvième siècle"),
            ("AU XXE SIÈCLE", "AU vingtième siècle"),
            ("la Ire République", "la première République"),
            ("MCMXCIV", "1994"),
        ] {
            assert_eq!(read_numerals(text, French), read);
        }
    }

    #[test]
    fn english_numerals_are_read() {
        for (text, read) in [
            ("CHAPTER IV", "CHAPTER 4"),
            ("Part I", "Part 1"),
            ("Part I of the book", "Part 1 of the book"),
            ("Louis XIV and Henry VIII", "Louis the fourteenth and Henry the eighth"),
            ("Elizabeth I was queen.", "Elizabeth the first was queen."),
            ("World War II", "World War 2"),
            ("Rocky III", "Rocky 3"),
            ("I. Background", "1, Background"),
        ] {
            assert_eq!(read_numerals(text, English), read);
        }
    }

    #[test]
    fn letters_that_are_not_numbers_stay() {
        for text in [
            "I am here.",
            "the part I played",
            "Paul I think so",
            "a book I'd read",
            "vitamin C, plan B",
            "Section C",
            "C. Results",
            "Malcolm X",
            "The CD and the DVD",
            "V. Hugo wrote it.",
            "MIX and match",
            "I",
        ] {
            let read = read_numerals(text, English);
            if text == "I" {
                assert_eq!(read, "1");
            } else {
                assert_eq!(read, text);
            }
        }
    }
}
