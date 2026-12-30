use crate::language::{Language, MODEL_CONFIG};
use crate::pack::Pack;
use crate::text::spoken_form;
use crate::Result;
use ptts::flow_lm::{FlowLMState, NormalRng, StepInput};
use ptts::plan::{self, Chunk, FadeIn};
use ptts::preprocess::Normalize;
use ptts::tok::Tok;
use ptts::transformer::StreamingTransformerState;
use ptts::tts_model::{TTSConfig, TTSModel, TTSState};
use ptts::Tokenizer;
use std::collections::HashMap;
use std::sync::mpsc::{Receiver, Sender};
use std::sync::Arc;
use xn::quantized::Q80F32;
use xn::{CpuDevice, Tensor};

pub const SAMPLE_RATE: usize = 24_000;

const FRAME_RATE: f64 = 12.5;
const SENTENCE_STYLE: Style = Style { temperature: 0.3, seed: 42 };
const FEW_WORDS_STYLE: Style = Style { temperature: 0.1, seed: 1 };
const FEW_WORDS: usize = 3;
const GROUPED_TOKENS: usize = 50;
const LONGEST_CHUNK_TOKENS: usize = 80;
const FRAMES_BEFORE_END: usize = 6;
const EXTRA_FRAMES_AFTER_END: usize = 2;
const FRAMES_THAT_CONFIRM_AN_EARLY_END: usize = 3;
const EARLY_FRAMES_PER_TOKEN: f64 = 2.4;

type Latent = Tensor<f32, CpuDevice>;
type VoiceState = StreamingTransformerState<f32, CpuDevice>;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Style {
    temperature: f32,
    seed: u64,
}

fn style_for(spoken: &str) -> Style {
    if spoken.split_whitespace().count() <= FEW_WORDS {
        FEW_WORDS_STYLE
    } else {
        SENTENCE_STYLE
    }
}

struct Ending {
    early_until: usize,
    tail: usize,
    start: Option<usize>,
}

impl Ending {
    fn of(chunk: &Chunk) -> Self {
        Self::new(chunk.tokens.len(), chunk.frames_after_eos)
    }

    fn new(tokens: usize, frames_after_end: usize) -> Self {
        let early_until = (tokens as f64 * EARLY_FRAMES_PER_TOKEN).ceil() as usize;
        Self { early_until, tail: frames_after_end + EXTRA_FRAMES_AFTER_END, start: None }
    }

    fn stops_at(&mut self, frame: usize, says_end: bool) -> bool {
        if let Some(start) = self.start {
            let is_confirmed = start >= self.early_until || frame - start >= FRAMES_THAT_CONFIRM_AN_EARLY_END;
            if says_end || is_confirmed {
                return frame - start >= self.tail;
            }
        }
        self.start = (says_end && frame >= FRAMES_BEFORE_END).then_some(frame);
        false
    }
}

#[derive(Clone)]
struct SharedTokenizer(Arc<Tok>);

impl Tokenizer for SharedTokenizer {
    fn encode(&self, text: &str) -> xn::Result<Vec<u32>> {
        self.0.encode(text)
    }

    fn decode(&self, tokens: &[u32]) -> xn::Result<String> {
        self.0.decode(tokens)
    }
}

pub struct Speaker {
    language: Language,
    config: TTSConfig,
    model: TTSModel<Q80F32>,
    tokenizer: SharedTokenizer,
    voices: HashMap<String, VoiceState>,
}

impl Speaker {
    pub fn load(pack: &Pack, language: Language) -> Result<Self> {
        let config: TTSConfig = serde_json::from_str(MODEL_CONFIG)?;
        let tokenizer = SharedTokenizer(Arc::new(pack.tokenizer(language)?));
        let weights = pack.weights(language)?.root();
        let model = TTSModel::load(&weights, Box::new(tokenizer.clone()), &config, &HashMap::new())?;
        let voices = language
            .voices()
            .iter()
            .map(|&voice| Ok((voice.to_string(), pack.voice(language, voice, &config.flow_lm)?)))
            .collect::<Result<_>>()?;
        Ok(Self { language, config, model, tokenizer, voices })
    }

    pub fn language(&self) -> Language {
        self.language
    }

    pub fn sample_rate(&self) -> usize {
        self.config.mimi.sample_rate
    }

    pub fn speak(&self, voice: &str, text: &str, listener: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<()> {
        let state = self.voices.get(voice).ok_or_else(|| format!("no voice {voice} for {}", self.language.code()))?;
        let spoken = spoken_form(text, self.language);
        if spoken.is_empty() {
            return Ok(());
        }
        let chunks = plan::chunks(&self.tokenizer, &spoken, Normalize::OFF, GROUPED_TOKENS, FRAME_RATE)?;
        let style = style_for(&spoken);
        for chunk in plan::fit(chunks, LONGEST_CHUNK_TOKENS, &self.tokenizer, FRAME_RATE)? {
            if !self.speak_chunk(state, &chunk, style, listener)? {
                break;
            }
        }
        Ok(())
    }

    fn speak_chunk(
        &self,
        voice: &VoiceState,
        chunk: &Chunk,
        style: Style,
        listener: &mut (dyn FnMut(&[f32]) -> bool + Send),
    ) -> Result<bool> {
        let heard = match voice.layer_states.first() {
            Some(ptts::transformer::LayerAttentionState::FlowLm(layer)) => layer.current_end,
            _ => 0,
        };
        let room = heard + chunk.tokens.len() + chunk.frame_budget + 1;
        let mut state = TTSState { flow_lm_state: FlowLMState::new(voice.with_seq_budget(room)?, None) };
        self.model.prompt_text_and_bos(&mut state, &chunk.tokens)?;
        let (sender, receiver) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let decoder = scope.spawn(move || self.decode(receiver, listener));
            let generated = self.generate(&mut state, chunk, style, sender);
            let decoded = decoder.join().map_err(|_| "the audio decoder stopped")?;
            generated?;
            decoded
        })
    }

    fn generate(
        &self,
        state: &mut TTSState<Q80F32>,
        chunk: &Chunk,
        style: Style,
        sender: Sender<Latent>,
    ) -> Result<()> {
        let mut random = NormalRng::new(style.temperature, style.seed)?;
        let mut ending = Ending::of(chunk);
        let mut previous: Option<Latent> = None;
        for frame in 0..chunk.frame_budget {
            let input = match &previous {
                None => StepInput::Bos { batch: 1 },
                Some(latent) => StepInput::Latent(latent),
            };
            let (latent, says_end) = self.model.generate_step(state, input, &mut random)?;
            if ending.stops_at(frame, says_end) {
                break;
            }
            if sender.send(latent.clone()).is_err() {
                break;
            }
            previous = Some(latent);
        }
        Ok(())
    }

    fn decode(&self, latents: Receiver<Latent>, listener: &mut (dyn FnMut(&[f32]) -> bool + Send)) -> Result<bool> {
        let mut state = self.model.init_mimi_state(1)?;
        let mut fade = FadeIn::new(self.sample_rate());
        while let Ok(first) = latents.recv() {
            let waiting: Vec<Latent> = std::iter::once(first).chain(latents.try_iter()).collect();
            let batch = Tensor::cat(&waiting.iter().collect::<Vec<_>>(), 1)?;
            let mut samples = self.model.decode_latent(&batch, &mut state)?.to_vec()?;
            fade.apply(&mut samples);
            if !listener(&samples) {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_few_words_are_said_with_less_chance() {
        for few in ["Vraiment ?", "Chapitre quatre.", "Oh my God!"] {
            assert_eq!(style_for(few), FEW_WORDS_STYLE);
        }
        assert_eq!(style_for("Je peux lire cette phrase."), SENTENCE_STYLE);
    }

    fn stop(tokens: usize, frames_after_end: usize, ends: &[(usize, usize)]) -> Option<usize> {
        let mut ending = Ending::new(tokens, frames_after_end);
        (0..200).find(|frame| ending.stops_at(*frame, ends.iter().any(|&(from, to)| (from..to).contains(frame))))
    }

    #[test]
    fn a_short_and_early_end_does_not_cut_the_next_sentence() {
        assert_eq!(stop(18, 1, &[(34, 35), (60, 77)]), Some(63));
        assert_eq!(stop(14, 1, &[(15, 16), (40, 52)]), Some(43));
    }

    #[test]
    fn a_long_end_stops_a_fast_voice_as_soon_as_before() {
        assert_eq!(stop(17, 1, &[(20, 30)]), Some(23));
        assert_eq!(stop(17, 1, &[(20, 23)]), Some(23));
        assert_eq!(stop(3, 3, &[(8, 20)]), Some(13));
    }

    #[test]
    fn a_short_end_stops_the_voice_when_the_text_had_time_to_be_said() {
        assert_eq!(stop(14, 1, &[(64, 65)]), Some(67));
        assert_eq!(stop(11, 1, &[(32, 34), (45, 46)]), Some(35));
    }

    #[test]
    fn the_first_frames_never_end_the_voice() {
        assert_eq!(stop(2, 3, &[(0, 3)]), None);
    }
}
