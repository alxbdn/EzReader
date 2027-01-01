use crate::error::{CmdResult, PdfError};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Mutex, MutexGuard};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::Manager;

const PROGRAM: &str = if cfg!(windows) { "ezreader-voice.exe" } else { "ezreader-voice" };
const VOICE_FILE: &str = "fr.weights";
const MOST_AUDIO_BYTES: usize = 1 << 20;

#[derive(Default)]
pub struct ReadAloud {
    voice: Mutex<Option<Voice>>,
    sessions: AtomicU64,
}

struct Voice {
    session: u64,
    window: String,
    program: Child,
    requests: Sender<String>,
}

impl Drop for Voice {
    fn drop(&mut self) {
        let _ = self.program.kill();
        let _ = self.program.wait();
    }
}

#[derive(serde::Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Reply {
    Words { id: u32, ends: Vec<u32> },
    Audio { id: u32, bytes: usize },
    Done { id: u32 },
    Error { id: u32, message: String },
}

#[derive(serde::Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Event<'a> {
    Words { id: u32, ends: &'a [u32] },
    Done { id: u32 },
    Error { id: u32, message: &'a str },
    Closed { failed: bool },
}

impl From<Event<'_>> for InvokeResponseBody {
    fn from(event: Event<'_>) -> Self {
        InvokeResponseBody::Json(serde_json::to_string(&event).unwrap_or_default())
    }
}

impl ReadAloud {
    fn voice(&self) -> MutexGuard<'_, Option<Voice>> {
        self.voice.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn send(&self, window: &str, request: serde_json::Value) {
        if let Some(voice) = self.voice().as_ref().filter(|voice| voice.window == window) {
            let _ = voice.requests.send(format!("{request}\n"));
        }
    }

    fn start(
        &self,
        window: &str,
        mut program: Command,
        send: impl Fn(InvokeResponseBody) -> bool + Send + 'static,
        ended: impl FnOnce(u64) -> bool + Send + 'static,
    ) -> std::io::Result<()> {
        let previous = self.voice().take();
        drop(previous);
        let mut program = program.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
        let input = program.stdin.take();
        let output = program.stdout.take();
        let (requests, waiting) = channel::<String>();
        let session = self.sessions.fetch_add(1, Ordering::Relaxed);
        *self.voice() = Some(Voice { session, window: window.to_owned(), program, requests });
        std::thread::spawn(move || {
            let Some(mut input) = input else { return };
            for request in waiting {
                if input.write_all(request.as_bytes()).and_then(|()| input.flush()).is_err() {
                    break;
                }
            }
        });
        std::thread::spawn(move || {
            if let Some(output) = output {
                let _ = relay(std::io::BufReader::new(output), &send);
            }
            send(Event::Closed { failed: ended(session) }.into());
        });
        Ok(())
    }

    fn end_session(&self, session: u64) -> bool {
        let ended = self.voice().take_if(|voice| voice.session == session);
        ended.is_some()
    }

    pub fn stop_window(&self, window: &str) {
        let stopped = self.voice().take_if(|voice| voice.window == window);
        drop(stopped);
    }

    pub fn stop(&self) {
        let stopped = self.voice().take();
        drop(stopped);
    }
}

fn relay(mut output: impl BufRead, send: &impl Fn(InvokeResponseBody) -> bool) -> std::io::Result<()> {
    let mut line = String::new();
    loop {
        line.clear();
        if output.read_line(&mut line)? == 0 {
            return Ok(());
        }
        let message = match serde_json::from_str(&line)? {
            Reply::Audio { bytes, .. } if bytes > MOST_AUDIO_BYTES => {
                return Err(std::io::ErrorKind::InvalidData.into());
            }
            Reply::Audio { id, bytes } => {
                let mut sound = id.to_le_bytes().to_vec();
                sound.resize(sound.len() + bytes, 0);
                output.read_exact(&mut sound[size_of::<u32>()..])?;
                InvokeResponseBody::Raw(sound)
            }
            Reply::Words { id, ends } => Event::Words { id, ends: &ends }.into(),
            Reply::Done { id } => Event::Done { id }.into(),
            Reply::Error { id, message } => Event::Error { id, message: &message }.into(),
        };
        if !send(message) {
            return Ok(());
        }
    }
}

fn program_in(folder: &Path, voices: &Path) -> Option<(PathBuf, PathBuf)> {
    let program = folder.join(PROGRAM);
    (program.is_file() && voices.join(VOICE_FILE).is_file()).then(|| (program, voices.to_owned()))
}

pub(super) fn voice_command(in_background: bool) -> CmdResult<Command> {
    let (program, voices) = installed_program().ok_or("the voices are not installed")?;
    #[cfg(windows)]
    let mut command = Command::new(program);
    #[cfg(not(windows))]
    let mut command = if in_background {
        let mut polite = Command::new("nice");
        polite.args(["-n", "10"]).arg(program);
        polite
    } else {
        Command::new(program)
    };
    command.arg("--voices").arg(voices);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        const BELOW_NORMAL_PRIORITY_CLASS: u32 = 0x0000_4000;
        command.creation_flags(CREATE_NO_WINDOW | if in_background { BELOW_NORMAL_PRIORITY_CLASS } else { 0 });
    }
    Ok(command)
}

fn voices_from_program(os: &str) -> &'static str {
    match os {
        "macos" => "../Resources/voices",
        "linux" => "../lib/EzReader/voices",
        _ => "voices",
    }
}

fn installed_program() -> Option<(PathBuf, PathBuf)> {
    if !processor_is_fast_enough() {
        return None;
    }
    let app = std::env::current_exe().ok()?;
    let folder = app.parent()?;
    let installed = program_in(folder, &folder.join(voices_from_program(std::env::consts::OS)));
    #[cfg(debug_assertions)]
    let installed = installed.or_else(|| {
        let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("voice");
        program_in(&source.join("target/release"), &source.join("pack"))
    });
    installed
}

#[cfg(target_arch = "x86_64")]
fn processor_is_fast_enough() -> bool {
    is_x86_feature_detected!("avx2")
        && is_x86_feature_detected!("fma")
        && is_x86_feature_detected!("f16c")
        && is_x86_feature_detected!("bmi1")
        && is_x86_feature_detected!("bmi2")
        && is_x86_feature_detected!("lzcnt")
        && is_x86_feature_detected!("movbe")
}

#[cfg(not(target_arch = "x86_64"))]
fn processor_is_fast_enough() -> bool {
    cfg!(target_arch = "aarch64")
}

#[tauri::command(async)]
pub fn read_aloud_available() -> bool {
    installed_program().is_some()
}

#[tauri::command(async)]
pub fn start_voice(window: tauri::WebviewWindow, messages: Channel) -> CmdResult<()> {
    let command = voice_command(false)?;
    let app = window.app_handle().clone();
    window
        .state::<ReadAloud>()
        .start(
            window.label(),
            command,
            move |message| messages.send(message).is_ok(),
            move |session| app.state::<ReadAloud>().end_session(session),
        )
        .map_err(PdfError::from)
}

#[tauri::command]
pub fn say(
    window: tauri::WebviewWindow,
    state: tauri::State<ReadAloud>,
    id: u32,
    language: &str,
    voice: &str,
    text: &str,
) {
    let request = serde_json::json!({ "type": "speak", "id": id, "language": language, "voice": voice, "text": text });
    state.send(window.label(), request);
}

#[tauri::command]
pub fn cancel_speech(window: tauri::WebviewWindow, state: tauri::State<ReadAloud>, through: u32) {
    state.send(window.label(), serde_json::json!({ "type": "cancel", "through": through }));
}

#[tauri::command(async)]
pub fn stop_voice(window: tauri::WebviewWindow) {
    window.state::<ReadAloud>().stop_window(window.label());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{mpsc, Arc};

    fn text_of(message: InvokeResponseBody) -> String {
        match message {
            InvokeResponseBody::Json(json) => json,
            InvokeResponseBody::Raw(bytes) => format!("{bytes:?}"),
        }
    }

    fn relayed(output: &[u8]) -> (bool, Vec<String>) {
        let seen = Mutex::new(Vec::new());
        let outcome = relay(output, &|message| {
            seen.lock().unwrap().push(text_of(message));
            true
        });
        (outcome.is_ok(), seen.into_inner().unwrap())
    }

    #[test]
    fn sound_carries_the_number_of_its_sentence() {
        let output = [
            b"{\"type\":\"words\",\"id\":258,\"ends\":[3,8]}\n".as_slice(),
            b"{\"type\":\"audio\",\"id\":258,\"bytes\":4}\n",
            b"\n\x01\x02\x03",
            b"{\"type\":\"done\",\"id\":258}\n",
            b"{\"type\":\"error\",\"id\":259,\"message\":\"no\"}\n",
        ]
        .concat();
        let expected = [
            r#"{"type":"words","id":258,"ends":[3,8]}"#,
            "[2, 1, 0, 0, 10, 1, 2, 3]",
            r#"{"type":"done","id":258}"#,
            r#"{"type":"error","id":259,"message":"no"}"#,
        ];
        assert_eq!(relayed(&output), (true, expected.map(String::from).to_vec()));
    }

    #[test]
    fn a_broken_answer_ends_the_relay() {
        assert_eq!(relayed(b"hello\n"), (false, vec![]));
        assert_eq!(relayed(b"{\"type\":\"audio\",\"id\":1,\"bytes\":9}\nabc"), (false, vec![]));
        assert_eq!(relayed(b"{\"type\":\"audio\",\"id\":1,\"bytes\":99999999999}\n"), (false, vec![]));
    }

    #[test]
    fn the_program_needs_its_voices() {
        let folder = std::env::temp_dir().join(format!("ezreader-read-aloud-{}", std::process::id()));
        let voices = folder.join("voices");
        std::fs::create_dir_all(&voices).unwrap();
        std::fs::write(folder.join(PROGRAM), b"").unwrap();
        assert_eq!(program_in(&folder, &voices), None);
        std::fs::write(voices.join(VOICE_FILE), b"").unwrap();
        assert_eq!(program_in(&folder, &voices), Some((folder.join(PROGRAM), voices)));
        let _ = std::fs::remove_dir_all(folder);
    }

    fn packaged(config: &str, system: &str) -> Vec<String> {
        let config: serde_json::Value = serde_json::from_str(config).unwrap();
        let files = config.pointer(&format!("/bundle/{system}/files")).and_then(|files| files.as_object());
        files.unwrap().keys().cloned().collect()
    }

    #[test]
    fn the_packages_hold_the_program_and_its_voices_where_the_app_looks() {
        let linux = packaged(include_str!("../../tauri.linux.conf.json"), "linux/appimage");
        assert_eq!(linux, ["/usr/bin/ezreader-voice", "/usr/lib/EzReader/voices"]);
        assert_eq!(voices_from_program("linux"), "../lib/EzReader/voices");
        let macos = packaged(include_str!("../../tauri.macos.conf.json"), "macOS");
        assert_eq!(macos, ["MacOS/ezreader-voice", "Resources/voices"]);
        assert_eq!(voices_from_program("macos"), "../Resources/voices");
        assert_eq!(voices_from_program("windows"), "voices");
    }

    fn echo(state: &Arc<ReadAloud>, window: &str) -> mpsc::Receiver<String> {
        let (sender, messages) = mpsc::channel();
        let ended = state.clone();
        let mut program = Command::new(if cfg!(windows) { "findstr" } else { "cat" });
        if cfg!(windows) {
            program.arg("^");
        }
        state
            .start(
                window,
                program,
                move |message| sender.send(text_of(message)).is_ok(),
                move |session| ended.end_session(session),
            )
            .unwrap();
        messages
    }

    #[test]
    fn a_new_reading_ends_the_one_of_the_other_window() {
        let state = Arc::new(ReadAloud::default());
        let first = echo(&state, "one");
        let second = echo(&state, "two");
        assert_eq!(first.recv().unwrap(), r#"{"type":"closed","failed":false}"#);
        state.stop_window("one");
        assert!(state.voice().is_some());
        state.stop_window("two");
        assert_eq!(second.recv().unwrap(), r#"{"type":"closed","failed":false}"#);
        assert!(state.voice().is_none());
    }

    #[test]
    fn a_program_that_ends_by_itself_is_a_failure() {
        let state = Arc::new(ReadAloud::default());
        let messages = echo(&state, "one");
        state.send("two", serde_json::json!("not for this window"));
        state.send("one", serde_json::json!({ "type": "done", "id": 7 }));
        let requests = std::mem::replace(&mut state.voice().as_mut().unwrap().requests, mpsc::channel().0);
        drop(requests);
        assert_eq!(messages.recv().unwrap(), r#"{"type":"done","id":7}"#);
        assert_eq!(messages.recv().unwrap(), r#"{"type":"closed","failed":true}"#);
        state.stop();
        assert!(state.voice().is_none());
    }
}
