use crate::language::Language;

type Names = [&'static str; 20];

const ES: [&str; 30] = [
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
    ["", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa"];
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
const PT: Names = [
    "zero",
    "um",
    "dois",
    "três",
    "quatro",
    "cinco",
    "seis",
    "sete",
    "oito",
    "nove",
    "dez",
    "onze",
    "doze",
    "treze",
    "quatorze",
    "quinze",
    "dezesseis",
    "dezessete",
    "dezoito",
    "dezenove",
];
const PT_TENS: [&str; 10] =
    ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const PT_HUNDREDS: [&str; 10] = [
    "",
    "cento",
    "duzentos",
    "trezentos",
    "quatrocentos",
    "quinhentos",
    "seiscentos",
    "setecentos",
    "oitocentos",
    "novecentos",
];
const IT: Names = [
    "zero",
    "uno",
    "due",
    "tre",
    "quattro",
    "cinque",
    "sei",
    "sette",
    "otto",
    "nove",
    "dieci",
    "undici",
    "dodici",
    "tredici",
    "quattordici",
    "quindici",
    "sedici",
    "diciassette",
    "diciotto",
    "diciannove",
];
const IT_TENS: [&str; 10] =
    ["", "", "venti", "trenta", "quaranta", "cinquanta", "sessanta", "settanta", "ottanta", "novanta"];
const DE: Names = [
    "null",
    "eins",
    "zwei",
    "drei",
    "vier",
    "fünf",
    "sechs",
    "sieben",
    "acht",
    "neun",
    "zehn",
    "elf",
    "zwölf",
    "dreizehn",
    "vierzehn",
    "fünfzehn",
    "sechzehn",
    "siebzehn",
    "achtzehn",
    "neunzehn",
];
const DE_TENS: [&str; 10] =
    ["", "", "zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];
const NL: Names = [
    "nul",
    "één",
    "twee",
    "drie",
    "vier",
    "vijf",
    "zes",
    "zeven",
    "acht",
    "negen",
    "tien",
    "elf",
    "twaalf",
    "dertien",
    "veertien",
    "vijftien",
    "zestien",
    "zeventien",
    "achttien",
    "negentien",
];
const NL_TENS: [&str; 10] =
    ["", "", "twintig", "dertig", "veertig", "vijftig", "zestig", "zeventig", "tachtig", "negentig"];

const THOUSAND: u64 = 1_000;
const MILLION: u64 = 1_000_000;
const BILLION: u64 = 1_000_000_000;

pub fn count(n: u64, language: Language) -> String {
    match language {
        Language::Spanish => spanish(n),
        Language::Portuguese => portuguese(n),
        Language::Italian => italian(n),
        Language::German => german(n),
        Language::Dutch => dutch(n),
        Language::English | Language::French => crate::numbers::in_words(n, language),
    }
}

fn joined(head: String, rest: u64, link: &str, words: impl Fn(u64) -> String) -> String {
    if rest == 0 {
        head
    } else {
        format!("{head}{link}{}", words(rest))
    }
}

pub fn spanish_before_a_name(words: &str) -> String {
    match words.strip_suffix("veintiuno") {
        Some(start) => format!("{start}veintiún"),
        None => words.strip_suffix("uno").map_or_else(|| words.to_string(), |start| format!("{start}un")),
    }
}

fn spanish(n: u64) -> String {
    match n {
        0..=29 => ES[n as usize].to_string(),
        30..=99 => joined(ES_TENS[(n / 10) as usize].to_string(), n % 10, " y ", spanish),
        100 => "cien".to_string(),
        101..=999 => joined(ES_HUNDREDS[(n / 100) as usize].to_string(), n % 100, " ", spanish),
        1_000..1_000_000 => {
            let head = match n / THOUSAND {
                1 => "mil".to_string(),
                many => format!("{} mil", spanish_before_a_name(&spanish(many))),
            };
            joined(head, n % THOUSAND, " ", spanish)
        }
        _ => {
            let head = match n / MILLION {
                1 => "un millón".to_string(),
                many => format!("{} millones", spanish_before_a_name(&spanish(many))),
            };
            joined(head, n % MILLION, " ", spanish)
        }
    }
}

fn portuguese(n: u64) -> String {
    let link = |rest: u64| if rest < 100 || rest < THOUSAND && rest.is_multiple_of(100) { " e " } else { " " };
    let large = |unit: u64, one: &str, several: &str| {
        let head = match n / unit {
            1 => format!("um {one}"),
            many => format!("{} {several}", portuguese(many)),
        };
        joined(head, n % unit, link(n % unit), portuguese)
    };
    match n {
        0..=19 => PT[n as usize].to_string(),
        20..=99 => joined(PT_TENS[(n / 10) as usize].to_string(), n % 10, " e ", portuguese),
        100 => "cem".to_string(),
        101..=999 => joined(PT_HUNDREDS[(n / 100) as usize].to_string(), n % 100, " e ", portuguese),
        1_000..1_000_000 => {
            let head = match n / THOUSAND {
                1 => "mil".to_string(),
                many => format!("{} mil", portuguese(many)),
            };
            joined(head, n % THOUSAND, link(n % THOUSAND), portuguese)
        }
        1_000_000..1_000_000_000 => large(MILLION, "milhão", "milhões"),
        _ => large(BILLION, "bilhão", "bilhões"),
    }
}

fn italian(n: u64) -> String {
    let large = |unit: u64, one: &str, several: &str| {
        let head = match n / unit {
            1 => format!("un {one}"),
            many => format!("{} {several}", italian(many)),
        };
        joined(head, n % unit, " ", italian)
    };
    match n {
        0..=19 => IT[n as usize].to_string(),
        20..=99 => {
            let tens = IT_TENS[(n / 10) as usize];
            match n % 10 {
                0 => tens.to_string(),
                unit @ (1 | 8) => format!("{}{}", &tens[..tens.len() - 1], IT[unit as usize]),
                3 => format!("{tens}tré"),
                unit => format!("{tens}{}", IT[unit as usize]),
            }
        }
        100..=999 => {
            let head = if n < 200 { "cento".to_string() } else { format!("{}cento", IT[(n / 100) as usize]) };
            joined(head, n % 100, " ", italian)
        }
        1_000..1_000_000 => {
            let head = match n / THOUSAND {
                1 => "mille".to_string(),
                many @ 2..=99 => format!("{}mila", italian(many).replace('é', "e")),
                many => format!("{} mila", italian(many)),
            };
            joined(head, n % THOUSAND, " ", italian)
        }
        1_000_000..1_000_000_000 => large(MILLION, "milione", "milioni"),
        _ => large(BILLION, "miliardo", "miliardi"),
    }
}

fn german(n: u64) -> String {
    let short = |n: u64| if n == 1 { "ein".to_string() } else { german(n) };
    let large = |unit: u64, one: &str, several: &str| {
        let head = match n / unit {
            1 => format!("eine {one}"),
            many => format!("{} {several}", german(many)),
        };
        joined(head, n % unit, " ", german)
    };
    match n {
        0..=19 => DE[n as usize].to_string(),
        20..=99 => match n % 10 {
            0 => DE_TENS[(n / 10) as usize].to_string(),
            unit => format!("{}und{}", short(unit), DE_TENS[(n / 10) as usize]),
        },
        100..=999 => joined(format!("{}hundert", short(n / 100)), n % 100, " ", german),
        1_100..=1_999 => joined(format!("{}hundert", german(n / 100)), n % 100, " ", german),
        1_000..1_000_000 => joined(format!("{}tausend", short(n / THOUSAND)), n % THOUSAND, " ", german),
        1_000_000..1_000_000_000 => large(MILLION, "Million", "Millionen"),
        _ => large(BILLION, "Milliarde", "Milliarden"),
    }
}

fn dutch(n: u64) -> String {
    let large = |unit: u64, name: &str| {
        let head = match n / unit {
            1 => format!("een {name}"),
            many => format!("{} {name}", dutch(many)),
        };
        joined(head, n % unit, " ", dutch)
    };
    let hundreds = |many: u64| if many == 1 { "honderd".to_string() } else { format!("{}honderd", dutch(many)) };
    match n {
        0..=19 => NL[n as usize].to_string(),
        20..=99 => {
            let tens = NL_TENS[(n / 10) as usize];
            match n % 10 {
                0 => tens.to_string(),
                1 => format!("eenen{tens}"),
                unit @ (2 | 3) => format!("{}ën{tens}", NL[unit as usize]),
                unit => format!("{}en{tens}", NL[unit as usize]),
            }
        }
        100..=999 => joined(hundreds(n / 100), n % 100, " ", dutch),
        1_100..=1_999 => joined(hundreds(n / 100), n % 100, " ", dutch),
        1_000..1_000_000 => {
            let head =
                if n / THOUSAND == 1 { "duizend".to_string() } else { format!("{}duizend", dutch(n / THOUSAND)) };
            joined(head, n % THOUSAND, " ", dutch)
        }
        1_000_000..1_000_000_000 => large(MILLION, "miljoen"),
        _ => large(BILLION, "miljard"),
    }
}

const ES_FIRST: [&str; 10] =
    ["", "primero", "segundo", "tercero", "cuarto", "quinto", "sexto", "séptimo", "octavo", "noveno"];
const ES_TENTHS: [&str; 10] = [
    "",
    "décimo",
    "vigésimo",
    "trigésimo",
    "cuadragésimo",
    "quincuagésimo",
    "sexagésimo",
    "septuagésimo",
    "octogésimo",
    "nonagésimo",
];
const PT_FIRST: [&str; 10] =
    ["", "primeiro", "segundo", "terceiro", "quarto", "quinto", "sexto", "sétimo", "oitavo", "nono"];
const PT_TENTHS: [&str; 10] = [
    "",
    "décimo",
    "vigésimo",
    "trigésimo",
    "quadragésimo",
    "quinquagésimo",
    "sexagésimo",
    "septuagésimo",
    "octogésimo",
    "nonagésimo",
];
const IT_FIRST: [&str; 11] =
    ["", "primo", "secondo", "terzo", "quarto", "quinto", "sesto", "settimo", "ottavo", "nono", "decimo"];

pub fn rank(n: u64, language: Language) -> String {
    let by_tens = |first: &[&str; 10], tenths: &[&str; 10]| {
        let words = [tenths[(n / 10) as usize], first[(n % 10) as usize]];
        words.into_iter().filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ")
    };
    let after_hundreds = |low: fn(u64) -> String| match n % 100 {
        0 => format!("{}ste", count(n, language)),
        rest if n > 100 => format!("{} {}", count(n - rest, language), low(rest)),
        rest => low(rest),
    };
    match language {
        Language::Spanish if (1..100).contains(&n) => by_tens(&ES_FIRST, &ES_TENTHS),
        Language::Portuguese if (1..100).contains(&n) => by_tens(&PT_FIRST, &PT_TENTHS),
        Language::Italian if (1..=10).contains(&n) => IT_FIRST[n as usize].to_string(),
        Language::Italian if n > 0 => {
            let words = count(n, language).replace('é', "e");
            let kept = words.ends_with("tre") || words.ends_with("sei");
            let stem = if kept { &words[..] } else { &words[..words.len() - 1] };
            format!("{stem}esimo")
        }
        Language::German if n > 0 => after_hundreds(|n| match n {
            1 => "erste".into(),
            3 => "dritte".into(),
            7 => "siebte".into(),
            8 => "achte".into(),
            _ if n < 20 => format!("{}te", german(n)),
            _ => format!("{}ste", german(n)),
        }),
        Language::Dutch if n > 0 => after_hundreds(|n| match n {
            1 => "eerste".into(),
            3 => "derde".into(),
            8 => "achtste".into(),
            _ if n < 20 => format!("{}de", dutch(n)),
            _ => format!("{}ste", dutch(n)),
        }),
        Language::English | Language::French => crate::numbers::ordinal(n, language),
        _ => count(n, language),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{Dutch, German, Italian, Portuguese, Spanish};

    #[test]
    fn numbers_follow_the_rules_of_each_language() {
        for (language, cases) in [
            (
                Spanish,
                [
                    (16, "dieciséis"),
                    (31, "treinta y uno"),
                    (100, "cien"),
                    (101, "ciento uno"),
                    (1984, "mil novecientos ochenta y cuatro"),
                    (21_000, "veintiún mil"),
                    (2_000_000, "dos millones"),
                ],
            ),
            (
                Portuguese,
                [
                    (16, "dezesseis"),
                    (31, "trinta e um"),
                    (100, "cem"),
                    (101, "cento e um"),
                    (1984, "mil novecentos e oitenta e quatro"),
                    (2_500, "dois mil e quinhentos"),
                    (2_000_000, "dois milhões"),
                ],
            ),
            (
                Italian,
                [
                    (16, "sedici"),
                    (21, "ventuno"),
                    (28, "ventotto"),
                    (33, "trentatré"),
                    (1984, "mille novecento ottantaquattro"),
                    (2_005, "duemila cinque"),
                    (2_000_000, "due milioni"),
                ],
            ),
            (
                German,
                [
                    (16, "sechzehn"),
                    (21, "einundzwanzig"),
                    (100, "einhundert"),
                    (345, "dreihundert fünfundvierzig"),
                    (1984, "neunzehnhundert vierundachtzig"),
                    (2_026, "zweitausend sechsundzwanzig"),
                    (1_000_000, "eine Million"),
                ],
            ),
            (
                Dutch,
                [
                    (16, "zestien"),
                    (21, "eenentwintig"),
                    (22, "tweeëntwintig"),
                    (100, "honderd"),
                    (1984, "negentienhonderd vierentachtig"),
                    (2_026, "tweeduizend zesentwintig"),
                    (1_000_000, "een miljoen"),
                ],
            ),
        ] {
            for (number, words) in cases {
                assert_eq!(count(number, language), words);
            }
        }
    }

    #[test]
    fn ranks_follow_the_rules_of_each_language() {
        for (language, cases) in [
            (Spanish, [(1, "primero"), (12, "décimo segundo"), (20, "vigésimo")]),
            (Portuguese, [(1, "primeiro"), (12, "décimo segundo"), (20, "vigésimo")]),
            (Italian, [(1, "primo"), (19, "diciannovesimo"), (23, "ventitreesimo")]),
            (German, [(1, "erste"), (19, "neunzehnte"), (21, "einundzwanzigste")]),
            (Dutch, [(1, "eerste"), (19, "negentiende"), (21, "eenentwintigste")]),
        ] {
            for (number, words) in cases {
                assert_eq!(rank(number, language), words);
            }
        }
    }
}
