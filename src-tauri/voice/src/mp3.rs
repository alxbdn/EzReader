use crate::stretch::Stretch;
use crate::Result;
use mp3lame_encoder::{max_required_buffer_size, Builder, Encoder, FlushNoGap, Mode, MonoPcm, Quality, VbrMode};
use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::Path;

const FLUSH_ROOM: usize = 7_200;
const SPEEDS: std::ops::RangeInclusive<f32> = 0.5..=2.0;

pub struct Mp3 {
    lame: Encoder,
    stretch: Stretch,
    rate: usize,
    file: BufWriter<File>,
}

fn lame(rate: usize) -> Option<Encoder> {
    Builder::new()?
        .with_num_channels(1)
        .and_then(|builder| builder.with_sample_rate(rate as u32))
        .and_then(|builder| builder.with_mode(Mode::Mono))
        .and_then(|builder| builder.with_quality(Quality::Good))
        .and_then(|builder| builder.with_vbr_mode(VbrMode::Mtrh))
        .and_then(|builder| builder.with_vbr_quality(Quality::NearBest))
        .and_then(|builder| builder.with_to_write_vbr_tag(true))
        .and_then(Builder::build)
        .ok()
}

impl Mp3 {
    pub fn create(path: &Path, speed: f32, rate: usize) -> Result<Self> {
        if !SPEEDS.contains(&speed) {
            return Err(format!("the speed {speed} is not possible").into());
        }
        let lame = lame(rate).ok_or("the MP3 encoder does not start")?;
        Ok(Self { lame, stretch: Stretch::new(speed), rate, file: BufWriter::new(File::create(path)?) })
    }

    pub fn write(&mut self, samples: &[f32]) -> Result<()> {
        let samples = self.stretch.push(samples);
        self.encode(&samples)
    }

    pub fn pause(&mut self, seconds: f32) -> Result<()> {
        self.write(&vec![0.0; (seconds.clamp(0.0, 5.0) * self.rate as f32) as usize])
    }

    fn encode(&mut self, samples: &[f32]) -> Result<()> {
        if samples.is_empty() {
            return Ok(());
        }
        let samples: Vec<i16> = samples.iter().map(|sample| (sample.clamp(-1.0, 1.0) * 32_767.0) as i16).collect();
        let mut encoded = Vec::with_capacity(max_required_buffer_size(samples.len()));
        self.lame.encode_to_vec(MonoPcm(&samples), &mut encoded).map_err(|error| error.to_string())?;
        Ok(self.file.write_all(&encoded)?)
    }

    pub fn finish(mut self) -> Result<()> {
        let rest = self.stretch.finish();
        self.encode(&rest)?;
        let mut last = Vec::with_capacity(FLUSH_ROOM);
        self.lame.flush_to_vec::<FlushNoGap>(&mut last).map_err(|error| error.to_string())?;
        self.file.write_all(&last)?;
        let mut header = Vec::with_capacity(self.lame.lame_tag_size());
        if self.lame.lame_tag_encode_to_vec(&mut header).is_some() {
            self.file.seek(SeekFrom::Start(0))?;
            self.file.write_all(&header)?;
        }
        Ok(self.file.flush()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn place(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("ezreader-voice-{}-{name}.mp3", std::process::id()))
    }

    fn frames_in(written: &[u8]) -> u32 {
        let at = written.windows(4).position(|mark| mark == b"Xing" || mark == b"Info").expect("no length header");
        u32::from_be_bytes(written[at + 8..at + 12].try_into().unwrap())
    }

    #[test]
    fn a_file_says_how_long_it_is() {
        let path = place("tone");
        let mut mp3 = Mp3::create(&path, 2.0, 24_000).unwrap();
        let sound: Vec<f32> = (0..96_000).map(|i| (i as f32 * 0.05).sin() * 0.5).collect();
        sound.chunks(1_920).for_each(|chunk| mp3.write(chunk).unwrap());
        mp3.pause(2.0).unwrap();
        mp3.finish().unwrap();
        let written = std::fs::read(&path).unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!((written[0], written[1] & 0xE0), (0xFF, 0xE0));
        let seconds = frames_in(&written) as f32 * 576.0 / 24_000.0;
        assert!((seconds - 3.0).abs() < 0.15, "{seconds} s");
    }

    #[test]
    fn an_impossible_speed_makes_no_file() {
        let path = place("speed");
        for speed in [0.0, -1.0, 9.0, f32::NAN] {
            assert!(Mp3::create(&path, speed, 24_000).is_err());
        }
        assert!(!path.exists());
    }

    #[test]
    fn a_folder_that_is_missing_is_an_error() {
        assert!(Mp3::create(&place("missing").join("a.mp3"), 1.0, 24_000).is_err());
    }
}
