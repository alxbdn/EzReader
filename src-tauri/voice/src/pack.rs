use crate::language::Language;
use crate::Result;
use ptts::flow_lm::FlowLMConfig;
use ptts::transformer::{LayerAttentionState, StreamingMHAState, StreamingTransformerState};
use std::fs::File;
use std::io::{BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use xn::nn::var_builder::Reader;
use xn::nn::VB;
use xn::{CpuDevice, Tensor, CPU};

pub const COMMON_FILE: &str = "common.weights";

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
    let mut names = vec![COMMON_FILE.to_string()];
    for language in Language::ALL {
        names.push(weights_file(language));
        names.push(tokenizer_file(language));
        names.extend(language.voices().iter().map(|voice| voice_file(language, voice)));
    }
    names
}

pub struct JoinedFiles {
    head: BufReader<File>,
    tail: BufReader<File>,
    head_len: u64,
    tail_len: u64,
    position: u64,
}

impl JoinedFiles {
    pub fn open(head: &Path, tail: &Path) -> Result<Self> {
        let (head, tail) = (open(head)?, open(tail)?);
        let (head_len, tail_len) = (head.metadata()?.len(), tail.metadata()?.len());
        Ok(Self { head: BufReader::new(head), tail: BufReader::new(tail), head_len, tail_len, position: 0 })
    }
}

impl Read for JoinedFiles {
    fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
        let count = if self.position < self.head_len {
            let room = (self.head_len - self.position).min(buffer.len() as u64) as usize;
            self.head.read(&mut buffer[..room])?
        } else {
            self.tail.read(buffer)?
        };
        self.position += count as u64;
        Ok(count)
    }
}

impl Seek for JoinedFiles {
    fn seek(&mut self, target: SeekFrom) -> std::io::Result<u64> {
        let position = match target {
            SeekFrom::Start(offset) => Some(offset),
            SeekFrom::Current(offset) => self.position.checked_add_signed(offset),
            SeekFrom::End(offset) => (self.head_len + self.tail_len).checked_add_signed(offset),
        };
        let position = position.ok_or(std::io::ErrorKind::InvalidInput)?;
        self.head.seek(SeekFrom::Start(position.min(self.head_len)))?;
        self.tail.seek(SeekFrom::Start(position.saturating_sub(self.head_len)))?;
        self.position = position;
        Ok(position)
    }
}

impl Reader for JoinedFiles {}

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
        let own = self.folder.join(weights_file(language));
        if language.shares_weights() {
            let joined = JoinedFiles::open(&own, &self.folder.join(COMMON_FILE))?;
            return Ok(VB::load_gguf(joined, CPU)?);
        }
        Ok(VB::load_gguf(BufReader::new(open(&own)?), CPU)?)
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
    fn two_files_read_as_one() {
        let folder = std::env::temp_dir().join(format!("ezreader-joined-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        let (head, tail) = (folder.join("head"), folder.join("tail"));
        std::fs::write(&head, b"0123456").unwrap();
        std::fs::write(&tail, b"789abc").unwrap();
        let mut joined = JoinedFiles::open(&head, &tail).unwrap();
        let mut all = String::new();
        joined.read_to_string(&mut all).unwrap();
        assert_eq!(all, "0123456789abc");
        let mut four = [0; 4];
        joined.seek(SeekFrom::Start(5)).unwrap();
        joined.read_exact(&mut four).unwrap();
        assert_eq!(&four, b"5678");
        joined.seek(SeekFrom::End(-2)).unwrap();
        joined.read_exact(&mut four[..2]).unwrap();
        assert_eq!(&four[..2], b"bc");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn every_language_has_its_files() {
        let names = files();
        assert_eq!(names.len(), 1 + 3 * 2 + 5);
        assert!(names.contains(&"fr.estelle.voice".to_string()));
    }

    #[test]
    fn an_empty_folder_misses_every_file() {
        let pack = Pack::new(std::env::temp_dir().join("ezreader-no-voices"));
        assert_eq!(pack.missing_files(), files());
    }
}
