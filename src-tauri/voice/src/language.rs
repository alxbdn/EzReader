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
}

impl Language {
    pub const ALL: [Self; 3] = [Self::English, Self::French, Self::Spanish];

    pub fn code(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::French => "fr",
            Self::Spanish => "es",
        }
    }

    pub fn voices(self) -> &'static [&'static str] {
        match self {
            Self::English => &["jane", "lola"],
            Self::French => &["estelle", "lola"],
            Self::Spanish => &["lola"],
        }
    }

    pub fn rules(self) -> Lang {
        match self {
            Self::English => Lang::En,
            Self::French => Lang::Fr,
            Self::Spanish => Lang::Es,
        }
    }

    pub fn shares_weights(self) -> bool {
        self != Self::English
    }

    pub fn model_config(self) -> &'static str {
        if self.shares_weights() {
            include_str!("../models/full.json")
        } else {
            include_str!("../models/small.json")
        }
    }
}
