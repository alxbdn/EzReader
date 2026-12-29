use ezreader_voice::engine::Speaker;
use ezreader_voice::language::Language;
use ezreader_voice::pack::Pack;
use ezreader_voice::protocol::{to_pcm16, write_reply, Reply, Request};
use ezreader_voice::text::word_ends;
use ezreader_voice::Result;
use std::io::BufRead;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc};

const MOST_THREADS: usize = 4;
const CHECK_TEXT: [&str; 7] = [
    "EzReader can read this page aloud.",
    "EzReader peut lire cette page à voix haute.",
    "EzReader puede leer esta página en voz alta.",
    "EzReader kann diese Seite laut vorlesen.",
    "EzReader può leggere questa pagina ad alta voce.",
    "EzReader pode ler esta página em voz alta.",
    "EzReader kan deze pagina hardop voorlezen.",
];

fn main() {
    let threads = std::thread::available_parallelism().map_or(1, |count| count.get());
    xn::set_num_threads(threads.min(MOST_THREADS));
    let checking = std::env::args().any(|argument| argument == "--check");
    let outcome = voices_folder().and_then(|folder| if checking { check(folder) } else { serve(folder) });
    if let Err(error) = outcome {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn voices_folder() -> Result<PathBuf> {
    let mut arguments = std::env::args_os().skip(1);
    while let Some(argument) = arguments.next() {
        if argument == "--voices" {
            return arguments.next().map(PathBuf::from).ok_or_else(|| "--voices needs a folder".into());
        }
    }
    let program = std::env::current_exe()?;
    Ok(program.parent().ok_or("the program has no folder")?.join("voices"))
}

fn check(folder: PathBuf) -> Result<()> {
    let pack = Pack::new(folder);
    let missing = pack.missing_files();
    if !missing.is_empty() {
        return Err(format!("missing voice files: {}", missing.join(", ")).into());
    }
    for language in Language::ALL {
        let text = language.pick(CHECK_TEXT);
        let started = std::time::Instant::now();
        let speaker = Speaker::load(&pack, language)?;
        let loaded = started.elapsed();
        for voice in language.voices() {
            let started = std::time::Instant::now();
            let (mut samples, mut loudest, mut first) = (0, 0f32, None);
            speaker.speak(voice, text, &mut |audio| {
                first.get_or_insert_with(|| started.elapsed());
                samples += audio.len();
                loudest = audio.iter().fold(loudest, |peak, sample| peak.max(sample.abs()));
                true
            })?;
            let seconds = samples as f32 / speaker.sample_rate() as f32;
            println!(
                "{} {voice}: {seconds:.2} s of speech in {:.2} s, first sound after {} ms, loaded in {} ms",
                language.code(),
                started.elapsed().as_secs_f32(),
                first.unwrap_or_default().as_millis(),
                loaded.as_millis()
            );
            if !(1.0..10.0).contains(&seconds) || loudest < 0.05 {
                return Err(format!("{voice} does not speak {}", language.code()).into());
            }
        }
    }
    Ok(())
}

fn serve(folder: PathBuf) -> Result<()> {
    let (sender, requests) = mpsc::channel();
    let cancelled = Arc::new(AtomicU64::new(0));
    let cancelled_by_reader = cancelled.clone();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str(&line) {
                Ok(Request::Cancel { through }) => {
                    cancelled_by_reader.fetch_max(through, Ordering::Relaxed);
                }
                Ok(request) => {
                    if sender.send(request).is_err() {
                        break;
                    }
                }
                Err(error) => eprintln!("unreadable request: {error}"),
            }
        }
        std::process::exit(0);
    });

    let pack = Pack::new(folder);
    let mut out = std::io::stdout();
    let mut speaker: Option<Speaker> = None;
    while let Ok(request) = requests.recv() {
        let Request::Speak { id, language, voice, text } = request else { continue };
        let wanted = || id > cancelled.load(Ordering::Relaxed);
        if !wanted() {
            continue;
        }
        write_reply(&mut out, &Reply::Words { id, ends: &word_ends(&text, language) }, &[])?;
        let outcome = speak(&pack, &mut speaker, language, &voice, &text, &mut |audio| {
            let pcm = to_pcm16(audio);
            wanted() && write_reply(&mut std::io::stdout(), &Reply::Audio { id, bytes: pcm.len() }, &pcm).is_ok()
        });
        match outcome {
            Ok(()) => write_reply(&mut out, &Reply::Done { id }, &[])?,
            Err(error) => write_reply(&mut out, &Reply::Error { id, message: &error.to_string() }, &[])?,
        }
    }
    Ok(())
}

fn speak(
    pack: &Pack,
    speaker: &mut Option<Speaker>,
    language: Language,
    voice: &str,
    text: &str,
    listener: &mut (dyn FnMut(&[f32]) -> bool + Send),
) -> Result<()> {
    if speaker.as_ref().map(Speaker::language) != Some(language) {
        *speaker = None;
        *speaker = Some(Speaker::load(pack, language)?);
    }
    match speaker {
        Some(speaker) => speaker.speak(voice, text, listener),
        None => Ok(()),
    }
}
