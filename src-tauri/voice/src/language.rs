use ptts::preprocess::Lang;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Language {
    #[serde(rename = "en")]
    English,
    #[serde(rename = "fr")]
    French,
}

impl Language {
    pub const ALL: [Self; 2] = [Self::English, Self::French];

    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::French => "fr",
        }
    }

    pub fn voices(self) -> &'static [&'static str] {
        match self {
            Self::English => &["jane", "charles"],
            Self::French => &["estelle", "alex"],
        }
    }

    pub fn rules(self) -> Lang {
        match self {
            Self::English => Lang::En,
            Self::French => Lang::Fr,
        }
    }

    pub fn model_config(self) -> &'static str {
        match self {
            Self::English => include_str!("../models/small.json"),
            Self::French => include_str!("../models/full.json"),
        }
    }
}
