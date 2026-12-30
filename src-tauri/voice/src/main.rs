use ezreader_voice::engine::{Speaker, SAMPLE_RATE};
use ezreader_voice::language::Language;
use ezreader_voice::mp3::Mp3;
use ezreader_voice::pack::Pack;
use ezreader_voice::protocol::{to_pcm16, write_reply, Reply, Request};
use ezreader_voice::text::word_ends;
use ezreader_voice::Result;
use std::ffi::OsString;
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
    std::env::set_var("XN_THREADPOOL", "0");
    let checking = std::env::args().any(|argument| argument == "--check");
    let outcome = voices_folder().and_then(|folder| match argument_after("--mp3") {
        _ if checking => check(folder),
        Some(path) => record(folder, PathBuf::from(path)),
        None => serve(folder),
    });
    if let Err(error) = outcome {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn argument_after(name: &str) -> Option<OsString> {
    std::env::args_os().skip_while(|argument| argument != name).nth(1)
}

fn voices_folder() -> Result<PathBuf> {
    if let Some(folder) = argument_after("--voices") {
        return Ok(PathBuf::from(folder));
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

fn requests(cancel: impl Fn(u64) + Send + 'static, ended: impl Fn() + Send + 'static) -> mpsc::Receiver<Request> {
    let (sender, requests) = mpsc::channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines() {
            let Ok(line) = line else { break };
            match serde_json::from_str(&line) {
                Ok(Request::Cancel { through }) => cancel(through),
                Ok(request) => {
                    if sender.send(request).is_err() {
                        break;
                    }
                }
                Err(error) => eprintln!("unreadable request: {error}"),
            }
        }
        ended();
        std::process::exit(0);
    });
    requests
}

fn record(folder: PathBuf, path: PathBuf) -> Result<()> {
    let speed = argument_after("--speed").and_then(|speed| speed.to_str()?.parse().ok()).unwrap_or(1.0);
    let mut mp3 = Mp3::create(&path, speed, SAMPLE_RATE)?;
    let unfinished = path.clone();
    let requests = requests(
        |_| {},
        move || {
            let _ = std::fs::remove_file(&unfinished);
        },
    );
    let outcome = write_all(&Pack::new(folder), &requests, &mut mp3).and_then(|()| mp3.finish());
    if outcome.is_err() {
        let _ = std::fs::remove_file(&path);
    }
    outcome
}

fn write_all(pack: &Pack, requests: &mpsc::Receiver<Request>, mp3: &mut Mp3) -> Result<()> {
    let mut out = std::io::stdout();
    let mut speaker: Option<Speaker> = None;
    loop {
        match requests.recv()? {
            Request::Finish => return Ok(()),
            Request::Pause { seconds } => mp3.pause(seconds)?,
            Request::Cancel { .. } => {}
            Request::Speak { id, language, voice, text } => {
                let mut written = Ok(());
                let outcome = speak(pack, &mut speaker, language, &voice, &text, &mut |audio| {
                    written = mp3.write(audio);
                    written.is_ok()
                });
                written?;
                match outcome {
                    Ok(()) => write_reply(&mut out, &Reply::Done { id }, &[])?,
                    Err(error) => write_reply(&mut out, &Reply::Error { id, message: &error.to_string() }, &[])?,
                }
            }
        }
    }
}

fn serve(folder: PathBuf) -> Result<()> {
    let cancelled = Arc::new(AtomicU64::new(0));
    let cancelled_by_reader = cancelled.clone();
    let requests = requests(
        move |through| {
            cancelled_by_reader.fetch_max(through, Ordering::Relaxed);
        },
        || {},
    );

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
