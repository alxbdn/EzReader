use crate::commands::read_aloud::voice_command;
use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::grants::{GrantedFile, RequestedPath};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{ChildStdin, Command, Stdio};
use std::sync::{Mutex, MutexGuard};
use tauri::ipc::Channel;
use tauri::Manager;

const MOST_ERRORS_IN_A_ROW: usize = 3;

#[derive(Default)]
pub struct AudioExports(Mutex<HashMap<String, ChildStdin>>);

#[derive(serde::Deserialize)]
pub struct SpokenSentence {
    text: String,
    pause: f32,
}

#[derive(serde::Deserialize)]
pub struct AudioJob {
    language: String,
    voice: String,
    speed: f32,
    sentences: Vec<SpokenSentence>,
}

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Reply {
    Done { id: usize },
    Error { id: usize, message: String },
}

impl AudioJob {
    fn requests(&self) -> String {
        let mut lines: Vec<serde_json::Value> = Vec::with_capacity(self.sentences.len() * 2 + 1);
        for (i, SpokenSentence { text, pause }) in self.sentences.iter().enumerate() {
            let (language, voice) = (&self.language, &self.voice);
            lines.push(
                serde_json::json!({ "type": "speak", "id": i + 1, "language": language, "voice": voice, "text": text }),
            );
            lines.push(serde_json::json!({ "type": "pause", "seconds": pause }));
        }
        lines.push(serde_json::json!({ "type": "finish" }));
        lines.iter().map(|line| format!("{line}\n")).collect()
    }
}

impl AudioExports {
    fn running(&self) -> MutexGuard<'_, HashMap<String, ChildStdin>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn stop_window(&self, window: &str) {
        let stopped = self.running().remove(window);
        drop(stopped);
    }

    pub fn stop(&self) {
        self.running().clear();
    }

    fn make(&self, window: &str, mut program: Command, requests: &str, progress: impl Fn(usize)) -> CmdResult<usize> {
        let mut running = self.running();
        if running.contains_key(window) {
            return Err("an MP3 file is already being made".into());
        }
        let mut program = program.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        let mut input = program.stdin.take().ok_or("the voice does not listen")?;
        let output = program.stdout.take().ok_or("the voice does not answer")?;
        let _ = input.write_all(requests.as_bytes()).and_then(|()| input.flush());
        running.insert(window.to_owned(), input);
        drop(running);

        let outcome = skipped_sentences(BufReader::new(output), progress);
        let was_stopped = self.running().remove(window).is_none();
        let mut complaint = String::new();
        if let Some(mut errors) = program.stderr.take() {
            let _ = errors.read_to_string(&mut complaint);
        }
        let status = program.wait()?;
        match outcome {
            _ if was_stopped => Err(PdfError::new(ErrorCode::Cancelled, "stopped")),
            Ok(_) if !status.success() => Err(complaint.trim().into()),
            outcome => outcome,
        }
    }
}

fn skipped_sentences(output: impl BufRead, progress: impl Fn(usize)) -> CmdResult<usize> {
    let (mut skipped, mut in_a_row) = (0, 0);
    for line in output.lines() {
        match serde_json::from_str(&line?).map_err(|error| error.to_string())? {
            Reply::Done { id } => {
                in_a_row = 0;
                progress(id);
            }
            Reply::Error { id, message } => {
                skipped += 1;
                in_a_row += 1;
                if in_a_row >= MOST_ERRORS_IN_A_ROW {
                    return Err(message.into());
                }
                progress(id);
            }
        }
    }
    Ok(skipped)
}

fn mp3_file(output: &RequestedPath) -> CmdResult<GrantedFile> {
    let file = output.file()?;
    if !file.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("mp3")) {
        return Err(PdfError::new(ErrorCode::InvalidName, "an MP3 file must end in .mp3"));
    }
    Ok(file)
}

#[tauri::command]
pub async fn export_audio(
    window: tauri::WebviewWindow,
    job: AudioJob,
    output: RequestedPath,
    progress: Channel<usize>,
) -> CmdResult<usize> {
    let output = mp3_file(&output)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut outcome = Ok(0);
        let written = crate::fsutil::write_atomic(&output, |unfinished| {
            outcome = voice_command(true).and_then(|mut program| {
                program.arg("--speed").arg(job.speed.to_string()).arg("--mp3").arg(unfinished);
                let send = |done| {
                    let _ = progress.send(done);
                };
                window.state::<AudioExports>().make(window.label(), program, &job.requests(), send)
            });
            outcome.as_ref().map(|_| ()).map_err(|error| error.detail.clone())
        });
        outcome.and_then(|skipped| written.map(|()| skipped).map_err(PdfError::from))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command(async)]
pub fn stop_audio_export(window: tauri::WebviewWindow) {
    window.state::<AudioExports>().stop_window(window.label());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, not_granted, requested, tmp};
    use std::sync::{mpsc, Arc};

    #[cfg(windows)]
    fn waiting_after_one_sentence() -> Command {
        use std::os::windows::process::CommandExt;
        let mut program = Command::new("cmd");
        program.raw_arg(r#"/C echo {"type":"done","id":1}& findstr x >nul"#);
        program
    }

    #[cfg(not(windows))]
    fn waiting_after_one_sentence() -> Command {
        let mut program = Command::new("sh");
        program.args(["-c", r#"echo '{"type":"done","id":1}'; cat >/dev/null"#]);
        program
    }

    const DONE: &str = "{\"type\":\"done\",\"id\":1}\n";

    fn started(
        exports: &Arc<AudioExports>,
        window: &'static str,
    ) -> (std::thread::JoinHandle<CmdResult<usize>>, usize) {
        let (sender, progress) = mpsc::channel();
        let exports = exports.clone();
        let job = std::thread::spawn(move || {
            exports.make(window, waiting_after_one_sentence(), DONE, |done| {
                let _ = sender.send(done);
            })
        });
        (job, progress.recv().unwrap())
    }

    #[test]
    fn a_sound_file_is_a_granted_mp3_file() {
        assert_refused("audio", mp3_file(&requested(not_granted("book.mp3"))));
        assert!(mp3_file(&requested(tmp("book.MP3"))).is_ok());
        assert_eq!(mp3_file(&requested(tmp("book.exe"))).unwrap_err().code, ErrorCode::InvalidName);
    }

    #[test]
    fn a_job_is_every_sentence_and_its_pause_then_the_end() {
        let job: AudioJob = serde_json::from_str(
            r#"{"language":"fr","voice":"arthur","speed":1.25,"sentences":[{"text":"Un \"mot\"\n.","pause":0.5}]}"#,
        )
        .unwrap();
        let lines: Vec<serde_json::Value> =
            job.requests().lines().map(|line| serde_json::from_str(line).unwrap()).collect();
        let speak = serde_json::json!({ "type": "speak", "id": 1, "language": "fr", "voice": "arthur", "text": "Un \"mot\"\n." });
        let expected =
            [speak, serde_json::json!({ "type": "pause", "seconds": 0.5 }), serde_json::json!({ "type": "finish" })];
        assert_eq!(lines, expected);
    }

    #[test]
    fn a_sentence_that_fails_is_skipped_but_not_three_in_a_row() {
        let failed = "{\"type\":\"error\",\"id\":2,\"message\":\"no\"}\n";
        let seen = std::cell::RefCell::new(Vec::new());
        let outcome =
            skipped_sentences([DONE, failed, failed, DONE].concat().as_bytes(), |id| seen.borrow_mut().push(id));
        assert_eq!((outcome, seen.into_inner()), (Ok(2), vec![1, 2, 2, 1]));
        assert_eq!(skipped_sentences(failed.repeat(3).as_bytes(), |_| {}).unwrap_err().detail, "no");
        assert!(skipped_sentences("hello\n".as_bytes(), |_| {}).is_err());
    }

    #[test]
    fn each_window_makes_one_file_and_can_stop_it() {
        let exports = Arc::new(AudioExports::default());
        let (first, done) = started(&exports, "one");
        let (second, _) = started(&exports, "two");
        assert_eq!(done, 1);
        assert!(exports.make("one", waiting_after_one_sentence(), DONE, |_| {}).is_err());
        exports.stop_window("one");
        assert_eq!(first.join().unwrap().unwrap_err().code, ErrorCode::Cancelled);
        assert!(!second.is_finished());
        exports.stop();
        assert_eq!(second.join().unwrap().unwrap_err().code, ErrorCode::Cancelled);
    }

    #[test]
    fn a_program_that_fails_tells_why() {
        let exports = AudioExports::default();
        let mut program = Command::new(if cfg!(windows) { "cmd" } else { "sh" });
        program.args(if cfg!(windows) {
            ["/C", "echo no room 1>&2 & exit 3"]
        } else {
            ["-c", "echo no room >&2; exit 3"]
        });
        assert_eq!(exports.make("one", program, DONE, |_| {}).unwrap_err().detail, "no room");
        assert!(exports.running().is_empty());
    }
}
