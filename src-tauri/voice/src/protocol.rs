use crate::language::Language;
use serde::{Deserialize, Serialize};
use std::io::Write;

#[derive(Debug, PartialEq, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
    Speak { id: u64, language: Language, voice: String, text: String },
    Cancel { through: u64 },
    Pause { seconds: f32 },
    Finish,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Reply<'a> {
    Words { id: u64, ends: &'a [usize] },
    Audio { id: u64, bytes: usize },
    Done { id: u64 },
    Error { id: u64, message: &'a str },
}

pub fn write_reply(out: &mut impl Write, reply: &Reply, payload: &[u8]) -> std::io::Result<()> {
    let mut line = serde_json::to_vec(reply)?;
    line.push(b'\n');
    out.write_all(&line)?;
    out.write_all(payload)?;
    out.flush()
}

pub fn to_pcm16(samples: &[f32]) -> Vec<u8> {
    samples.iter().flat_map(|sample| ((sample.clamp(-1.0, 1.0) * 32_767.0) as i16).to_le_bytes()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_are_one_json_line_each() {
        let speak: Request =
            serde_json::from_str(r#"{"type":"speak","id":7,"language":"fr","voice":"victoire","text":"Bonjour"}"#)
                .unwrap();
        let expected =
            Request::Speak { id: 7, language: Language::French, voice: "victoire".into(), text: "Bonjour".into() };
        assert_eq!(speak, expected);
        let cancel: Request = serde_json::from_str(r#"{"type":"cancel","through":7}"#).unwrap();
        assert_eq!(cancel, Request::Cancel { through: 7 });
        let pause: Request = serde_json::from_str(r#"{"type":"pause","seconds":0.35}"#).unwrap();
        assert_eq!(pause, Request::Pause { seconds: 0.35 });
        assert_eq!(serde_json::from_str::<Request>(r#"{"type":"finish"}"#).unwrap(), Request::Finish);
        assert!(serde_json::from_str::<Request>(r#"{"type":"open","path":"C:/"}"#).is_err());
    }

    #[test]
    fn word_ends_are_a_list_of_numbers() {
        let mut out = Vec::new();
        write_reply(&mut out, &Reply::Words { id: 3, ends: &[2, 9] }, &[]).unwrap();
        assert_eq!(out, b"{\"type\":\"words\",\"id\":3,\"ends\":[2,9]}\n");
    }

    #[test]
    fn audio_follows_its_header() {
        let mut out = Vec::new();
        let pcm = to_pcm16(&[0.0, 1.0, -2.0]);
        write_reply(&mut out, &Reply::Audio { id: 3, bytes: pcm.len() }, &pcm).unwrap();
        let expected = [b"{\"type\":\"audio\",\"id\":3,\"bytes\":6}\n".as_slice(), &[0, 0, 255, 127, 1, 128]].concat();
        assert_eq!(out, expected);
    }
}
