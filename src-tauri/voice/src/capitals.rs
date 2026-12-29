use regex::{Captures, Regex};
use std::sync::LazyLock;

const SPELLED: &[&str] = &[
    "ADN", "AI", "API", "ARN", "BCE", "CEO", "CIA", "CPU", "DNA", "EDF", "EU", "FAQ", "FBI", "FMI", "GPU", "IA", "IBM",
    "IMF", "ISBN", "NASA", "NATO", "OCDE", "OECD", "OMS", "ONG", "ONU", "OTAN", "PIB", "RATP", "RNA", "TVA", "UE",
    "UK", "UNESCO", "URL", "URSS", "USA", "USB", "USSR",
];
const SMALL_WORDS: &[&str] = &[
    "À", "AN", "AND", "AT", "AU", "AUX", "BY", "CE", "DE", "DES", "DU", "EN", "ET", "FOR", "IL", "IN", "IS", "IT",
    "LA", "LE", "LES", "ME", "MY", "OF", "ON", "OR", "OU", "PAR", "SUR", "THE", "TO", "UN", "UNE", "WE", "YOU", "EL",
    "LOS", "LAS", "DEL", "CON", "UNA", "SU", "DER", "DIE", "DAS", "UND", "VON", "IM", "ZU", "DI", "CHE", "DA", "NON",
    "PER", "IO", "DO", "DOS", "NO", "NA", "EM", "UM", "UMA", "HET", "EEN", "VAN",
];
const VOWELS: &str = "AEIOUYÀÂÄÉÈÊËÎÏÔÖÙÛÜŒÆÁÍÓÚÃÕÌÒ";
const LONG_WORD: usize = 5;

static RUN: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\b\p{Lu}+(?:(?:[ '’,:&-]|\s[–—:&]\s|[,:]\s)*\b\p{Lu}+)*\b").expect("valid pattern"));
static WORD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\p{Lu}+").expect("valid pattern"));

pub fn read_capitals(text: &str) -> String {
    let whole = !text.chars().any(char::is_lowercase);
    RUN.replace_all(text, |run: &Captures| {
        let run = &run[0];
        let words: Vec<&str> = WORD.find_iter(run).map(|word| word.as_str()).collect();
        let shouted = whole && words.iter().any(|word| is_word(word))
            || words.len() > 1 && words.iter().any(|word| SMALL_WORDS.contains(word) || is_long_word(word))
            || words.iter().all(|word| is_long_word(word));
        if shouted {
            in_sentence_case(run)
        } else {
            run.to_string()
        }
    })
    .into_owned()
}

fn is_word(word: &str) -> bool {
    word.chars().count() > 1 && word.contains(|c| VOWELS.contains(c)) && !SPELLED.contains(&word)
}

fn is_long_word(word: &str) -> bool {
    is_word(word) && word.chars().count() >= LONG_WORD
}

fn in_sentence_case(run: &str) -> String {
    WORD.replace_all(run, |word: &Captures| {
        let first = word.get(0).is_some_and(|found| found.start() == 0);
        let word = &word[0];
        let letter = word.chars().count() == 1;
        if word == "I" || !letter && !is_word(word) {
            return word.to_string();
        }
        let lower = word.to_lowercase();
        if !first {
            return lower;
        }
        let mut letters = lower.chars();
        letters.next().map_or_else(String::new, |initial| initial.to_uppercase().chain(letters).collect())
    })
    .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn words_in_capitals_are_read_as_words() {
        for (text, read) in [
            ("CHAPITRE PREMIER", "Chapitre premier"),
            ("L’ÉTÉ DE LA SNCF", "L’été de la SNCF"),
            ("RÉSUMÉ", "Résumé"),
            ("NOTE", "Note"),
            ("THE GREAT GATSBY", "The great gatsby"),
            ("WHAT I SAW", "What I saw"),
            ("CHAPITRE 4 : LA FUITE", "Chapitre 4 : La fuite"),
            ("IL ÉTAIT UNE FOIS un roi.", "Il était une fois un roi."),
            ("Il ne viendra JAMAIS.", "Il ne viendra Jamais."),
            ("Il a crié : AU SECOURS !", "Il a crié : Au secours !"),
        ] {
            assert_eq!(read_capitals(text), read);
        }
    }

    #[test]
    fn letters_that_are_spelled_stay() {
        for text in
            ["La SNCF et la RATP", "ONU", "PDF", "The NASA report", "Le PIB des USA", "I am here.", "Annexe B", "A"]
        {
            assert_eq!(read_capitals(text), text);
        }
    }
}
