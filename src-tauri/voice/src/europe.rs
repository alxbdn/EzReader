use crate::counting::{count, rank, spanish_before_a_name};
use crate::language::Language;
use crate::numbers::one_by_one;
use regex::{Captures, Regex};
use std::sync::LazyLock;
use Language::{Dutch, German, Italian, Portuguese, Spanish};

const LANGUAGES: [Language; 5] = [Spanish, German, Italian, Portuguese, Dutch];
const END: &str = r"($|\s+\p{Lu})";

type Replacement = (Regex, &'static str);

struct Rules {
    abbreviations: Vec<Replacement>,
    months: [&'static str; 12],
    month_names: Regex,
}

const MONTHS: [[&str; 12]; 5] = [
    [
        "enero",
        "febrero",
        "marzo",
        "abril",
        "mayo",
        "junio",
        "julio",
        "agosto",
        "septiembre",
        "octubre",
        "noviembre",
        "diciembre",
    ],
    [
        "Januar",
        "Februar",
        "März",
        "April",
        "Mai",
        "Juni",
        "Juli",
        "August",
        "September",
        "Oktober",
        "November",
        "Dezember",
    ],
    [
        "gennaio",
        "febbraio",
        "marzo",
        "aprile",
        "maggio",
        "giugno",
        "luglio",
        "agosto",
        "settembre",
        "ottobre",
        "novembre",
        "dicembre",
    ],
    [
        "janeiro",
        "fevereiro",
        "março",
        "abril",
        "maio",
        "junho",
        "julho",
        "agosto",
        "setembro",
        "outubro",
        "novembro",
        "dezembro",
    ],
    [
        "januari",
        "februari",
        "maart",
        "april",
        "mei",
        "juni",
        "juli",
        "augustus",
        "september",
        "oktober",
        "november",
        "december",
    ],
];

const ES_SHORT: &[(&str, &str)] = &[
    (r"\bEE\.\s?UU\.", "Estados Unidos"),
    (r"\bp\.\s?ej\.", "por ejemplo"),
    (r"\ba\.\s?(?:de\s)?[CJ]\.(?:\s?C\.)?", "antes de Cristo"),
    (r"\bd\.\s?(?:de\s)?[CJ]\.(?:\s?C\.)?", "después de Cristo"),
    (r"\bSra\.", "Señora"),
    (r"\bSrta\.", "Señorita"),
    (r"\bSres\.", "Señores"),
    (r"\bSr\.", "Señor"),
    (r"\bDra\.", "Doctora"),
    (r"\bDr\.", "Doctor"),
    (r"\b[UV]ds\.", "ustedes"),
    (r"\b[UV]d\.", "usted"),
    (r"\bp(?:á|a)?gs?\.\s*(\d)", "página $1"),
    (r"\bpp?\.\s*(\d)", "página $1"),
    (r"\b[Cc]ap\.\s*(\d)", "capítulo $1"),
    (r"\b[Aa]rt\.\s*(\d)", "artículo $1"),
    (r"\b[Vv]ol\.\s*(\d)", "volumen $1"),
    (r"\b[Ff]ig\.\s*(\d)", "figura $1"),
    (r"\b(?:[Nn]úm\.|[Nn]ro\.|[Nn]\.?\s?[º°])\s*(\d)", "número $1"),
    (r"\b[Aa]prox\.", "aproximadamente"),
    (r"\b[Cc]f\.", "véase"),
    (r"\bAv(?:da)?\.", "Avenida"),
    (r"\b[Tt]el\.", "teléfono"),
    (r"\betc\.END", "etcétera.$1"),
    (r"\betc\b\.?", "etcétera"),
    (r"\s*&\s*", " y "),
];
const DE_SHORT: &[(&str, &str)] = &[
    (r"\bz\.\s?B\.", "zum Beispiel"),
    (r"\bd\.\s?h\.", "das heißt"),
    (r"\bu\.\s?a\.", "unter anderem"),
    (r"\bo\.\s?Ä\.", "oder Ähnliches"),
    (r"\bi\.\s?d\.\s?R\.", "in der Regel"),
    (r"\bv\.\s?Chr\.", "vor Christus"),
    (r"\bn\.\s?Chr\.", "nach Christus"),
    (r"\b(?:usw\.|u\.\s?s\.\s?w\.)END", "und so weiter.$1"),
    (r"\b(?:usw\.|u\.\s?s\.\s?w\.)", "und so weiter"),
    (r"\betc\.END", "et cetera.$1"),
    (r"\betc\b\.?", "et cetera"),
    (r"\bbzw\.", "beziehungsweise"),
    (r"\b[Vv]gl\.", "vergleiche"),
    (r"\bggf\.", "gegebenenfalls"),
    (r"\bevtl\.", "eventuell"),
    (r"\binkl\.", "inklusive"),
    (r"\bca\.", "circa"),
    (r"\bHrn\.", "Herrn"),
    (r"\bHr\.", "Herr"),
    (r"\bFr\.\s(\p{Lu})", "Frau $1"),
    (r"\bDr\.", "Doktor"),
    (r"\bProf\.", "Professor"),
    (r"\bSt\.\s(\p{Lu})", "Sankt $1"),
    (r"(\p{Ll})str\.", "${1}straße"),
    (r"\bStr\.", "Straße"),
    (r"\bNr\.", "Nummer"),
    (r"\bS\.\s*(\d)", "Seite $1"),
    (r"\bKap\.\s*(\d)", "Kapitel $1"),
    (r"\bAbb\.\s*(\d)", "Abbildung $1"),
    (r"\bBd\.\s*(\d)", "Band $1"),
    (r"\bArt\.\s*(\d)", "Artikel $1"),
    (r"\bAbs\.\s*(\d)", "Absatz $1"),
    (r"§§?\s*(\d)", "Paragraf $1"),
    (r"\bJh\.", "Jahrhundert"),
    (r"(\d)\sMio\.?", "$1 Millionen"),
    (r"(\d)\sMrd\.?", "$1 Milliarden"),
    (r"(\d)\sStd\.", "$1 Stunden"),
    (r"(\d)\sMin\.", "$1 Minuten"),
    (r"\bTel\.", "Telefon"),
    (r"\s*&\s*", " und "),
];
const IT_SHORT: &[(&str, &str)] = &[
    (r"\ba\.\s?C\.", "avanti Cristo"),
    (r"\bd\.\s?C\.", "dopo Cristo"),
    (r"\bad\ses\.", "ad esempio"),
    (r"\bSig\.\s?ra\b", "Signora"),
    (r"\bSig\.\s?na\b", "Signorina"),
    (r"\b[Ss]ig\.", "Signor"),
    (r"\b[Dd]ott\.\s?ssa\b", "Dottoressa"),
    (r"\b[Dd]ott\.", "Dottor"),
    (r"\bDr\.", "Dottor"),
    (r"\b[Pp]rof\.\s?ssa\b", "Professoressa"),
    (r"\b[Pp]rof\.", "Professor"),
    (r"\bAvv\.", "Avvocato"),
    (r"\bIng\.", "Ingegner"),
    (r"\bpp?\.\s*(\d)", "pagina $1"),
    (r"\bpagg?\.\s*(\d)", "pagina $1"),
    (r"\b[Cc]ap\.\s*(\d)", "capitolo $1"),
    (r"\b[Aa]rt\.\s*(\d)", "articolo $1"),
    (r"\b[Vv]ol\.\s*(\d)", "volume $1"),
    (r"\b[Ff]ig\.\s*(\d)", "figura $1"),
    (r"\b[Nn](?:\.|[°º])\s*(\d)", "numero $1"),
    (r"\b[Cc]fr?\.", "confronta"),
    (r"\bca\.", "circa"),
    (r"(\d)\smln\b\.?", "$1 milioni"),
    (r"(\d)\smld\b\.?", "$1 miliardi"),
    (r"\b[Tt]el\.", "telefono"),
    (r"\becc\.END", "eccetera.$1"),
    (r"\becc\b\.?", "eccetera"),
    (r"\s*&\s*", " e "),
];
const PT_SHORT: &[(&str, &str)] = &[
    (r"\ba\.\s?C\.", "antes de Cristo"),
    (r"\bd\.\s?C\.", "depois de Cristo"),
    (r"\bp\.\s?ex\.", "por exemplo"),
    (r"\bSra\.", "Senhora"),
    (r"\bSrs\.", "Senhores"),
    (r"\bSr\.", "Senhor"),
    (r"\bDra\.", "Doutora"),
    (r"\bDr\.", "Doutor"),
    (r"\bProfa\.", "Professora"),
    (r"\bProf\.", "Professor"),
    (r"\bp(?:á|a)gs?\.\s*(\d)", "página $1"),
    (r"\bpp?\.\s*(\d)", "página $1"),
    (r"\b[Cc]ap\.\s*(\d)", "capítulo $1"),
    (r"\b[Aa]rt\.\s*(\d)", "artigo $1"),
    (r"\b[Vv]ol\.\s*(\d)", "volume $1"),
    (r"\b[Ff]ig\.\s*(\d)", "figura $1"),
    (r"\b[Nn]\.?\s?[º°]\s*(\d)", "número $1"),
    (r"\b[Ss]éc\.", "século"),
    (r"\bAv\.", "Avenida"),
    (r"\b[Aa]prox\.", "aproximadamente"),
    (r"\b[Tt]el\.", "telefone"),
    (r"\betc\.END", "etcétera.$1"),
    (r"\betc\b\.?", "etcétera"),
    (r"\s*&\s*", " e "),
];
const NL_SHORT: &[(&str, &str)] = &[
    (r"\b[Dd]\.?\s?w\.?\s?z\.", "dat wil zeggen"),
    (r"\bo\.\s?a\.", "onder andere"),
    (r"\bm\.\s?b\.\s?t\.", "met betrekking tot"),
    (r"\bt\.\s?o\.\s?v\.", "ten opzichte van"),
    (r"\bi\.\s?p\.\s?v\.", "in plaats van"),
    (r"\bm\.\s?a\.\s?w\.", "met andere woorden"),
    (r"\ba\.\s?u\.\s?b\.", "alstublieft"),
    (r"\bv\.\s?Chr\.", "voor Christus"),
    (r"\bn\.\s?Chr\.", "na Christus"),
    (r"\b[Bb](?:ij)?v\.", "bijvoorbeeld"),
    (r"\b[Dd]hr\.", "de heer"),
    (r"\b(?:[Mm]evr|[Mm]w)\.", "mevrouw"),
    (r"\b[Dd]r\.", "dokter"),
    (r"\b[Pp]rof\.", "professor"),
    (r"\bblz\.\s*(\d)", "bladzijde $1"),
    (r"\bpp?\.\s*(\d)", "pagina $1"),
    (r"\b[Hh]fdst\.\s*(\d)", "hoofdstuk $1"),
    (r"\b[Aa]rt\.\s*(\d)", "artikel $1"),
    (r"\b[Aa]fb\.\s*(\d)", "afbeelding $1"),
    (r"\b[Nn]r\.", "nummer"),
    (r"\bca\.", "circa"),
    (r"\bincl\.", "inclusief"),
    (r"\bexcl\.", "exclusief"),
    (r"\bevt\.", "eventueel"),
    (r"\bresp\.", "respectievelijk"),
    (r"(\d)\smln\b\.?", "$1 miljoen"),
    (r"(\d)\smld\b\.?", "$1 miljard"),
    (r"\b[Tt]el\.", "telefoon"),
    (r"\benz\.END", "enzovoort.$1"),
    (r"\benz\b\.?", "enzovoort"),
    (r"\betc\.END", "et cetera.$1"),
    (r"\betc\b\.?", "et cetera"),
    (r"\s*&\s*", " en "),
];

type UnitNames = (&'static str, [[&'static str; 2]; 5]);

const UNITS: &[UnitNames] = &[
    (
        "km",
        [
            ["kilómetro", "kilómetros"],
            ["Kilometer", "Kilometer"],
            ["chilometro", "chilometri"],
            ["quilômetro", "quilômetros"],
            ["kilometer", "kilometer"],
        ],
    ),
    (
        "cm",
        [
            ["centímetro", "centímetros"],
            ["Zentimeter", "Zentimeter"],
            ["centimetro", "centimetri"],
            ["centímetro", "centímetros"],
            ["centimeter", "centimeter"],
        ],
    ),
    (
        "mm",
        [
            ["milímetro", "milímetros"],
            ["Millimeter", "Millimeter"],
            ["millimetro", "millimetri"],
            ["milímetro", "milímetros"],
            ["millimeter", "millimeter"],
        ],
    ),
    ("m", [["metro", "metros"], ["Meter", "Meter"], ["metro", "metri"], ["metro", "metros"], ["meter", "meter"]]),
    ("kg", [["kilo", "kilos"], ["Kilo", "Kilo"], ["chilo", "chili"], ["quilo", "quilos"], ["kilo", "kilo"]]),
    (
        "mg",
        [
            ["miligramo", "miligramos"],
            ["Milligramm", "Milligramm"],
            ["milligrammo", "milligrammi"],
            ["miligrama", "miligramas"],
            ["milligram", "milligram"],
        ],
    ),
    ("g", [["gramo", "gramos"], ["Gramm", "Gramm"], ["grammo", "grammi"], ["grama", "gramas"], ["gram", "gram"]]),
    (
        "ha",
        [
            ["hectárea", "hectáreas"],
            ["Hektar", "Hektar"],
            ["ettaro", "ettari"],
            ["hectare", "hectares"],
            ["hectare", "hectare"],
        ],
    ),
    (
        "cl",
        [
            ["centilitro", "centilitros"],
            ["Zentiliter", "Zentiliter"],
            ["centilitro", "centilitri"],
            ["centilitro", "centilitros"],
            ["centiliter", "centiliter"],
        ],
    ),
    (
        "ml",
        [
            ["mililitro", "mililitros"],
            ["Milliliter", "Milliliter"],
            ["millilitro", "millilitri"],
            ["mililitro", "mililitros"],
            ["milliliter", "milliliter"],
        ],
    ),
    ("l", [["litro", "litros"], ["Liter", "Liter"], ["litro", "litri"], ["litro", "litros"], ["liter", "liter"]]),
    ("h", [["hora", "horas"], ["Stunde", "Stunden"], ["ora", "ore"], ["hora", "horas"], ["uur", "uur"]]),
    (
        "min",
        [
            ["minuto", "minutos"],
            ["Minute", "Minuten"],
            ["minuto", "minuti"],
            ["minuto", "minutos"],
            ["minuut", "minuten"],
        ],
    ),
    (
        "s",
        [
            ["segundo", "segundos"],
            ["Sekunde", "Sekunden"],
            ["secondo", "secondi"],
            ["segundo", "segundos"],
            ["seconde", "seconden"],
        ],
    ),
    (
        "ms",
        [
            ["milisegundo", "milisegundos"],
            ["Millisekunde", "Millisekunden"],
            ["millisecondo", "millisecondi"],
            ["milissegundo", "milissegundos"],
            ["milliseconde", "milliseconden"],
        ],
    ),
    (
        "kWh",
        [
            ["kilovatio hora", "kilovatios hora"],
            ["Kilowattstunde", "Kilowattstunden"],
            ["chilowattora", "chilowattora"],
            ["quilowatt-hora", "quilowatts-hora"],
            ["kilowattuur", "kilowattuur"],
        ],
    ),
    (
        "kW",
        [
            ["kilovatio", "kilovatios"],
            ["Kilowatt", "Kilowatt"],
            ["chilowatt", "chilowatt"],
            ["quilowatt", "quilowatts"],
            ["kilowatt", "kilowatt"],
        ],
    ),
    ("W", [["vatio", "vatios"], ["Watt", "Watt"], ["watt", "watt"], ["watt", "watts"], ["watt", "watt"]]),
    ("Hz", [["hercio", "hercios"], ["Hertz", "Hertz"], ["hertz", "hertz"], ["hertz", "hertz"], ["hertz", "hertz"]]),
    (
        "GHz",
        [
            ["gigahercio", "gigahercios"],
            ["Gigahertz", "Gigahertz"],
            ["gigahertz", "gigahertz"],
            ["gigahertz", "gigahertz"],
            ["gigahertz", "gigahertz"],
        ],
    ),
    (
        "MB",
        [
            ["megabyte", "megabytes"],
            ["Megabyte", "Megabyte"],
            ["megabyte", "megabyte"],
            ["megabyte", "megabytes"],
            ["megabyte", "megabyte"],
        ],
    ),
    (
        "GB",
        [
            ["gigabyte", "gigabytes"],
            ["Gigabyte", "Gigabyte"],
            ["gigabyte", "gigabyte"],
            ["gigabyte", "gigabytes"],
            ["gigabyte", "gigabyte"],
        ],
    ),
    (
        "TB",
        [
            ["terabyte", "terabytes"],
            ["Terabyte", "Terabyte"],
            ["terabyte", "terabyte"],
            ["terabyte", "terabytes"],
            ["terabyte", "terabyte"],
        ],
    ),
];
const CURRENCIES: &[UnitNames] = &[
    ("€", [["euro", "euros"], ["Euro", "Euro"], ["euro", "euro"], ["euro", "euros"], ["euro", "euro"]]),
    (
        "$",
        [
            ["dólar", "dólares"],
            ["Dollar", "Dollar"],
            ["dollaro", "dollari"],
            ["dólar", "dólares"],
            ["dollar", "dollar"],
        ],
    ),
    ("£", [["libra", "libras"], ["Pfund", "Pfund"], ["sterlina", "sterline"], ["libra", "libras"], ["pond", "pond"]]),
    ("R$", [["real", "reales"], ["Real", "Real"], ["real", "real"], ["real", "reais"], ["real", "real"]]),
];

fn place(language: Language) -> usize {
    LANGUAGES.iter().position(|known| *known == language).unwrap_or(0)
}

fn pattern(source: &str) -> Regex {
    Regex::new(source).expect("valid pattern")
}

static RULES: LazyLock<Vec<Rules>> = LazyLock::new(|| {
    [ES_SHORT, DE_SHORT, IT_SHORT, PT_SHORT, NL_SHORT]
        .iter()
        .zip(MONTHS)
        .map(|(short, months)| Rules {
            abbreviations: short.iter().map(|(from, to)| (pattern(&from.replace("END", END)), *to)).collect(),
            months,
            month_names: pattern(&format!(
                r"\b(?:(\p{{L}}+)\s)?(\d{{1,2}})(\.|er|º|°)?\s(?:(de|di)\s)?({})\b",
                months.join("|")
            )),
        })
        .collect()
});

static SPACED: LazyLock<Regex> = LazyLock::new(|| pattern(r"(\d)[\u{a0}\u{202f}\u{2009}](\d{3})\b"));
static TWO_GROUPS: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"(^|[^\d\s.,/-]\s|^\s|[(€$£])(\d{1,3}) (\d{3})($|[^\d\s]|\s[^\d])"));
static YEAR_THEN_TIME: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d{4}) (às? \d)"));
static THOUSANDS: LazyLock<Regex> = LazyLock::new(|| pattern(r"(^|[^\w.,])(\d{1,3}(?:[.']\d{3})+)($|[^\w.]|\.($|\D))"));
static ISO: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d{4})-(\d{2})-(\d{2})\b"));
static DATE: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"\b(?:(\p{L}+)\s)?(\d{1,2})([./-])(\d{1,2})([./-])(\d{4}|\d{2})\b"));
static GERMAN_DAY: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(?:(\p{L}+)\s)(\d{1,2})\.(\d{1,2})\.($|\s|[,;)])"));
static GERMAN_RANK: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\p{L}+)\s(\d{1,3})\.\s(\p{L})"));
static TIME: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"\b([01]?\d|2[0-3])[:hH]([0-5]\d)(?::[0-5]\d)?(?:\s?(?:Uhr|uur|h|horas|hrs)\b)?"));
static BARE_HOUR: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b([01]?\d|2[0-3])\s?h\b"));
static MONEY_BEFORE: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"(R\$|US\$|[€$£])\s?(\d+)(?:,(\d{1,2}))?(\s(?:mil\w*|Mi\w*|mi\w*|bi\w*))?($|[^\d,]|,\D)")
});
static MONEY_AFTER: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d+)(?:,(\d{1,2}))?\s?([€$£])"));
static PERCENT: LazyLock<Regex> = LazyLock::new(|| pattern(r"(\d)\s?%"));
static RANGE: LazyLock<Regex> = LazyLock::new(|| pattern(r"(^|[^\w/.,-])(\d{1,4})\s?[–-]\s?(\d{1,4})($|[^\w/–-])"));
static FRACTION: LazyLock<Regex> = LazyLock::new(|| pattern(r"(^|[^\d/])(\d{1,3})/(\d{1,3})($|[^\d/])"));
static ORDINAL_SIGN: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d{1,3})\.?([ºª°])($|[^CF\w])"));
static DUTCH_RANK: LazyLock<Regex> = LazyLock::new(|| pattern(r"\b(\d{1,3})(?:e|de|ste)\b"));
static MEASURE: LazyLock<Regex> = LazyLock::new(|| {
    let mut signs: Vec<&str> = UNITS.iter().map(|unit| unit.0).collect();
    signs.sort_by_key(|sign| std::cmp::Reverse(sign.len()));
    let signs = signs.join("|");
    pattern(&format!(r"(^|[^\w.,/])(\d+(?:,\d+)?)(\s?)({signs})([²³]?)(?:/({signs}))?($|[^\p{{L}}\d'’/²³^])"))
});
static NUMBER_THEN_WORD: LazyLock<Regex> = LazyLock::new(|| pattern(r"(^|[^\d.,/:-])(\d{1,12})(\s)(\p{L}[\p{L}-]+)"));

fn number(digits: &str) -> u64 {
    digits.chars().filter(char::is_ascii_digit).collect::<String>().parse().unwrap_or(0)
}

fn only_digits(text: &str) -> String {
    text.chars().filter(char::is_ascii_digit).collect()
}

fn unit(table: &[UnitNames], sign: &str, one: bool, language: Language) -> &'static str {
    table.iter().find(|unit| unit.0 == sign).map_or("", |unit| unit.1[place(language)][usize::from(!one)])
}

fn german_rank(day: u64, before: Option<&str>) -> String {
    let word = rank(day, German);
    match before.map(str::to_lowercase).as_deref() {
        Some("der" | "die" | "das" | "eine" | "diese" | "dieser" | "jede") => word,
        Some(
            "am" | "im" | "vom" | "zum" | "beim" | "dem" | "den" | "des" | "seit" | "bis" | "ab" | "ins" | "einem"
            | "einen" | "zur" | "ihrem" | "seinem" | "ihren" | "seinen" | "jedem" | "diesem",
        ) => format!("{word}n"),
        _ => format!("{word}r"),
    }
}

fn day_and_month(before: Option<&str>, day: u64, month: &str, language: Language) -> String {
    let lead = before.map_or_else(String::new, |word| format!("{word} "));
    let first = day == 1;
    match language {
        German => format!("{lead}{} {month}", german_rank(day, before)),
        Dutch => format!("{lead}{} {month}", count(day, Dutch)),
        Italian => format!("{lead}{} {month}", if first { "primo".into() } else { count(day, Italian) }),
        _ => format!("{lead}{} de {month}", if first { rank(1, language) } else { count(day, language) }),
    }
}

fn full_date(before: Option<&str>, day: &str, month: &str, year: &str, language: Language) -> Option<String> {
    let name = RULES[place(language)].months.get((number(month) as usize).checked_sub(1)?)?;
    if !(1..=31).contains(&number(day)) {
        return None;
    }
    let link = if matches!(language, Spanish | Portuguese) { " de " } else { " " };
    Some(format!("{}{link}{year}", day_and_month(before, number(day), name, language)))
}

fn money(whole: &str, cents: Option<&str>, sign: &str, language: Language) -> String {
    let one = whole == "1" && cents.is_none_or(|cents| number(cents) == 0);
    let name = unit(CURRENCIES, sign.trim_start_matches("US"), one, language);
    let link = match language {
        Spanish => " con ",
        Italian | Portuguese => " e ",
        _ => " ",
    };
    match cents.map(|cents| if cents.len() == 1 { number(cents) * 10 } else { number(cents) }) {
        Some(cents) if cents > 0 => format!("{whole} {name}{link}{cents}"),
        _ => format!("{whole} {name}"),
    }
}

fn fraction(top: u64, bottom: u64, language: Language) -> String {
    let read = match (top, bottom) {
        (1, 2) => ["un medio", "ein halb", "un mezzo", "um meio", "een half"],
        (1, 4) => ["un cuarto", "ein Viertel", "un quarto", "um quarto", "een kwart"],
        (3, 4) => ["tres cuartos", "drei Viertel", "tre quarti", "três quartos", "drie kwart"],
        (1, 3) => ["un tercio", "ein Drittel", "un terzo", "um terço", "een derde"],
        (2, 3) => ["dos tercios", "zwei Drittel", "due terzi", "dois terços", "twee derde"],
        _ => return format!("{top} {} {bottom}", ["de", "von", "su", "de", "op"][place(language)]),
    };
    read[place(language)].to_string()
}

fn is_feminine(word: &str, language: Language) -> bool {
    let word = word.to_lowercase();
    let ends = |endings: &[&str]| endings.iter().any(|ending| word.ends_with(ending));
    match language {
        Spanish => {
            ends(&[
                "a", "as", "ción", "ciones", "sión", "siones", "dad", "dades", "tud", "noches", "noche", "veces",
                "vez", "mujeres", "mujer", "calles", "calle", "clases", "clase", "partes", "parte",
            ]) && !ends(&[
                "día", "días", "ema", "emas", "ama", "amas", "mapa", "mapas", "planeta", "planetas", "ista", "istas",
            ])
        }
        Portuguese => {
            ends(&[
                "a", "as", "ção", "ções", "são", "sões", "dade", "dades", "noites", "noite", "vezes", "vez",
                "mulheres", "mulher", "partes", "parte",
            ]) && !ends(&["dia", "dias", "ema", "emas", "ama", "amas", "mapa", "mapas", "planeta", "planetas"])
        }
        Italian => ends(&["a", "zione", "sione", "tà", "notte", "parte", "classe"]) && !ends(&["ema", "mma", "ista"]),
        German => ends(&["ung", "heit", "keit", "schaft", "ion", "tät", "e", "frau", "nacht", "stadt", "zahl"]),
        _ => false,
    }
}

const LINK_WORDS: &[&str] = &[
    "y", "o", "u", "e", "de", "del", "a", "al", "en", "con", "por", "que", "es", "son", "se", "no", "coma", "punto",
    "di", "da", "ed", "ou", "do", "dos", "das", "em", "und", "oder", "bis", "von", "mit", "ist", "sind", "wurde",
    "war", "im", "in", "komma", "punkt", "virgola", "vírgula", "ponto", "per", "para", "como", "sino", "pero", "ma",
    "mas", "más", "mais", "più", "mehr", "als", "auf", "an", "zu", "um", "uhr", "del", "fue", "era", "è", "é", "foi",
    "horas", "millones", "milhões", "milioni", "mil",
];

fn agreed(n: u64, word: &str, language: Language) -> Option<String> {
    if word == "horas" || LINK_WORDS.contains(&word.to_lowercase().as_str()) && word != "horas" {
        return None;
    }
    let words = count(n, language);
    let feminine = is_feminine(word, language);
    Some(match language {
        Spanish if feminine => {
            let hundreds = words.replace("cientos", "cientas").replace("quinientos", "quinientas");
            hundreds.strip_suffix("uno").map_or(hundreds.clone(), |start| format!("{start}una"))
        }
        Spanish => spanish_before_a_name(&words),
        Portuguese if feminine => {
            let hundreds = words.replace("entos", "entas");
            let stem = |from: &str, to: &str| hundreds.strip_suffix(from).map(|start| format!("{start}{to}"));
            stem("dois", "duas").or_else(|| stem("um", "uma")).unwrap_or(hundreds)
        }
        Italian if n == 1 && feminine => "una".into(),
        Italian if n == 1 => {
            let hard = ["z", "gn", "ps", "sp", "st", "sc", "sb", "sm"].iter().any(|start| word.starts_with(start));
            if hard {
                "uno".into()
            } else {
                "un".into()
            }
        }
        German if n == 1 && word.starts_with(char::is_uppercase) => if feminine { "eine" } else { "ein" }.into(),
        Dutch if n == 1 => "een".into(),
        _ => return None,
    })
}

pub fn expand(text: &str, language: Language) -> String {
    let text = &if language == Portuguese {
        YEAR_THEN_TIME.replace_all(text, "$1, $2").into_owned()
    } else {
        text.to_string()
    };
    let at = place(language);
    let rules = &RULES[at];
    let mut text = text.to_string();
    for (short, long) in &rules.abbreviations {
        text = short.replace_all(&text, *long).into_owned();
    }
    for _ in 0..2 {
        text = SPACED.replace_all(&text, "$1$2").into_owned();
    }
    let text = TWO_GROUPS.replace_all(&text, "$1$2$3$4");
    let text = THOUSANDS.replace_all(&text, |c: &Captures| format!("{}{}{}", &c[1], only_digits(&c[2]), &c[3]));
    let text = ISO.replace_all(&text, |c: &Captures| {
        full_date(None, &c[3], &c[2], &c[1], language).unwrap_or_else(|| c[0].to_string())
    });
    let text = DATE.replace_all(&text, |c: &Captures| {
        let read = full_date(c.get(1).map(|word| word.as_str()), &c[2], &c[4], &c[6], language);
        read.filter(|_| c[3] == c[5]).unwrap_or_else(|| c[0].to_string())
    });
    let text = if language == German {
        let days = GERMAN_DAY.replace_all(&text, |c: &Captures| {
            match rules.months.get((number(&c[3]) as usize).wrapping_sub(1)) {
                Some(month) => format!("{}{}", day_and_month(Some(&c[1]), number(&c[2]), month, German), &c[4]),
                None => c[0].to_string(),
            }
        });
        days.into_owned()
    } else {
        text.into_owned()
    };
    let text = rules.month_names.replace_all(&text, |c: &Captures| {
        let day = number(&c[2]);
        if !(1..=31).contains(&day) || language == German && c.get(3).is_none() {
            return c[0].to_string();
        }
        day_and_month(c.get(1).map(|word| word.as_str()), day, &c[5], language)
    });
    let text = if language == German {
        GERMAN_RANK
            .replace_all(&text, |c: &Captures| {
                let known = !german_rank(1, Some(&c[1])).ends_with('r');
                if known {
                    format!("{} {} {}", &c[1], german_rank(number(&c[2]), Some(&c[1])), &c[3])
                } else {
                    c[0].to_string()
                }
            })
            .into_owned()
    } else {
        text.into_owned()
    };
    let text = TIME.replace_all(&text, |c: &Captures| {
        let (hours, minutes) = (number(&c[1]), number(&c[2]));
        let hour = match language {
            Spanish | Portuguese if hours == 1 => if language == Spanish { "una" } else { "uma" }.to_string(),
            Portuguese if hours == 2 => "duas".to_string(),
            German if hours == 1 => "ein".to_string(),
            _ => count(hours, language),
        };
        match (language, minutes) {
            (Spanish, 0) => format!("{hour} en punto"),
            (Spanish, _) => format!("{hour} y {}", count(minutes, language)),
            (German, 0) => format!("{hour} Uhr"),
            (German, _) => format!("{hour} Uhr {}", count(minutes, language)),
            (Dutch, 0) => format!("{hour} uur"),
            (Dutch, _) => format!("{hour} uur {}", count(minutes, language)),
            (Italian, 0) => hour,
            (Portuguese, 0) => format!("{hour} {}", if hours < 2 { "hora" } else { "horas" }),
            _ => format!("{hour} e {}", count(minutes, language)),
        }
    });
    let text = if language == Portuguese {
        BARE_HOUR.replace_all(&text, |c: &Captures| {
            format!("{} horas", count(number(&c[1]), language)).replace("dois h", "duas h")
        })
    } else {
        text
    };
    let text = MONEY_BEFORE.replace_all(&text, |c: &Captures| match c.get(4) {
        Some(scale) => {
            let name = unit(CURRENCIES, c[1].trim_start_matches("US"), false, language);
            let decimals = c.get(3).map_or_else(String::new, |cents| format!(",{}", cents.as_str()));
            format!("{}{decimals}{} {name}{}", &c[2], scale.as_str(), &c[5])
        }
        None => format!("{}{}", money(&c[2], c.get(3).map(|cents| cents.as_str()), &c[1], language), &c[5]),
    });
    let text = MONEY_AFTER
        .replace_all(&text, |c: &Captures| money(&c[1], c.get(2).map(|cents| cents.as_str()), &c[3], language));
    let text = PERCENT.replace_all(&text, |c: &Captures| {
        format!("{} {}", &c[1], ["por ciento", "Prozent", "per cento", "por cento", "procent"][at])
    });
    let text = MEASURE.replace_all(&text, |c: &Captures| {
        if c[3].is_empty() && matches!(&c[4], "s" | "m" | "l" | "g" | "h") {
            return c[0].to_string();
        }
        let power = match &c[5] {
            "²" => ["cuadrados", "Quadrat", "quadrati", "quadrados", "vierkante"][at],
            "³" => ["cúbicos", "Kubik", "cubi", "cúbicos", "kubieke"][at],
            _ => "",
        };
        let name = unit(UNITS, &c[4], &c[2] == "1", language);
        let whole = match (power, language) {
            ("", _) => name.to_string(),
            (_, German) => format!("{power}{}", name.to_lowercase()),
            (_, Dutch) => format!("{power} {name}"),
            _ => format!("{name} {power}"),
        };
        let per = c.get(6).map_or_else(String::new, |other| {
            format!(" {} {}", ["por", "pro", "per", "por", "per"][at], unit(UNITS, other.as_str(), true, language))
        });
        let per = if language == Italian { per.replace("per ora", "all'ora") } else { per };
        format!("{}{} {whole}{per}{}", &c[1], &c[2], &c[7])
    });
    let text = ORDINAL_SIGN.replace_all(&text, |c: &Captures| {
        if !matches!(language, Spanish | Italian | Portuguese) {
            return c[0].to_string();
        }
        let word = rank(number(&c[1]), language);
        let read = if &c[2] == "ª" { word.replace("o ", "a ").trim_end_matches('o').to_string() + "a" } else { word };
        format!("{read}{}", &c[3])
    });
    let text =
        if language == Dutch { DUTCH_RANK.replace_all(&text, |c: &Captures| rank(number(&c[1]), Dutch)) } else { text };
    let text = RANGE.replace_all(&text, |c: &Captures| {
        let grows = number(&c[2]) < number(&c[3]) && !(c[3].len() == 4 && c[2].len() < 4);
        if !grows {
            return c[0].to_string();
        }
        format!("{}{} {} {}{}", &c[1], &c[2], ["a", "bis", "a", "a", "tot"][at], &c[3], &c[4])
    });
    let text = FRACTION.replace_all(&text, |c: &Captures| {
        format!("{}{}{}", &c[1], fraction(number(&c[2]), number(&c[3]), language), &c[4])
    });
    NUMBER_THEN_WORD
        .replace_all(&text, |c: &Captures| match agreed(number(&c[2]), &c[4], language) {
            Some(words) if !c[2].starts_with('0') || c[2].len() == 1 => format!("{}{words}{}{}", &c[1], &c[3], &c[4]),
            _ => c[0].to_string(),
        })
        .into_owned()
}

pub fn decimals(digits: &str, language: Language) -> String {
    if language == German || digits.len() > 2 || digits.starts_with('0') {
        one_by_one(digits, language)
    } else {
        count(number(digits), language)
    }
}

#[cfg(test)]
mod tests {
    use crate::language::Language::{self, Dutch, German, Italian, Portuguese, Spanish};
    use crate::text::spoken_form;

    fn check(language: Language, cases: &[(&str, &str)]) {
        let wrong: Vec<String> = cases
            .iter()
            .map(|(written, read)| (written, read, spoken_form(written, language)))
            .filter(|(_, read, said)| *read != said)
            .map(|(written, read, said)| format!("\n{written}\n  wanted {read}\n  said   {said}"))
            .collect();
        assert!(wrong.is_empty(), "{}", wrong.concat());
    }

    #[test]
    fn spanish_is_read_as_a_person_does() {
        check(
            Spanish,
            &[
                (
                    "El 14/07/1789 a las 14:30.",
                    "El catorce de julio de mil setecientos ochenta y nueve a las catorce y treinta.",
                ),
                ("Cuesta 12,50 € (25 %).", "Cuesta doce euros con cincuenta, veinticinco por ciento."),
                ("Son 1.250 personas y 3,5 km.", "Son mil doscientas cincuenta personas y tres coma cinco kilómetros."),
                ("El siglo XIX y Felipe II.", "El siglo diecinueve y Felipe segundo."),
                ("CAPÍTULO IV", "Capítulo cuatro."),
                ("El Dr. García, pág. 12, n.º 7.", "El Doctor García, página doce, número siete."),
                ("Hay 1 libro, 21 páginas y 31 días.", "Hay un libro, veintiuna páginas y treinta y un días."),
                ("El 1 de mayo de 2026", "El primero de mayo de dos mil veintiséis."),
                ("Va a 90 km/h con 100 m².", "Va a noventa kilómetros por hora con cien metros cuadrados."),
                ("La 2ª vez, el 3º.", "La segunda vez, el tercero."),
                ("Páginas 10-12, etc.", "Páginas diez a doce, etcétera."),
            ],
        );
    }

    #[test]
    fn german_is_read_as_a_person_does() {
        check(
            German,
            &[
                (
                    "Am 14.07.1789 um 14:30 Uhr.",
                    "Am vierzehnten Juli siebzehnhundert neunundachtzig um vierzehn Uhr dreißig.",
                ),
                ("Es kostet 12,50 € (25 %).", "Es kostet zwölf Euro fünfzig, fünfundzwanzig Prozent."),
                ("Der 1. Mai und das 19. Jahrhundert.", "Der erste Mai und das neunzehnte Jahrhundert."),
                ("Im 19. Jahrhundert", "Im neunzehnten Jahrhundert."),
                (
                    "Dr. Müller, S. 12, Nr. 7, z. B. heute.",
                    "Doktor Müller, Seite zwölf, Nummer sieben, zum Beispiel heute.",
                ),
                ("KAPITEL IV", "Kapitel vier."),
                (
                    "Rund 1.250 Menschen und 3,5 km.",
                    "Rund zwölfhundert fünfzig Menschen und drei Komma fünf Kilometer.",
                ),
                ("Ludwig XIV. war König.", "Ludwig der Vierzehnte war König."),
                ("Das sind 1 Seite und 1 Buch.", "Das sind eine Seite und ein Buch."),
                ("Im Jahr 2026.", "Im Jahr zweitausend sechsundzwanzig."),
                ("5 Mio. Euro usw.", "Fünf Millionen Euro und so weiter."),
            ],
        );
    }

    #[test]
    fn italian_is_read_as_a_person_does() {
        check(
            Italian,
            &[
                (
                    "Il 14/07/1789 alle 14:30.",
                    "Il quattordici luglio mille settecento ottantanove alle quattordici e trenta.",
                ),
                ("Costa 12,50 € (25 %).", "Costa dodici euro e cinquanta, venticinque per cento."),
                ("Il XIX secolo e Vittorio Emanuele II.", "Il diciannovesimo secolo e Vittorio Emanuele secondo."),
                ("CAPITOLO IV", "Capitolo quattro."),
                ("Il Dott. Rossi, pag. 12, n. 7.", "Il Dottor Rossi, pagina dodici, numero sette."),
                (
                    "Sono 1.250 persone e 3,5 km.",
                    "Sono mille duecento cinquanta persone e tre virgola cinque chilometri.",
                ),
                ("C'è 1 pagina, 1 libro.", "C'è una pagina, un libro."),
                ("Il 1° maggio 2026, la 2ª volta.", "Il primo maggio duemila ventisei, la seconda volta."),
            ],
        );
    }

    #[test]
    fn portuguese_is_read_as_a_person_does() {
        check(
            Portuguese,
            &[
                ("Abriu em 1998 às 9:30.", "Abriu em mil novecentos e noventa e oito, às nove e trinta."),
                (
                    "Em 14/07/1789 às 14h30.",
                    "Em quatorze de julho de mil setecentos e oitenta e nove, às quatorze e trinta.",
                ),
                ("Custa R$ 12,50 (25%).", "Custa doze reais e cinquenta, vinte e cinco por cento."),
                ("O século XIX e João VI.", "O século dezenove e João sexto."),
                ("CAPÍTULO IV", "Capítulo quatro."),
                ("O Dr. Silva, pág. 12, n.º 7.", "O Doutor Silva, página doze, número sete."),
                (
                    "São 1.250 pessoas e 3,5 km.",
                    "São mil duzentas e cinquenta pessoas e três vírgula cinco quilômetros.",
                ),
                ("Tem 2 casas e 1 livro.", "Tem duas casas e um livro."),
            ],
        );
    }

    #[test]
    fn dutch_is_read_as_a_person_does() {
        check(
            Dutch,
            &[
                (
                    "Op 14-07-1789 om 14:30 uur.",
                    "Op veertien juli zeventienhonderd negenentachtig om veertien uur dertig.",
                ),
                ("Het kost € 12,50 (25%).", "Het kost twaalf euro vijftig, vijfentwintig procent."),
                ("De 19e eeuw en Willem II.", "De negentiende eeuw en Willem de Tweede."),
                ("HOOFDSTUK IV", "Hoofdstuk vier."),
                (
                    "Dhr. Jansen, blz. 12, nr. 7, bijv. vandaag.",
                    "De heer Jansen, bladzijde twaalf, nummer zeven, bijvoorbeeld vandaag.",
                ),
                (
                    "Er zijn 1.250 mensen en 3,5 km.",
                    "Er zijn twaalfhonderd vijftig mensen en drie komma vijf kilometer.",
                ),
                ("Er is 1 boek.", "Er is een boek."),
            ],
        );
    }

    #[test]
    fn no_digit_is_left() {
        let text = "3.14 v2.1 007 12345678901234 1/7 10-3 5€ 06 12 34 56 78 A4 2nd 1.8.1 €3 mln. 100.000,75";
        for language in super::LANGUAGES {
            let said = spoken_form(text, language);
            assert!(!said.contains(|c: char| c.is_ascii_digit()), "{said}");
        }
    }
}
