use crate::language::Language;
use regex::{Captures, Regex};
use std::sync::LazyLock;

struct Unit {
    sign: &'static str,
    french: [&'static str; 2],
    english: [&'static str; 2],
}

const fn unit(sign: &'static str, french: [&'static str; 2], english: [&'static str; 2]) -> Unit {
    Unit { sign, french, english }
}

const NONE: [&str; 2] = ["", ""];

const UNITS: &[Unit] = &[
    unit("km", ["kilomètre", "kilomètres"], ["kilometer", "kilometers"]),
    unit("cm", ["centimètre", "centimètres"], ["centimeter", "centimeters"]),
    unit("mm", ["millimètre", "millimètres"], ["millimeter", "millimeters"]),
    unit("dm", ["décimètre", "décimètres"], ["decimeter", "decimeters"]),
    unit("nm", ["nanomètre", "nanomètres"], ["nanometer", "nanometers"]),
    unit("m", ["mètre", "mètres"], ["meter", "meters"]),
    unit("kg", ["kilo", "kilos"], ["kilogram", "kilograms"]),
    unit("mg", ["milligramme", "milligrammes"], ["milligram", "milligrams"]),
    unit("g", ["gramme", "grammes"], ["gram", "grams"]),
    unit("t", ["tonne", "tonnes"], NONE),
    unit("ha", ["hectare", "hectares"], ["hectare", "hectares"]),
    unit("cl", ["centilitre", "centilitres"], ["centiliter", "centiliters"]),
    unit("cL", ["centilitre", "centilitres"], ["centiliter", "centiliters"]),
    unit("ml", ["millilitre", "millilitres"], ["milliliter", "milliliters"]),
    unit("mL", ["millilitre", "millilitres"], ["milliliter", "milliliters"]),
    unit("l", ["litre", "litres"], ["liter", "liters"]),
    unit("L", ["litre", "litres"], ["liter", "liters"]),
    unit("h", ["heure", "heures"], ["hour", "hours"]),
    unit("min", ["minute", "minutes"], ["minute", "minutes"]),
    unit("s", ["seconde", "secondes"], ["second", "seconds"]),
    unit("ms", ["milliseconde", "millisecondes"], ["millisecond", "milliseconds"]),
    unit("kWh", ["kilowattheure", "kilowattheures"], ["kilowatt hour", "kilowatt hours"]),
    unit("MW", ["mégawatt", "mégawatts"], ["megawatt", "megawatts"]),
    unit("kW", ["kilowatt", "kilowatts"], ["kilowatt", "kilowatts"]),
    unit("W", ["watt", "watts"], ["watt", "watts"]),
    unit("V", ["volt", "volts"], ["volt", "volts"]),
    unit("Hz", ["hertz", "hertz"], ["hertz", "hertz"]),
    unit("kHz", ["kilohertz", "kilohertz"], ["kilohertz", "kilohertz"]),
    unit("MHz", ["mégahertz", "mégahertz"], ["megahertz", "megahertz"]),
    unit("GHz", ["gigahertz", "gigahertz"], ["gigahertz", "gigahertz"]),
    unit("dB", ["décibel", "décibels"], ["decibel", "decibels"]),
    unit("Ko", ["kilo-octet", "kilo-octets"], NONE),
    unit("Mo", ["mégaoctet", "mégaoctets"], NONE),
    unit("Go", ["gigaoctet", "gigaoctets"], NONE),
    unit("To", ["téraoctet", "téraoctets"], NONE),
    unit("KB", ["kilo-octet", "kilo-octets"], ["kilobyte", "kilobytes"]),
    unit("MB", ["mégaoctet", "mégaoctets"], ["megabyte", "megabytes"]),
    unit("GB", ["gigaoctet", "gigaoctets"], ["gigabyte", "gigabytes"]),
    unit("TB", ["téraoctet", "téraoctets"], ["terabyte", "terabytes"]),
    unit("mph", NONE, ["mile per hour", "miles per hour"]),
    unit("lb", NONE, ["pound", "pounds"]),
    unit("lbs", NONE, ["pound", "pounds"]),
    unit("oz", NONE, ["ounce", "ounces"]),
    unit("ft", NONE, ["foot", "feet"]),
    unit("yd", NONE, ["yard", "yards"]),
];

static MEASURE: LazyLock<Regex> = LazyLock::new(|| {
    let mut signs: Vec<&str> = UNITS.iter().map(|unit| unit.sign).collect();
    signs.sort_by_key(|sign| std::cmp::Reverse(sign.len()));
    let signs = signs.join("|");
    Regex::new(&format!(
        r"(^|[^\w.,/])(\d(?:[\d\s\u{{a0}}\u{{202f}}.,]*\d)?)(\s?)({signs})([²³]?)(?:/({signs})([²³]?))?($|[^\p{{L}}\d'’/²³^])"
    ))
    .expect("valid pattern")
});

fn name(sign: &str, plural: bool, language: Language) -> Option<&'static str> {
    let unit = UNITS.iter().find(|unit| unit.sign == sign)?;
    let names = if language == Language::French { unit.french } else { unit.english };
    Some(names[usize::from(plural)]).filter(|name| !name.is_empty())
}

fn raised(name: &str, power: &str, plural: bool, language: Language) -> Option<String> {
    let s = if plural { "s" } else { "" };
    match (power, language) {
        ("", _) => Some(name.to_string()),
        ("²", Language::French) => Some(format!("{name} carré{s}")),
        ("³", Language::French) => Some(format!("{name} cube{s}")),
        ("²", Language::English) => Some(format!("square {name}")),
        ("³", Language::English) => Some(format!("cubic {name}")),
        _ => None,
    }
}

fn is_plural(number: &str, language: Language) -> bool {
    match language {
        Language::English => number != "1",
        _ => {
            let whole = number.split(',').next().unwrap_or_default();
            whole != "0" && whole != "1"
        }
    }
}

fn measure(c: &Captures, language: Language) -> Option<String> {
    let (number, space, sign) = (&c[2], &c[3], &c[4]);
    if space.is_empty() && matches!(sign, "s" | "t" | "m" | "V") && language == Language::English {
        return None;
    }
    if sign == "h" && language == Language::French && c.get(6).is_none() {
        return None;
    }
    let plural = is_plural(number, language);
    let first = raised(name(sign, plural, language)?, &c[5], plural, language)?;
    let whole = match c.get(6) {
        None => first,
        Some(other) => {
            let per = if language == Language::French { "par" } else { "per" };
            let second =
                raised(name(other.as_str(), false, language)?, c.get(7).map_or("", |m| m.as_str()), false, language)?;
            format!("{first} {per} {second}")
        }
    };
    Some(format!("{}{number} {whole}{}", &c[1], &c[8]))
}

pub fn read_units(text: &str, language: Language) -> String {
    if !matches!(language, Language::English | Language::French) {
        return text.to_string();
    }
    MEASURE.replace_all(text, |c: &Captures| measure(c, language).unwrap_or_else(|| c[0].to_string())).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use Language::{English, French};

    #[test]
    fn units_are_read_in_full() {
        for (text, language, read) in [
            ("à 5 km, puis 1 km.", French, "à 5 kilomètres, puis 1 kilomètre."),
            ("90 km/h", French, "90 kilomètres par heure"),
            ("100 m² et 3 m³", French, "100 mètres carrés et 3 mètres cubes"),
            ("250 g, 20 cl", French, "250 grammes, 20 centilitres"),
            ("1,80 m", French, "1,80 mètre"),
            ("10 mg/ml", English, "10 milligrams per milliliter"),
            ("60 mph and 6 ft", English, "60 miles per hour and 6 feet"),
            ("1 kg", English, "1 kilogram"),
        ] {
            assert_eq!(read_units(text, language), read);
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
        ] {
            assert_eq!(read_units(text, language), text);
        }
    }
}
