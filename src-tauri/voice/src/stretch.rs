use std::f32::consts::PI;

const HOP: usize = 360;
const REACH: usize = 240;
const COARSE_STEP: usize = 4;
const KEPT: usize = 4 * HOP;
const FORGOTTEN_AT_ONCE: usize = 48_000;

pub struct Stretch {
    speed: f64,
    samples: Vec<f32>,
    wanted: f64,
    previous: Option<usize>,
    complete: bool,
}

impl Stretch {
    pub fn new(speed: f32) -> Self {
        Self { speed: f64::from(speed), samples: Vec::new(), wanted: 0.0, previous: None, complete: false }
    }

    pub fn push(&mut self, samples: &[f32]) -> Vec<f32> {
        if self.speed == 1.0 {
            return samples.to_vec();
        }
        self.samples.extend_from_slice(samples);
        self.ready()
    }

    pub fn finish(&mut self) -> Vec<f32> {
        self.complete = true;
        self.ready()
    }

    fn ready(&mut self) -> Vec<f32> {
        let mut out = Vec::new();
        while let Some(hop) = self.hop() {
            out.extend(hop);
        }
        self.forget();
        out
    }

    fn hop(&mut self) -> Option<[f32; HOP]> {
        let target = self.wanted.round() as usize;
        let needed = if self.complete { target } else { target + REACH + 2 * HOP };
        if needed >= self.samples.len() {
            return None;
        }
        let mut out = [0.0; HOP];
        let start = match self.previous {
            None => {
                out.iter_mut().enumerate().for_each(|(i, sample)| *sample = self.at(target + i));
                target
            }
            Some(previous) => {
                let from = previous + HOP;
                let start = self.closest_match(from, target);
                for (i, sample) in out.iter_mut().enumerate() {
                    let mix = 0.5 - 0.5 * (PI * i as f32 / HOP as f32).cos();
                    *sample = self.at(from + i) * (1.0 - mix) + self.at(start + i) * mix;
                }
                start
            }
        };
        self.previous = Some(start);
        self.wanted += HOP as f64 * self.speed;
        Some(out)
    }

    fn at(&self, index: usize) -> f32 {
        self.samples.get(index).copied().unwrap_or(0.0)
    }

    fn likeness(&self, from: usize, start: usize, step: usize) -> f32 {
        let (mut product, mut energy) = (0.0, 1e-6);
        for i in (0..HOP).step_by(step) {
            let sample = self.at(start + i);
            product += self.at(from + i) * sample;
            energy += sample * sample;
        }
        product / energy.sqrt()
    }

    fn closest_match(&self, from: usize, target: usize) -> usize {
        let search = |center: usize, reach: usize, step: usize| {
            (center.saturating_sub(reach)..=center + reach)
                .step_by(step)
                .map(|start| (self.likeness(from, start, step), start))
                .max_by(|a, b| a.0.total_cmp(&b.0))
                .map_or(center, |(_, start)| start)
        };
        search(search(target, REACH, COARSE_STEP), COARSE_STEP, 1)
    }

    fn forget(&mut self) {
        let Some(previous) = self.previous else { return };
        let useless = previous.min(self.wanted as usize).saturating_sub(KEPT);
        if useless >= FORGOTTEN_AT_ONCE {
            self.samples.drain(..useless);
            self.previous = Some(previous - useless);
            self.wanted -= useless as f64;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(seconds: usize) -> Vec<f32> {
        (0..24_000 * seconds).map(|i| (2.0 * PI * 200.0 * i as f32 / 24_000.0).sin() * 0.5).collect()
    }

    fn stretched(sound: &[f32], speed: f32) -> Vec<f32> {
        let mut stretch = Stretch::new(speed);
        let mut out: Vec<f32> = sound.chunks(1_920).flat_map(|chunk| stretch.push(chunk)).collect();
        out.extend(stretch.finish());
        out
    }

    #[test]
    fn the_length_follows_the_speed_and_the_pitch_stays() {
        let sound = tone(8);
        for speed in [0.5, 0.8, 1.25, 2.0] {
            let out = stretched(&sound, speed);
            let wanted = sound.len() as f32 / speed;
            assert!((out.len() as f32 - wanted).abs() < 800.0, "{speed}: {} for {wanted}", out.len());
            let rises = out.windows(2).filter(|pair| pair[0] < 0.0 && pair[1] >= 0.0).count() as f32;
            let pitch = rises / (out.len() as f32 / 24_000.0);
            assert!((pitch - 200.0).abs() < 3.0, "{speed}: {pitch} Hz");
        }
    }

    #[test]
    fn the_normal_speed_changes_nothing() {
        let sound = tone(1);
        assert_eq!(stretched(&sound, 1.0), sound);
    }
}
