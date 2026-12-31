use crate::language::Language;
use crate::numbers::{english_year, in_words, one_by_one, ordinal};
use regex::{Captures, Regex};
use std::sync::LazyLock;

type Reading = fn(&Captures) -> String;

struct Shorthand {
    pattern: Regex,
    reading: Reading,
}

const MONTHS: &str = "January|February|March|April|May|June|July|August|September|October|November|December";
const SHORT_MONTHS: [(&str, &str); 12] = [
    ("Jan", "January"),
    ("Feb", "February"),
    ("Mar", "March"),
    ("Apr", "April"),
    ("Jun", "June"),
    ("Jul", "July"),
    ("Aug", "August"),
    ("Sept", "September"),
    ("Sep", "September"),
    ("Oct", "October"),
    ("Nov", "November"),
    ("Dec", "December"),
];
const FEMININE: &str = "page|fois|heure|minute|seconde|semaine|journée|année|personne|femme|fille|ligne|partie|figure|\
question|réponse|section|table|voiture|maison|ville|image|lettre|tonne|étape|étoile|marche|pièce|place|porte|voix|chose|cuillère|\
\\p{L}*calorie|\\p{L}*mole|\\p{L}+seconde|\\p{L}+(?:tion|sion|ité|ette|ance|ence)";

static ENGLISH: LazyLock<Vec<Shorthand>> = LazyLock::new(|| {
    compile(&[
        (r"(^|[^\w.,$€£])(\d[\d,]*(?:\.\d+)?)\s?([€£])\B", |c| format!("{}{}{}", &c[1], &c[3], &c[2])),
        (r"\bpp\.\s*(\d)", |c| format!("pages {}", &c[1])),
        (r"\b(?:p\.\s*|p\s)(\d)", |c| format!("page {}", &c[1])),
        (r"\b([Cc]f\.?|[Ss]ee) p(\d)", |c| format!("{} page {}", &c[1], &c[2])),
        (r"\b[Cc]f(?:\.\s*|\s)(\w)", |c| format!("see {}", &c[1])),
        (r"\b([Cc])hap\.\s*(\w)", |c| format!("{}hapter {}", &c[1], &c[2])),
        (r"\b([Ff])ig\.\s*(\d)", |c| format!("{}igure {}", &c[1], &c[2])),
        (r"\b([Vv])ol\.\s*(\w)", |c| format!("{}olume {}", &c[1], &c[2])),
        (r"\b[Nn]o\.\s*(\d)", |c| format!("number {}", &c[1])),
        (r"\s*&\s*", |_| " and ".into()),
        (r"(\d)\^\{?(\d+)\}?", |c| format!("{} to the power of {}", &c[1], &c[2])),
        (r"(\d)\s*([apAP])\.?[mM]\b\.?", |c| format!("{} {}M", &c[1], c[2].to_uppercase())),
        (r"\b(\d{1,2}):00\s([AP]M)\b", |c| format!("{} {}", &c[1], &c[2])),
        (r"\b(\d{1,2}):00\b", |c| format!("{} o'clock", &c[1])),
        (r"\b(\d{1,2}):0([1-9])\b", |c| format!("{} oh {}", &c[1], &c[2])),
        (r"\b(\d{1,2}):([1-5]\d)\b", |c| format!("{} {}", &c[1], &c[2])),
        (r"\b(\d{1,2}):(\d)\b", |c| format!("{} to {}", &c[1], &c[2])),
        (r"\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s(\d)", |c| format!("{} {}", month(&c[1]), &c[2])),
        (r"(\d)\s(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\b\.?", |c| format!("{} {}", &c[1], month(&c[2]))),
        (r"(\d)\s?%", |c| format!("{} percent", &c[1])),
        (r"(^|[^\w.$€£])(\d[\d,]*)\.(\d+)($|[^\w.]|\.($|\D))", |c| {
            format!("{}{} point {}{}", &c[1], &c[2], one_by_one(&c[3], Language::English), &c[4])
        }),
        (r"\b(\d{4})-(\d{2})-(\d{2})\b", |c| english_date(&c[2], &c[3], &c[1])),
        (r"\b(\d{1,2})/(\d{1,2})/(\d{4})\b", |c| match (number(&c[1]), number(&c[2])) {
            (1..=12, 13..=31) => english_date(&c[1], &c[2], &c[3]),
            (13..=31, 1..=12) => english_date(&c[2], &c[1], &c[3]),
            _ => format!("{}, {}, {}", &c[1], &c[2], &c[3]),
        }),
        (r"\b(MONTHS)\s(\d{1,2})(?:st|nd|rd|th)?\b(,?\s\d{4}\b)?", |c| {
            format!(
                "{} {}{}",
                &c[1],
                ordinal(number(&c[2]), Language::English),
                c.get(3).map_or("", |year| year.as_str())
            )
        }),
        (r"\b(?:([Tt]he)\s)?(\d{1,2})(?:st|nd|rd|th)?\s(?:of\s)?(MONTHS)\b", |c| {
            let the = c.get(1).map_or("the", |the| the.as_str());
            format!("{the} {} of {}", ordinal(number(&c[2]), Language::English), &c[3])
        }),
        (r"\b(\d{1,4})(?:st|nd|rd|th)\b", |c| ordinal(number(&c[1]), Language::English)),
        (r"\b(1\d|20)(\d)0s\b", |c| plural_tens(&english_year(number(&format!("{}{}0", &c[1], &c[2]))))),
        (r"['’]?\b([2-9]0)s\b", |c| plural_tens(&in_words(number(&c[1]), Language::English))),
        (r"(^|[^\w/.-])(\d{1,4})\s?[–-]\s?(\d{1,4})($|[^\w/–-])", |c| {
            let (from, to) = (&c[2], &c[3]);
            let grows = number(from) < number(to) && (from.len() == to.len() || to.len() <= 3 && from.len() < to.len());
            let short_year = from.len() == 4 && to.len() == 2;
            let word = if grows || short_year { "to" } else { "-" };
            let gap = if word == "to" { " " } else { "" };
            format!("{}{from}{gap}{word}{gap}{to}{}", &c[1], &c[4])
        }),
        (r"\b24/7\b", |_| "24 7".into()),
        (r"(^|[^\d/])(\d{1,3})/(\d{1,3})($|[^\d/])", |c| {
            format!("{}{}{}", &c[1], english_fraction(number(&c[2]), number(&c[3])), &c[4])
        }),
        (r"\(?\b(\d{3})\)?[\s.-](\d{3})[.-](\d{4})\b", |c| spelled_groups(&[&c[1], &c[2], &c[3]])),
        (r"([$€£])1($|[^\d.,]|[.,]\D)", |c| format!("one {}{}", currency(&c[1]), &c[2])),
        (r"(^|[^\w$€£.,])(1[1-9]\d\d|10[1-9]\d|20\d\d)($|[^\w.,%€]|[.,]($|\D))", |c| {
            format!("{}{}{}", &c[1], english_year(number(&c[2])), &c[3])
        }),
    ])
});

static FRENCH: LazyLock<Vec<Shorthand>> = LazyLock::new(|| {
    compile(&[
        (r"\b24\s?h(?:eures)?\s?/\s?24\b", |_| "24 heures sur 24".into()),
        (r"\b7\s?j(?:ours)?\s?/\s?7\b", |_| "7 jours sur 7".into()),
        (r"\bMM\.\s(\p{Lu})", |c| format!("Messieurs {}", &c[1])),
        (r"\bDr\.?\s(\p{Lu})", |c| format!("Docteur {}", &c[1])),
        (r"\bPr\.?\s(\p{Lu})", |c| format!("Professeur {}", &c[1])),
        (r"\bMe\s(\p{Lu}\p{Ll})", |c| format!("Maître {}", &c[1])),
        (r"\bSt([\s-])(\p{Lu}\p{Ll})", |c| format!("Saint{}{}", &c[1], &c[2])),
        (r"\bSte([\s-])(\p{Lu}\p{Ll})", |c| format!("Sainte{}{}", &c[1], &c[2])),
        (r"\b[Pp](?:ar\s|\.\s?)ex\.", |_| "par exemple".into()),
        (r"\bc\.?-?à-?d\b\.?", |_| "c'est-à-dire".into()),
        (r"\b([Ee])nv\.\s?(\d)", |c| format!("{}nviron {}", &c[1], &c[2])),
        (r"\b([Mm])ax\.\s?(\d)", |c| format!("{}aximum {}", &c[1], &c[2])),
        (r"\b([Mm])in\.\s?(\d)", |c| format!("{}inimum {}", &c[1], &c[2])),
        (r"\b([Tt])él\.", |c| format!("{}éléphone", &c[1])),
        (r"\b([Vv])it\.\s?(\p{Lu})", |c| format!("{}itamine {}", &c[1], &c[2])),
        (r"(\d)\s?hab\.", |c| format!("{} habitants", &c[1])),
        (r"\bN\.\s?B\.", |_| "Nota bene".into()),
        (r"\bRDV\b", |_| "rendez-vous".into()),
        (r"\bSVP\b", |_| "s'il vous plaît".into()),
        (r"\bav\.\s?J\.?-?\s?C\.?", |_| "avant Jésus-Christ".into()),
        (r"\bapr\.\s?J\.?-?\s?C\.?", |_| "après Jésus-Christ".into()),
        (r"(\d\s?[hH]\s?(?:[0-5]\d)?)\s?[–-]\s?(\d{1,2}\s?[hH])", |c| format!("{} à {}", &c[1], &c[2])),
        (r"\b([01]?\d|2[0-3])\s?(?:h|H|:)\s?([0-5]\d)(?:\s?min(?:utes)?)?\b", |c| french_time(&c[1], &c[2])),
        (r"\b([01]?\d|2[0-3])\s?h\b", |c| french_time(&c[1], "00")),
        (r"\b1\s?er\b", |_| "premier".into()),
        (r"\b1(?:re|ère)\b", |_| "première".into()),
        (r"\b2nd(e?)\b", |c| format!("second{}", &c[1])),
        (r"\b(\d{1,4})(?:es|e|è|èmes?|emes?)\b", |c| ordinal(number(&c[1]), Language::French)),
        (r"\bpp\.\s*(\d)", |c| format!("pages {}", &c[1])),
        (r"\bp(?:\.\s*|\s?)(\d{1,4})\b", |c| format!("page {}", &c[1])),
        (r"\b([Cc])hap\.\s*(\w)", |c| format!("{}hapitre {}", &c[1], &c[2])),
        (r"\b([Ff])ig\.\s*(\d)", |c| format!("{}igure {}", &c[1], &c[2])),
        (r"\b([Aa])rt\.\s*(\w)", |c| format!("{}rticle {}", &c[1], &c[2])),
        (r"\b([Vv])ol\.\s*(\w)", |c| format!("{}olume {}", &c[1], &c[2])),
        (r"\bN(?:os|°s|ᵒˢ)\s*(\d)", |c| format!("Numéros {}", &c[1])),
        (r"\bn(?:os|°s|ᵒˢ)\s*(\d)", |c| format!("numéros {}", &c[1])),
        (r"\bN[°ºo]\s*(\d)", |c| format!("Numéro {}", &c[1])),
        (r"\bn[°ºo]\s*(\d)", |c| format!("numéro {}", &c[1])),
        (r"\b[Cc]f(?:\.\s*|\s)(\w)", |c| format!("voir {}", &c[1])),
        (r"(\d)\s*%", |c| format!("{} pour cent", &c[1])),
        (r"\s*&\s*", |_| " et ".into()),
        (r"(\d)\^\{?(\d+)\}?", |c| format!("{} puissance {}", &c[1], &c[2])),
        (r"(\d),(\d{4,})\b", |c| format!("{} virgule {}", &c[1], one_by_one(&c[2], Language::French))),
        (r"\b(\d{4})-(\d{2})-(\d{2})\b", |c| format!("{}/{}/{}", &c[3], &c[2], &c[1])),
        (r"\b0(\d)[\s.](\d\d)[\s.](\d\d)[\s.](\d\d)[\s.](\d\d)\b", |c| {
            format!("zéro {}, {}, {}, {}, {}", &c[1], &c[2], &c[3], &c[4], &c[5])
        }),
        (r"\b(\d{1,3})\.(\d{3})\.(\d{3})\b", |c| format!("{}{}{}", &c[1], &c[2], &c[3])),
        (r"(^|[^\d/])(\d{1,3})/(\d{1,3})($|[^\d/])", |c| {
            format!("{}{}{}", &c[1], french_fraction(number(&c[2]), number(&c[3])), &c[4])
        }),
        (r"½\s(tasse|heure|journée|page|bouteille|livre)", |c| format!("une demi-{}", &c[1])),
        (r"(^|[^\d\s,.-]\s?|[^\d\s]\s)1\s?([€$£])", |c| format!("{}un {}", &c[1], currency(&c[2]))),
        (r"(^|[^\d\s,./-]\s?|[^\d\s]\s|\d[\d\s]*)1\s(FEMININE)(s?)\b", |c| french_feminine(c)),
    ])
});

pub fn starts_with_month(text: &str) -> bool {
    MONTHS.split('|').any(|month| text.starts_with(month))
}

fn compile(entries: &[(&str, Reading)]) -> Vec<Shorthand> {
    entries
        .iter()
        .map(|&(pattern, reading)| {
            let pattern = pattern.replace("MONTHS", MONTHS).replace("FEMININE", FEMININE);
            Shorthand { pattern: Regex::new(&pattern).expect("valid pattern"), reading }
        })
        .collect()
}

pub fn expand(text: &str, language: Language) -> String {
    let shorthands = match language {
        Language::English => &ENGLISH,
        Language::French => &FRENCH,
        _ => return crate::europe::expand(text, language),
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

fn french_feminine(c: &Captures) -> String {
    let before = &c[1];
    let digits: String = format!("{before}1").chars().filter(char::is_ascii_digit).collect();
    let (count, plural) = (number(&digits), !c[3].is_empty());
    let numbered = digits.len() == 1;
    if numbered && plural || !numbered && (count % 100 == 11 || !plural) || digits.len() > 12 {
        return c[0].to_string();
    }
    let kept: String = if numbered { before.to_string() } else { String::new() };
    format!("{kept}{}e {}{}", in_words(count, Language::French), &c[2], &c[3])
}

fn french_fraction(top: u64, bottom: u64) -> String {
    let count = in_words(top, Language::French);
    let s = if top > 1 { "s" } else { "" };
    match (top, bottom) {
        (1, 2) => "un demi".to_string(),
        (1 | 2, 3) => format!("{count} tiers"),
        (1 | 3, 4) => format!("{count} quart{s}"),
        (1..=9, 5 | 6 | 8 | 10 | 100) if top < bottom => {
            format!("{count} {}{s}", ordinal(bottom, Language::French))
        }
        _ => format!("{top} sur {bottom}"),
    }
}

fn english_fraction(top: u64, bottom: u64) -> String {
    let count = in_words(top, Language::English);
    let s = if top > 1 { "s" } else { "" };
    match (top, bottom) {
        (1, 2) => "one half".to_string(),
        (1 | 3, 4) => format!("{count} quarter{s}"),
        (1..=9, 3 | 5 | 6 | 8 | 10 | 100) if top < bottom => {
            format!("{count} {}{s}", ordinal(bottom, Language::English))
        }
        _ => format!("{top} over {bottom}"),
    }
}

fn english_date(month: &str, day: &str, year: &str) -> String {
    match MONTHS.split('|').nth((number(month) as usize).wrapping_sub(1)) {
        Some(name) => format!("{name} {}, {year}", number(day)),
        None => format!("{year}, {month}, {day}"),
    }
}

fn month(short: &str) -> &'static str {
    SHORT_MONTHS.iter().find(|(name, _)| *name == short).map_or("", |(_, name)| name)
}

fn plural_tens(words: &str) -> String {
    words.strip_suffix('y').map_or_else(|| format!("{words}s"), |stem| format!("{stem}ies"))
}

fn currency(sign: &str) -> &'static str {
    match sign {
        "€" => "euro",
        "£" => "pound",
        _ => "dollar",
    }
}

fn spelled_groups(groups: &[&str]) -> String {
    groups.iter().map(|digits| one_by_one(digits, Language::English)).collect::<Vec<_>>().join(", ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French};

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
            ("(cf p91 pour les huiles)", "(voir page 91 pour les huiles)"),
            ("(cf p 91)", "(voir page 91)"),
            ("n° 7", "numéro 7"),
            ("25 %", "25 pour cent"),
            ("Dupont & fils", "Dupont et fils"),
            ("de 10h30-12h", "de dix heures trente à douze heures"),
            ("1 h 30 min", "une heure trente"),
            ("la 2nde guerre", "la seconde guerre"),
            ("Nos 5 et 6", "Numéros 5 et 6"),
            ("2021-05-03", "03/05/2021"),
            ("1.234.567 habitants", "1234567 habitants"),
            ("3/4 et 1/2", "trois quarts et un demi"),
            ("7/20", "7 sur 20"),
            ("06 12 34 56 78", "zéro 6, 12, 34, 56, 78"),
            ("10^6", "10 puissance 6"),
            ("en 52 av. J.-C.", "en 52 avant Jésus-Christ"),
            ("Ça coûte 1 €", "Ça coûte un euro"),
            ("il y a 1 page et 21 pages", "il y a une page et vingt et une pages"),
            ("11 pages", "11 pages"),
            ("24h/24, 7j/7", "24 heures sur 24, 7 jours sur 7"),
            ("le Dr Martin, le Pr Durand et Me Petit", "le Docteur Martin, le Professeur Durand et Maître Petit"),
            ("rue St Pierre, à Ste-Marie", "rue Saint Pierre, à Sainte-Marie"),
            ("p. ex. ceci, c.-à-d. cela", "par exemple ceci, c'est-à-dire cela"),
            ("env. 10 personnes, max. 5", "environ 10 personnes, maximum 5"),
            ("la vit. D, RDV demain", "la vitamine D, rendez-vous demain"),
            ("1 kilocalorie et 1 unité", "une kilocalorie et une unité"),
        ] {
            assert_eq!(expand(written, French), read);
        }
    }

    #[test]
    fn english_shorthand_is_read_in_full() {
        assert_eq!(expand("Fig. 2, p. 12", English), "Figure 2, page 12");
        assert_eq!(expand("pp. 3 & 4", English), "pages 3 and 4");
        assert_eq!(expand("(cf p91), see p 12", English), "(see page 91), see page 12");
        for (written, read) in [
            ("on July 14, 1789", "on July fourteenth, seventeen eighty-nine"),
            ("on 14 July 1789", "on the fourteenth of July seventeen eighty-nine"),
            ("on the 14th of July", "on the fourteenth of July"),
            ("07/14/1789", "July fourteenth, seventeen eighty-nine"),
            ("2021-05-03", "May third, twenty twenty-one"),
            ("Dec. 25", "December twenty-fifth"),
            ("In 1905, in 2005.", "In nineteen oh five, in two thousand five."),
            ("1914-1918", "nineteen fourteen to nineteen eighteen"),
            ("the 1980s and the '90s", "the nineteen eighties and the nineties"),
            ("the 19th century", "the nineteenth century"),
            ("pages 9-12", "pages 9 to 12"),
            ("a score of 3-1", "a score of 3-1"),
            ("3/4 cup, 1/2", "three quarters cup, one half"),
            ("open 24/7", "open 24 7"),
            ("at 9:05, at 10:30 a.m.", "at 9 oh 5, at 10 30 AM"),
            ("7:00 PM", "7 PM"),
            ("555-123-4567", "five five five, one two three, four five six seven"),
            ("$1 or $1500", "one dollar or $1500"),
            ("5€, 12.50 £", "€5, £12.50"),
            ("5€ 6€", "€5 €6"),
            ("1€ each", "one euro each"),
            ("$5 and €5", "$5 and €5"),
        ] {
            assert_eq!(expand(written, English), read);
        }
    }

    #[test]
    fn ordinary_words_are_left_alone() {
        for text in ["Il est venu p. exemple.", "Une 2CV verte", "Le chapitre premier"] {
            assert_eq!(expand(text, French), text);
        }
    }
}
