use crate::language::Language;
use crate::Result;
use ptts::flow_lm::FlowLMConfig;
use ptts::transformer::{LayerAttentionState, StreamingMHAState, StreamingTransformerState};
use std::fs::File;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use xn::nn::VB;
use xn::{CpuDevice, Tensor, CPU};

pub fn weights_file(language: Language) -> String {
    format!("{}.weights", language.code())
}

pub fn tokenizer_file(language: Language) -> String {
    format!("{}.tokenizer.json", language.code())
}

pub fn voice_file(language: Language, voice: &str) -> String {
    format!("{}.{voice}.voice", language.code())
}

pub fn files() -> Vec<String> {
    let mut names = Vec::new();
    for language in Language::ALL {
        names.push(weights_file(language));
        names.push(tokenizer_file(language));
        names.extend(language.voices().iter().map(|voice| voice_file(language, voice)));
    }
    names
}

fn open(path: &Path) -> Result<File> {
    File::open(path).map_err(|e| format!("cannot open {}: {e}", path.display()).into())
}

pub struct Pack {
    folder: PathBuf,
}

impl Pack {
    pub fn new(folder: impl Into<PathBuf>) -> Self {
        Self { folder: folder.into() }
    }

    pub fn missing_files(&self) -> Vec<String> {
        files().into_iter().filter(|name| !self.folder.join(name).is_file()).collect()
    }

    pub fn tokenizer(&self, language: Language) -> Result<ptts::tok::Tok> {
        Ok(ptts::tok::Tok::open(&self.folder.join(tokenizer_file(language)))?)
    }

    pub fn weights(&self, language: Language) -> Result<VB<CpuDevice>> {
        let file = open(&self.folder.join(weights_file(language)))?;
        Ok(VB::load_gguf(BufReader::new(file), CPU)?)
    }

    pub fn voice(
        &self,
        language: Language,
        voice: &str,
        config: &FlowLMConfig,
    ) -> Result<StreamingTransformerState<f32, CpuDevice>> {
        if !language.voices().contains(&voice) {
            return Err(format!("no voice {voice} for {}", language.code()).into());
        }
        let path = self.folder.join(voice_file(language, voice));
        let tensors = VB::load(&[&path], CPU)?;
        let stored_heads = config.num_kv_heads.unwrap_or(config.num_heads);
        let copies = config.num_heads / stored_heads;
        let width = config.attn_dim.unwrap_or(config.d_model) / config.num_heads;
        let layer_states = (0..config.num_layers)
            .map(|layer| {
                let read = |part: &str| -> Result<(Tensor<f32, CpuDevice>, usize)> {
                    let name = format!("{layer}.{part}");
                    let shape = tensors.shape(&name).ok_or_else(|| format!("{} has no {name}", path.display()))?;
                    let frames = shape.dims().get(1).copied().unwrap_or(0);
                    let stored: Tensor<f32, CpuDevice> = tensors.tensor(&name, (1, frames, stored_heads, width))?;
                    let head_per_query = stored
                        .reshape((1, frames, stored_heads, 1, width))?
                        .broadcast_as((1, frames, stored_heads, copies, width))?
                        .contiguous()?
                        .reshape((1, frames, config.num_heads, width))?;
                    Ok((head_per_query, frames))
                };
                let ((k_cache, current_end), (v_cache, _)) = (read("k")?, read("v")?);
                Ok(LayerAttentionState::FlowLm(StreamingMHAState { k_cache, v_cache, current_end, ring: None }))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(StreamingTransformerState { layer_states })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_language_has_its_files() {
        let names = files();
        assert_eq!(names.len(), 7 * 4);
        for voice in ["fr.victoire.voice", "fr.arthur.voice", "en.violet.voice", "pt.cristina.voice", "nl.kees.voice"] {
            assert!(names.contains(&voice.to_string()), "{voice}");
        }
    }

    #[test]
    fn an_empty_folder_misses_every_file() {
        let pack = Pack::new(std::env::temp_dir().join("ezreader-no-voices"));
        assert_eq!(pack.missing_files(), files());
    }
}
