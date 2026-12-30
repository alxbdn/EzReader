use crate::language::Language;
use regex::{Captures, Regex};
use std::collections::HashMap;
use std::sync::LazyLock;

struct Name {
    one: &'static str,
    many: &'static str,
}

const LENGTHS: &[&str] = &["km", "m", "dm", "cm", "mm"];
const NOT_AFTER_A_BARE_NUMBER: &[&str] = &["s", "m", "t", "d", "V", "W", "U", "cal", "mi", "mo", "an"];
const NEVER_A_WORD: &str = "kg|mg|µg|mcg|km|cm|cl|dl|dL|ml|mL|µl|µL|kWh|kcal|mmHg|mmol|µmol";
const MAYBE_A_WORD: &str = "g|m|mm|l|L|s|h|min|U|UI|IU|mol";

static UNITS: LazyLock<HashMap<&str, Vec<Option<Name>>>> = LazyLock::new(|| {
    include_str!("units.txt")
        .lines()
        .map(|line| {
            let mut cells = line.split('|').map(str::trim);
            let sign = cells.next().unwrap_or_default();
            let names = cells.map(|cell| {
                let (one, many) = cell.split_once('/').unwrap_or((cell, cell));
                (cell != "-").then_some(Name { one, many })
            });
            (sign, names.collect())
        })
        .collect()
});

fn pattern(source: &str) -> Regex {
    let mut signs: Vec<&str> = UNITS.keys().copied().collect();
    signs.sort_by_key(|sign| std::cmp::Reverse(sign.len()));
    let source = source
        .replace("SIGN", &signs.join("|"))
        .replace("PER", r"/\s?(?:\d[\d.,]*\s?)?[\p{L}Ω]+[²³23]?")
        .replace("NEVER", NEVER_A_WORD)
        .replace("MAYBE", MAYBE_A_WORD)
        .replace("END", r"($|[^\p{L}\d'’/²³^])");
    Regex::new(&source).expect("valid pattern")
}

static WRITTEN_APART: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(mm|cm)\s?(Hg|H[2₂]O)\b"));
static MEASURE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(^|[^\w.,/$€£])(\d(?:[\d\s\u{a0}\u{202f}.,]*\d)?)(\s?)(SIGN)([²³23]?)((?:PER)*)END"));
static SHARE: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d{1,2})/(\d{1,2})\s?(SIGN)END"));
static PER: LazyLock<Regex> = LazyLock::new(|| pattern(r"/\s?(?:(\d[\d.,]*)\s?)?([\p{L}Ω]+)([²³23]?)"));
static PRICE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(\d\s?[€$£]|[€$£]\s?\d(?:[\d.,]*\d)?)\s?/\s?([\p{L}]+)([²³23]?)END"));
static TIMES: LazyLock<Regex> = LazyLock::new(|| pattern(r"(\d)\s?[x×]\s?/\s?(\p{L})"));
static RATE: LazyLock<Regex> = LazyLock::new(|| {
    pattern(concat!(
        r"(\d\s?\p{L}{3,})\s?/\s?",
        r"(j|jour|sem|semaine|mois|an|année|d|day|wk|week|mo|month|yr|year|h|heure|hour|min|minute|día|dia|semana|mes|mês|",
        r"año|ano|hora|Tag|Woche|Monat|Jahr|Stunde|giorno|settimana|mese|anno|ora|dag|week|maand|jaar|uur)END",
    ))
});
static ALONE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(^|[^\w/.-])(?:(\p{L}+|\d\s\p{L}+)(\s))?\b(NEVER)([²³]?)((?:PER)*)END"));
static AFTER_IN: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"\b([Ee]n|[Ii]n|[Ee]m|quelques)(\s)(MAYBE)([²³]?)((?:PER)*)END"));

fn name(sign: &str, plural: bool, language: Language) -> Option<&'static str> {
    let name = UNITS.get(sign)?.get(language as usize)?.as_ref()?;
    Some(if plural { name.many } else { name.one })
}

fn raised(sign: &str, power: &str, plural: bool, language: Language) -> Option<String> {
    let name = name(sign, plural, language)?;
    if sign == "s" && matches!(power, "²" | "2") {
        let squared = ["squared", "au carré", "al cuadrado", "zum Quadrat", "al quadrato", "ao quadrado", "kwadraat"];
        return Some(format!("{name} {}", language.pick(squared)));
    }
    let square = match power {
        "" => return Some(name.to_string()),
        "²" => true,
        "³" => false,
        _ if LENGTHS.contains(&sign) => power == "2",
        _ => return None,
    };
    let [squared, cubed] = match (language, plural) {
        (Language::English, _) => ["square", "cubic"],
        (Language::French, false) => ["carré", "cube"],
        (Language::French, true) => ["carrés", "cubes"],
        (Language::Spanish, false) => ["cuadrado", "cúbico"],
        (Language::Spanish, true) => ["cuadrados", "cúbicos"],
        (Language::German, _) => ["Quadrat", "Kubik"],
        (Language::Italian, false) => ["quadrato", "cubo"],
        (Language::Italian, true) => ["quadrati", "cubi"],
        (Language::Portuguese, false) => ["quadrado", "cúbico"],
        (Language::Portuguese, true) => ["quadrados", "cúbicos"],
        (Language::Dutch, _) => ["vierkante", "kubieke"],
    };
    let word = if square { squared } else { cubed };
    Some(match language {
        Language::German => format!("{word}{}", name.to_lowercase()),
        Language::English | Language::Dutch => format!("{word} {name}"),
        _ => format!("{name} {word}"),
    })
}

fn is_plural(number: &str, language: Language) -> bool {
    match language {
        Language::French => {
            let whole = number.split(',').next().unwrap_or_default();
            whole != "0" && whole != "1"
        }
        _ => number != "1",
    }
}

fn one(word: &str, power: &str, language: Language) -> Option<String> {
    let whole_word = || (power.is_empty() && word.chars().count() > 2).then(|| word.to_string());
    raised(word, power, false, language).or_else(whole_word)
}

fn per(thing: &str, language: Language) -> String {
    let word = language.pick(["per", "par", "por", "pro", "per", "por", "per"]);
    match (thing, language) {
        ("ora", Language::Italian) => "all'ora".into(),
        ("giorno", Language::Italian) => "al giorno".into(),
        _ => format!("{word} {thing}"),
    }
}

fn all_per(chain: &str, sign: &str, language: Language) -> Option<String> {
    let mut read = String::new();
    for part in PER.captures_iter(chain) {
        let (word, power) = (&part[2], &part[3]);
        match part.get(1).map(|number| number.as_str()) {
            None => read += &format!(" {}", per(&one(word, power, language)?, language)),
            Some(number) => {
                let name = raised(word, power, is_plural(number, language), language)?;
                if word == sign && number != "100" {
                    read += &format!(", {number} {name}");
                } else {
                    read += &format!(" {}", per(&format!("{number} {name}"), language));
                }
            }
        }
    }
    Some(read)
}

fn measure(c: &Captures, language: Language) -> Option<String> {
    let (number, space, sign) = (&c[2], &c[3], &c[4]);
    if space.is_empty() && NOT_AFTER_A_BARE_NUMBER.contains(&sign) && language != Language::French {
        return None;
    }
    if sign == "h" && language == Language::French && c[6].is_empty() {
        return None;
    }
    let first = raised(sign, &c[5], is_plural(number, language), language)?;
    Some(format!("{}{number} {first}{}{}", &c[1], all_per(&c[6], sign, language)?, &c[7]))
}

fn share(c: &Captures, language: Language) -> Option<String> {
    let name = name(&c[3], false, language)?;
    let half = &c[1] == "1" && &c[2] == "2";
    let read = match language {
        Language::French if half => {
            let feminine = ["h", "min", "mn", "s", "t", "càs", "càc", "cs"].contains(&&c[3]);
            format!("{} demi-{name}", if feminine { "une" } else { "un" })
        }
        Language::French if name.starts_with('h') => format!("{}/{} d'{name}", &c[1], &c[2]),
        Language::English => {
            let article = if name.starts_with(['a', 'e', 'i', 'o']) || name == "hour" { "an" } else { "a" };
            format!("{}/{} of {article} {name}", &c[1], &c[2])
        }
        _ => {
            let of = if half { "" } else { language.pick(["", "de ", "de ", "", "di ", "de ", ""]) };
            format!("{}/{} {of}{name}", &c[1], &c[2])
        }
    };
    Some(format!("{read}{}", &c[4]))
}

fn is_one(word: &str) -> bool {
    [
        "a", "one", "per", "each", "the", "un", "une", "le", "du", "par", "au", "chaque", "el", "por", "del", "al",
        "cada", "il", "um", "o", "do", "ao",
    ]
    .contains(&word.to_lowercase().as_str())
}

fn alone(c: &Captures, language: Language) -> Option<String> {
    let before = c.get(2).map_or("", |word| word.as_str());
    let space = c.get(3).map_or("", |space| space.as_str());
    let name = raised(&c[4], &c[5], !is_one(before), language)?;
    Some(format!("{}{before}{space}{name}{}{}", &c[1], all_per(&c[6], &c[4], language)?, &c[7]))
}

fn after_in(c: &Captures, language: Language) -> Option<String> {
    let name = raised(&c[3], &c[4], true, language)?;
    Some(format!("{}{}{name}{}{}", &c[1], &c[2], all_per(&c[5], &c[3], language)?, &c[6]))
}

type Reading = fn(&Captures, Language) -> Option<String>;

fn replaced(text: &str, pattern: &Regex, language: Language, reading: Reading) -> String {
    pattern.replace_all(text, |c: &Captures| reading(c, language).unwrap_or_else(|| c[0].to_string())).into_owned()
}

pub fn read_rates(text: &str, language: Language) -> String {
    let same_micro = text.replace('\u{3bc}', "\u{b5}");
    let joined = WRITTEN_APART.replace_all(&same_micro, |c: &Captures| format!("{}{}", &c[1], c[2].replace('₂', "2")));
    let priced = replaced(&joined, &PRICE, language, |c, language| {
        Some(format!("{} {}{}", &c[1], per(&one(&c[2], &c[3], language)?, language), &c[4]))
    });
    let times = language.pick(["times", "fois", "veces", "mal", "volte", "vezes", "keer"]);
    let counted = TIMES.replace_all(&priced, |c: &Captures| format!("{} {times}/{}", &c[1], &c[2]));
    replaced(&counted, &RATE, language, |c, language| {
        Some(format!("{} {}{}", &c[1], per(&one(&c[2], "", language)?, language), &c[3]))
    })
}

pub fn read_units(text: &str, language: Language) -> String {
    let shared = replaced(text, &SHARE, language, share);
    let measured = replaced(&shared, &MEASURE, language, measure);
    let measured = replaced(&measured, &MEASURE, language, measure);
    let named = replaced(&measured, &AFTER_IN, language, after_in);
    replaced(&named, &ALONE, language, alone)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::spoken_form;
    use Language::{Dutch, English, French, German, Italian, Portuguese, Spanish};

    #[test]
    fn every_unit_has_seven_cells_and_its_own_sign() {
        let lines = include_str!("units.txt").lines();
        assert_eq!(lines.clone().count(), UNITS.len());
        for line in lines {
            assert_eq!(line.split('|').count(), 8, "{line}");
        }
    }

    #[test]
    fn units_are_read_in_full() {
        for (text, language, read) in [
            ("à 5 km, puis 1 km.", French, "à 5 kilomètres, puis 1 kilomètre."),
            ("90 km/h", French, "90 kilomètres par heure"),
            ("100 m² et 3 m³", French, "100 mètres carrés et 3 mètres cubes"),
            ("20 m2 et 1 cm3", French, "20 mètres carrés et 1 centimètre cube"),
            ("250 g, 20 cl", French, "250 grammes, 20 centilitres"),
            ("80kg 500g", French, "80 kilos 500 grammes"),
            ("1,80 m", French, "1,80 mètre"),
            ("5 mg/kg/j pendant 7 j", French, "5 milligrammes par kilo par jour pendant 7 jours"),
            ("12 g/dL, 5 mmol/L", French, "12 grammes par décilitre, 5 millimoles par litre"),
            ("10 mg/24 h", French, "10 milligrammes par 24 heures"),
            ("10 mg/comprimé", French, "10 milligrammes par comprimé"),
            ("160 mg/12,5 mg", French, "160 milligrammes, 12,5 milligrammes"),
            ("IMC de 25 kg/m2", French, "IMC de 25 kilos par mètre carré"),
            ("10 mg/ml", English, "10 milligrams per milliliter"),
            ("60 mph and 6 ft", English, "60 miles per hour and 6 feet"),
            ("1 kg", English, "1 kilogram"),
            ("9.8 m/s2", English, "9.8 meters per second squared"),
        ] {
            assert_eq!(read_units(text, language), read);
        }
    }

    #[test]
    fn a_microgram_is_never_read_as_a_gram() {
        for (language, spoken) in [
            (English, "Ten micrograms."),
            (French, "Dix microgrammes."),
            (Spanish, "Diez microgramos."),
            (German, "Zehn Mikrogramm."),
            (Italian, "Dieci microgrammi."),
            (Portuguese, "Dez microgramas."),
            (Dutch, "Tien microgram."),
        ] {
            for text in ["10 \u{b5}g", "10 \u{3bc}g", "10\u{b5}g", "10 mcg"] {
                assert_eq!(spoken_form(text, language), spoken, "{text}");
            }
        }
    }

    #[test]
    fn a_unit_without_a_number_is_read_in_full() {
        for (text, language, read) in [
            ("Le poids en kg et la dose en g.", French, "Le poids en kilos et la dose en grammes."),
            ("Poids (kg) : 70", French, "Poids (kilos) : 70"),
            ("un kg de pommes", French, "un kilo de pommes"),
            ("quelques g de sel", French, "quelques grammes de sel"),
            ("la vitesse en km/h", French, "la vitesse en kilomètres par heure"),
            ("weight in kg", English, "weight in kilograms"),
        ] {
            assert_eq!(read_units(text, language), read);
        }
    }

    #[test]
    fn a_price_or_a_count_per_something_keeps_its_amount() {
        for (text, language, read) in [
            ("5 €/kg et 50 €/mois", French, "5 € par kilo et 50 € par mois"),
            ("3 fois/j, 2x/jour", French, "3 fois par jour, 2 fois par jour"),
            ("$20/month, 3 times/day", English, "$20 per month, 3 times per day"),
            ("120 mm Hg", English, "120 mmHg"),
        ] {
            assert_eq!(read_rates(text, language), read);
        }
        assert_eq!(spoken_form("5 €/kg", German), "Fünf Euro pro Kilo.");
        assert_eq!(spoken_form("3 volte/giorno", Italian), "Tre volte al giorno.");
    }

    #[test]
    fn a_share_of_a_unit_is_read_as_a_person_says_it() {
        for (text, language, spoken) in [
            ("1/2 l de lait et 3/4 h", French, "Un demi-litre de lait et trois quarts d'heure."),
            ("1/2 h, 1/4 l", French, "Une demi-heure, un quart de litre."),
            ("3/4 lb", English, "Three quarters of a pound."),
            ("1/2 kg", Spanish, "Un medio kilo."),
            ("3/4 l", German, "Drei Viertel Liter."),
        ] {
            assert_eq!(spoken_form(text, language), spoken);
        }
    }

    #[test]
    fn letters_that_are_not_units_stay() {
        for (text, language) in [
            ("the 1980s", English),
            ("5 min’s", English),
            ("3 garçons", French),
            ("Il a 2 mains", French),
            ("A4 g", French),
            ("le point g", French),
            ("la 3G et la 5G", French),
            ("jour/nuit", French),
        ] {
            assert_eq!(read_units(&read_rates(text, language), language), text);
        }
    }
}
