use crate::language::Language;

const LONGEST_NUMBER: usize = 12;

const EN_SMALL: [&str; 20] = [
    "zero",
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
    "nine",
    "ten",
    "eleven",
    "twelve",
    "thirteen",
    "fourteen",
    "fifteen",
    "sixteen",
    "seventeen",
    "eighteen",
    "nineteen",
];
const EN_TENS: [&str; 10] = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];

const FR_SMALL: [&str; 20] = [
    "zéro", "un", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze", "treize",
    "quatorze", "quinze", "seize", "dix-sept", "dix-huit", "dix-neuf",
];
const FR_TENS: [&str; 10] =
    ["", "", "vingt", "trente", "quarante", "cinquante", "soixante", "soixante", "quatre-vingt", "quatre-vingt"];

const ES_SMALL: [&str; 30] = [
    "cero",
    "uno",
    "dos",
    "tres",
    "cuatro",
    "cinco",
    "seis",
    "siete",
    "ocho",
    "nueve",
    "diez",
    "once",
    "doce",
    "trece",
    "catorce",
    "quince",
    "dieciséis",
    "diecisiete",
    "dieciocho",
    "diecinueve",
    "veinte",
    "veintiuno",
    "veintidós",
    "veintitrés",
    "veinticuatro",
    "veinticinco",
    "veintiséis",
    "veintisiete",
    "veintiocho",
    "veintinueve",
];
const ES_TENS: [&str; 10] =
    ["", "", "veinte", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
const ES_HUNDREDS: [&str; 10] = [
    "",
    "ciento",
    "doscientos",
    "trescientos",
    "cuatrocientos",
    "quinientos",
    "seiscientos",
    "setecientos",
    "ochocientos",
    "novecientos",
];

pub fn in_words(number: u64, language: Language) -> String {
    match language {
        Language::English => english(number),
        Language::French => french(number, true),
        Language::Spanish => spanish(number),
    }
}

fn scaled(number: u64, unit: u64, name: impl Fn(u64) -> String, rest: impl Fn(u64) -> String) -> String {
    let head = name(number / unit);
    match number % unit {
        0 => head,
        remainder => format!("{head} {}", rest(remainder)),
    }
}

fn english(n: u64) -> String {
    match n {
        0..=19 => EN_SMALL[n as usize].to_string(),
        20..=99 => {
            let tens = EN_TENS[(n / 10) as usize];
            match n % 10 {
                0 => tens.to_string(),
                unit => format!("{tens}-{}", EN_SMALL[unit as usize]),
            }
        }
        100..=999 => scaled(n, 100, |h| format!("{} hundred", english(h)), english),
        1_000..=999_999 => scaled(n, 1_000, |k| format!("{} thousand", english(k)), english),
        1_000_000..=999_999_999 => scaled(n, 1_000_000, |m| format!("{} million", english(m)), english),
        _ => scaled(n, 1_000_000_000, |b| format!("{} billion", english(b)), english),
    }
}

fn french(n: u64, last: bool) -> String {
    let plural = |count: u64, name: &str| {
        let s = if count > 1 { "s" } else { "" };
        format!("{} {name}{s}", french(count, true))
    };
    match n {
        0..=19 => FR_SMALL[n as usize].to_string(),
        80 if last => "quatre-vingts".to_string(),
        20..=99 => {
            let ten = n / 10;
            let base = if ten == 7 || ten == 9 { 10 } else { 0 };
            let tens = FR_TENS[ten as usize];
            match n % 10 + base {
                0 => tens.to_string(),
                unit @ (1 | 11) if ten < 8 => format!("{tens} et {}", FR_SMALL[unit as usize]),
                unit => format!("{tens}-{}", FR_SMALL[unit as usize]),
            }
        }
        100..=999 => {
            let hundreds = n / 100;
            let prefix = if hundreds == 1 { String::new() } else { format!("{} ", FR_SMALL[hundreds as usize]) };
            match n % 100 {
                0 if hundreds > 1 && last => format!("{prefix}cents"),
                0 => format!("{prefix}cent"),
                rest => format!("{prefix}cent {}", french(rest, last)),
            }
        }
        1_000..=999_999 => scaled(
            n,
            1_000,
            |k| if k == 1 { "mille".to_string() } else { format!("{} mille", french(k, false)) },
            |r| french(r, last),
        ),
        1_000_000..=999_999_999 => scaled(n, 1_000_000, |m| plural(m, "million"), |r| french(r, last)),
        _ => scaled(n, 1_000_000_000, |b| plural(b, "milliard"), |r| french(r, last)),
    }
}

fn spanish_before_noun(n: u64) -> String {
    let words = spanish(n);
    if let Some(stem) = words.strip_suffix("veintiuno") {
        return format!("{stem}veintiún");
    }
    match words.strip_suffix("uno") {
        Some(stem) => format!("{stem}un"),
        None => words,
    }
}

fn spanish(n: u64) -> String {
    match n {
        0..=29 => ES_SMALL[n as usize].to_string(),
        30..=99 => {
            let tens = ES_TENS[(n / 10) as usize];
            match n % 10 {
                0 => tens.to_string(),
                unit => format!("{tens} y {}", ES_SMALL[unit as usize]),
            }
        }
        100 => "cien".to_string(),
        101..=999 => scaled(n, 100, |h| ES_HUNDREDS[h as usize].to_string(), spanish),
        1_000..=999_999 => scaled(
            n,
            1_000,
            |k| if k == 1 { "mil".to_string() } else { format!("{} mil", spanish_before_noun(k)) },
            spanish,
        ),
        _ => scaled(
            n,
            1_000_000,
            |m| if m == 1 { "un millón".to_string() } else { format!("{} millones", spanish_before_noun(m)) },
            spanish,
        ),
    }
}

fn digits_in_words(digits: &str, language: Language) -> String {
    let readable = digits.len() <= LONGEST_NUMBER && (digits.len() == 1 || !digits.starts_with('0'));
    if let (true, Ok(number)) = (readable, digits.parse()) {
        return in_words(number, language);
    }
    one_by_one(digits, language)
}

fn one_by_one(digits: &str, language: Language) -> String {
    digits.chars().filter_map(|c| c.to_digit(10)).map(|d| in_words(d.into(), language)).collect::<Vec<_>>().join(" ")
}

fn separator_word(separator: char, language: Language) -> Option<&'static str> {
    match (separator, language) {
        ('.', Language::English) => Some("point"),
        (',', Language::French) => Some("virgule"),
        ('.', Language::French) => Some("point"),
        (',', Language::Spanish) => Some("coma"),
        ('.', Language::Spanish) => Some("punto"),
        _ => None,
    }
}

fn agree_with_noun(number: u64, noun: &str, words: String, language: Language) -> String {
    let ends_in_one = number % 10 == 1 && number % 100 != 11;
    let is_word = noun.chars().next().is_some_and(char::is_alphabetic);
    if language != Language::Spanish || !ends_in_one || !is_word || noun.chars().count() < 3 {
        return words;
    }
    if noun.ends_with('a') || noun.ends_with("as") {
        return words.strip_suffix('o').map_or(words.clone(), |stem| format!("{stem}a"));
    }
    if noun.ends_with('o') || noun.ends_with("os") {
        return spanish_before_noun(number);
    }
    words
}

pub fn spell_digits(text: &str, language: Language) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        if !chars[i].is_ascii_digit() {
            out.push(chars[i]);
            i += 1;
            continue;
        }
        if out.chars().next_back().is_some_and(char::is_alphabetic) {
            out.push(' ');
        }
        let mut parts = 0;
        loop {
            let end = chars[i..].iter().position(|c| !c.is_ascii_digit()).map_or(chars.len(), |n| i + n);
            let digits: String = chars[i..end].iter().collect();
            let mut words = if parts > 0 && language == Language::English {
                one_by_one(&digits, language)
            } else {
                digits_in_words(&digits, language)
            };
            if parts == 0 {
                let noun: String = match chars.get(end) {
                    Some(' ') => chars[end + 1..].iter().take_while(|c| c.is_alphabetic()).collect(),
                    _ => String::new(),
                };
                if let Ok(number) = digits.parse::<u64>() {
                    words = agree_with_noun(number, &noun, words, language);
                }
            }
            out.push_str(&words);
            parts += 1;
            i = end;
            let followed_by_digit = chars.get(end + 1).is_some_and(char::is_ascii_digit);
            match chars.get(end).and_then(|&c| separator_word(c, language)) {
                Some(word) if followed_by_digit => {
                    out.push(' ');
                    out.push_str(word);
                    out.push(' ');
                    i += 1;
                }
                _ => break,
            }
        }
        if chars.get(i).is_some_and(|c| c.is_alphabetic()) {
            out.push(' ');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French, Spanish};

    #[test]
    fn french_numbers_follow_the_written_rules() {
        let cases = [
            (0, "zéro"),
            (21, "vingt et un"),
            (22, "vingt-deux"),
            (70, "soixante-dix"),
            (71, "soixante et onze"),
            (77, "soixante-dix-sept"),
            (80, "quatre-vingts"),
            (81, "quatre-vingt-un"),
            (91, "quatre-vingt-onze"),
            (100, "cent"),
            (200, "deux cents"),
            (201, "deux cent un"),
            (1_000, "mille"),
            (1_984, "mille neuf cent quatre-vingt-quatre"),
            (80_000, "quatre-vingt mille"),
            (200_000, "deux cent mille"),
            (2_000_000, "deux millions"),
            (1_000_000_000, "un milliard"),
        ];
        for (number, words) in cases {
            assert_eq!(in_words(number, French), words, "{number}");
        }
    }

    #[test]
    fn spanish_numbers_follow_the_written_rules() {
        let cases = [
            (16, "dieciséis"),
            (21, "veintiuno"),
            (31, "treinta y uno"),
            (100, "cien"),
            (101, "ciento uno"),
            (555, "quinientos cincuenta y cinco"),
            (1_000, "mil"),
            (1_999, "mil novecientos noventa y nueve"),
            (21_000, "veintiún mil"),
            (31_000, "treinta y un mil"),
            (1_000_000, "un millón"),
            (2_500_000, "dos millones quinientos mil"),
        ];
        for (number, words) in cases {
            assert_eq!(in_words(number, Spanish), words, "{number}");
        }
    }

    #[test]
    fn english_numbers_follow_the_written_rules() {
        let cases = [
            (13, "thirteen"),
            (42, "forty-two"),
            (100, "one hundred"),
            (1_984, "one thousand nine hundred eighty-four"),
            (3_000_000, "three million"),
        ];
        for (number, words) in cases {
            assert_eq!(in_words(number, English), words, "{number}");
        }
    }

    #[test]
    fn no_digit_is_left_for_the_model_to_guess() {
        let cases = [
            ("en 1984, page 12.", French, "en mille neuf cent quatre-vingt-quatre, page douze."),
            ("3,5 et 2.1", French, "trois virgule cinq et deux point un"),
            ("agent 007", French, "agent zéro zéro sept"),
            ("A4", French, "A quatre"),
            ("1 página y 21 libros", Spanish, "una página y veintiún libros"),
            ("3.14", English, "three point one four"),
            ("1, 2, 3", English, "one, two, three"),
        ];
        for (text, language, spelled) in cases {
            assert_eq!(spell_digits(text, language), spelled, "{text}");
        }
    }

    #[test]
    fn a_number_too_long_to_say_is_read_digit_by_digit() {
        assert_eq!(spell_digits("1234567890123", English).split(' ').count(), 13);
    }
}
