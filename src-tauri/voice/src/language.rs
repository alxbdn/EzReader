use ptts::preprocess::Lang;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Language {
    #[serde(rename = "en")]
    English,
    #[serde(rename = "fr")]
    French,
    #[serde(rename = "es")]
    Spanish,
    #[serde(rename = "de")]
    German,
    #[serde(rename = "it")]
    Italian,
    #[serde(rename = "pt")]
    Portuguese,
    #[serde(rename = "nl")]
    Dutch,
}

impl Language {
    pub const ALL: [Self; 7] =
        [Self::English, Self::French, Self::Spanish, Self::German, Self::Italian, Self::Portuguese, Self::Dutch];

    pub fn code(self) -> &'static str {
        self.pick(["en", "fr", "es", "de", "it", "pt", "nl"])
    }

    pub fn pick<T: Copy>(self, choices: [T; 7]) -> T {
        choices[self as usize]
    }

    pub fn voices(self) -> &'static [&'static str] {
        match self {
            Self::English => &["violet", "oliver"],
            Self::French => &["victoire", "arthur"],
            Self::Spanish => &["maria", "pablo"],
            Self::German => &["heidi", "hans"],
            Self::Italian => &["bianca", "mario"],
            Self::Portuguese => &["cristina", "joao"],
            Self::Dutch => &["anneke", "kees"],
        }
    }

    pub fn rules(self) -> Lang {
        self.pick([Lang::En, Lang::Fr, Lang::Es, Lang::De, Lang::It, Lang::Pt, Lang::Nl])
    }

    pub fn accented_letters(self) -> &'static str {
        self.pick([
            "àáâãäåçèéêëíîïñóôöøùúûü",
            "àâäçèéêëîïôöùûüœæÿ",
            "áéíñóúü",
            "äöüß",
            "àèéìíòùú",
            "àáâãçéêíóôõú",
            "éêë",
        ])
    }
}

pub const MODEL_CONFIG: &str = include_str!("../models/full.json");
