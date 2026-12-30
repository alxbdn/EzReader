use crate::language::Language;
use regex::{Captures, Regex};
use std::sync::LazyLock;

const ENDINGS: &str =
    "com|org|net|info|gov|gouv|edu|int|eu|fr|de|es|it|pt|nl|be|ch|ca|uk|us|io|ai|tv|me|co|app|dev|br|at|\
lu|mc|re|bzh|pl|se|no|dk|fi|ie|jp|cn|ru|in|au|nz|mx|ar";
const FILES: &str = "pdf|docx?|xlsx?|pptx?|odt|txt|csv|epub|zip|exe|html?|jpe?g|png|gif|svg|mp3|mp4|json|js";
const FRENCH_LETTERS: &str =
    "a,bé,cé,dé,e,èf,gé,ache,i,ji,ka,èl,èm,èn,o,pé,ku,ère,èsse,té,u,vé,double vé,ixe,i grec,zède";
const ITALIAN_LETTERS: &str =
    "a,bi,ci,di,e,effe,gi,acca,i,i lunga,cappa,elle,emme,enne,o,pi,cu,erre,esse,ti,u,vu,doppia vu,ics,ipsilon,zeta";
const DUTCH_LETTERS: &str =
    "aa,bee,cee,dee,ee,ef,gee,haa,ie,jee,kaa,el,em,en,oo,pee,kuu,er,es,tee,uu,vee,wee,iks,griekse ij,zet";
const MARKS_AFTER: [char; 7] = ['.', ',', ';', ':', '!', '?', '…'];
const LONGEST_FOLDER: usize = 20;

fn pattern(source: &str) -> Regex {
    Regex::new(&source.replace("ENDINGS", ENDINGS).replace("FILES", FILES)).expect("valid pattern")
}

static TOKEN: LazyLock<Regex> = LazyLock::new(|| pattern(r#"[^\s()\[\]{}<>«»“”"'‘’]+"#));
static DOI: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(?i:(?:https?://)?(?:dx\.)?doi\.org/|doi:)10\.\d+/\S+$"));
static DOI_NUMBER: LazyLock<Regex> = LazyLock::new(|| pattern(r"^10\.\d{4,}/\S+$"));
static BARE_ENDING: LazyLock<Regex> = LazyLock::new(|| pattern(r"^\.((?i:ENDINGS|FILES))(?:-(\p{L}+))?$"));
static MAIL: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(?:mailto:)?([\w.+-]+)@((?:[\p{L}\d-]+\.)+)(\p{L}{2,24})$"));
static SITE: LazyLock<Regex> = LazyLock::new(|| {
    pattern(r"^((?i:(?:https?|ftp)://(?:www\.)?|www\.))?((?:[\p{L}\d-]+\.)+)(\p{L}{2,24})(?::\d+)?([/?#]\S*)?$")
});
static KNOWN_ENDING: LazyLock<Regex> = LazyLock::new(|| pattern(r"^(?:ENDINGS|COM|ORG|NET)$"));
static FILE: LazyLock<Regex> = LazyLock::new(|| pattern(r"^([\p{L}\d][\p{L}\d_.-]*)\.((?i:FILES))$"));

fn letters(word: &str, language: Language) -> String {
    let names = match language {
        Language::French => FRENCH_LETTERS,
        Language::Italian => ITALIAN_LETTERS,
        Language::Dutch => DUTCH_LETTERS,
        _ => return word.chars().map(|c| c.to_uppercase().to_string()).collect::<Vec<_>>().join("-"),
    };
    let named = |c: char| {
        let at = (c.to_ascii_lowercase() as usize).wrapping_sub('a' as usize);
        names.split(',').nth(at).map_or_else(|| c.to_string(), str::to_string)
    };
    word.chars().map(named).collect::<Vec<_>>().join(" ")
}

fn part(word: &str, language: Language) -> String {
    let said_as_a_word = word.chars().count() > 2 && word.to_lowercase().contains(|c| "aeiouyéèêàâîïôûù".contains(c));
    let short = word.chars().all(|c| c.is_ascii_alphanumeric()) && word.len() <= 5;
    let number = word.chars().all(|c| c.is_ascii_digit());
    if said_as_a_word || !short || number {
        word.to_string()
    } else {
        letters(word, language)
    }
}

fn site(labels: &str, ending: &str, language: Language) -> String {
    let marks = language.rules().special_chars();
    let named = |label: &str| {
        let words: Vec<String> = label.split('-').map(|word| part(word, language)).collect();
        words.join(&format!(" {} ", marks.dash))
    };
    let labels = labels.split('.').filter(|label| !label.is_empty()).map(named);
    let all: Vec<String> = labels.chain([part(ending, language)]).collect();
    all.join(&format!(" {} ", marks.dot))
}

fn folders(path: &str, language: Language) -> String {
    let names: Vec<&str> = path.split('/').filter(|name| !name.is_empty()).collect();
    let readable = |name: &&str| name.len() <= LONGEST_FOLDER && name.chars().all(|c| c.is_alphabetic() || c == '-');
    if names.len() > 2 || !names.iter().all(readable) {
        return String::new();
    }
    let slash = language.rules().special_chars().slash;
    names.iter().map(|name| format!(" {slash} {}", name.replace('-', " "))).collect()
}

fn mail_name(name: &str, language: Language) -> String {
    let marks = language.rules().special_chars();
    name.replace('.', &format!(" {} ", marks.dot))
        .replace('-', &format!(" {} ", marks.dash))
        .replace('_', &format!(" {} ", marks.underscore))
        .replace('+', &format!(" {} ", marks.plus))
}

fn address(token: &str, language: Language) -> Option<String> {
    let marks = language.rules().special_chars();
    if DOI.is_match(token) || token.eq_ignore_ascii_case("doi") {
        return Some(letters("doi", language));
    }
    if DOI_NUMBER.is_match(token) {
        return Some(String::new());
    }
    if let Some(c) = BARE_ENDING.captures(token) {
        let word = c.get(2).map_or_else(String::new, |word| format!(" {}", word.as_str()));
        return Some(format!("{} {}{word}", marks.dot, part(&c[1].to_lowercase(), language)));
    }
    if let Some(c) = MAIL.captures(token) {
        return Some(format!("{} {} {}", mail_name(&c[1], language), marks.at, site(&c[2], &c[3], language)));
    }
    if let Some(c) = SITE.captures(token) {
        if c.get(1).is_some() || KNOWN_ENDING.is_match(&c[3]) {
            let path = c.get(4).map_or_else(String::new, |path| folders(path.as_str(), language));
            return Some(site(&c[2], &c[3].to_lowercase(), language) + &path);
        }
    }
    let c = FILE.captures(token)?;
    Some(format!("{} {} {}", c[1].replace('_', " "), marks.dot, part(&c[2].to_lowercase(), language)))
}

pub fn read_addresses(text: &str, language: Language) -> String {
    let read = |token: &Captures| {
        let body = token[0].trim_end_matches(MARKS_AFTER);
        address(body, language).map_or_else(|| token[0].to_string(), |read| read + &token[0][body.len()..])
    };
    TOKEN.replace_all(text, read).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::spoken_form;
    use Language::{Dutch, English, French, German, Italian, Portuguese, Spanish};

    #[test]
    fn an_address_is_read_as_a_person_says_it() {
        for (written, spoken) in [
            ("Allez sur doctolib.fr pour réserver.", "Allez sur doctolib point èf ère pour réserver."),
            ("Wikipedia.org est utile.", "Wikipedia point org est utile."),
            ("Voir www.has-sante.fr ici.", "Voir has tiret sante point èf ère ici."),
            ("Voir https://www.ameli.fr/.", "Voir ameli point èf ère."),
            ("Sur leboncoin.fr/annonces, tout.", "Sur leboncoin point èf ère slash annonces, tout."),
            ("Voir https://www.ameli.fr/a/b/pdf_2021.pdf ici.", "Voir ameli point èf ère ici."),
            ("impots.gouv.fr (rubrique)", "Impots point gouv point èf ère, rubrique."),
            ("Le site de l’ameli.fr, d'oms.org.", "Le site de l'ameli point èf ère, d'oms point org."),
            ("Mail : jean.dupont@example.com", "Mail, jean point dupont arobaze example point com."),
            ("Ouvrez rapport_final.pdf.", "Ouvrez rapport final point pé dé èf."),
        ] {
            assert_eq!(spoken_form(written, French), spoken);
        }
    }

    #[test]
    fn an_ending_alone_does_not_spell_the_word_before() {
        for (language, written, spoken) in [
            (French, "Les sites en .fr et en .org.", "Les sites en point èf ère et en point org."),
            (French, "Un « .fr » ou .com.", "Un point èf ère ou point com."),
            (English, "The .org and .fr sites.", "The dot org and dot F-R sites."),
            (German, "Die .de-Domain hier.", "Die Punkt D-E Domain hier."),
            (Spanish, "El .es es corto.", "El punto E-S es corto."),
            (Italian, "Il .it qui.", "Il punto i ti qui."),
            (Portuguese, "O .pt aqui.", "O ponto P-T aqui."),
            (Dutch, "De .nl hier.", "De punt en el hier."),
        ] {
            assert_eq!(spoken_form(written, language), spoken);
        }
    }

    #[test]
    fn the_number_of_an_article_is_not_read() {
        assert_eq!(spoken_form("See doi:10.1001/jama.2020.1585 now.", English), "See D-O-I now.");
        assert_eq!(spoken_form("See https://doi.org/10.1001/jama.2020.1585.", English), "See D-O-I.");
        assert_eq!(spoken_form("10.1001/jama.2020.1585", English), "");
    }

    #[test]
    fn ordinary_words_are_not_addresses() {
        for text in ["Il part.Le chien reste.", "3.14", "J.-C. et M. Dupont", "fin.", "...", "p.12", "et/ou", "U.S.A."]
        {
            assert_eq!(read_addresses(text, French), text);
        }
    }
}
