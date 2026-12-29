pub mod capitals;
pub mod counting;
pub mod engine;
pub mod europe;
pub mod language;
pub mod numbers;
pub mod pack;
pub mod protocol;
pub mod roman;
pub mod shorthand;
pub mod text;
pub mod units;

pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
