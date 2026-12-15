use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

use crate::{allow_viewing, commands, file_argument, StartupArgs};

enum StartupSlot {
    Pending(StartupArgs),
    Taken,
}

struct LaunchInner {
    startup: StartupSlot,
    window_args: HashMap<String, StartupArgs>,
    last_focused: Option<String>,
}

pub(crate) struct LaunchState {
    inner: Mutex<LaunchInner>,
}

#[derive(Debug, PartialEq)]
pub(crate) enum Delivery {
    Queued,
    FocusAndEmit { label: String, event: &'static str, files: Vec<String> },
}

impl LaunchState {
    pub(crate) fn new(startup: StartupArgs) -> Self {
        Self {
            inner: Mutex::new(LaunchInner {
                startup: StartupSlot::Pending(startup),
                window_args: HashMap::new(),
                last_focused: None,
            }),
        }
    }

    pub(crate) fn take_startup_args(&self, label: &str) -> StartupArgs {
        let mut inner = self.inner.lock().unwrap();
        if label == "main" {
            return match std::mem::replace(&mut inner.startup, StartupSlot::Taken) {
                StartupSlot::Pending(args) => args,
                StartupSlot::Taken => StartupArgs::default(),
            };
        }
        inner.window_args.get(label).cloned().unwrap_or_default()
    }

    pub(crate) fn register_window(&self, label: String, args: StartupArgs) {
        self.inner.lock().unwrap().window_args.insert(label, args);
    }

    pub(crate) fn focus_window(&self, label: &str, focused: bool) {
        if focused {
            self.inner.lock().unwrap().last_focused = Some(label.to_string());
        }
    }

    pub(crate) fn destroy_window(&self, label: &str) {
        let mut inner = self.inner.lock().unwrap();
        inner.window_args.remove(label);
        if inner.last_focused.as_deref() == Some(label) {
            inner.last_focused = None;
        }
    }

    pub(crate) fn route_files(&self, mut paths: Vec<String>, open_labels: &[String]) -> Delivery {
        let mut inner = self.inner.lock().unwrap();
        let target = inner
            .last_focused
            .as_deref()
            .filter(|l| open_labels.iter().any(|o| o == l))
            .or_else(|| open_labels.iter().find(|l| l.as_str() == "main").map(String::as_str))
            .or_else(|| open_labels.first().map(String::as_str))
            .filter(|&l| l != "main" || matches!(inner.startup, StartupSlot::Taken))
            .map(str::to_string);

        if let Some(label) = target {
            if paths.is_empty() {
                return Delivery::FocusAndEmit { label, event: "already-running", files: Vec::new() };
            }
            return Delivery::FocusAndEmit { label, event: "open-files", files: paths };
        }

        if let StartupSlot::Pending(startup) = &mut inner.startup {
            if startup.file_path.is_none() && !paths.is_empty() {
                startup.file_path = Some(paths.remove(0));
            }
            startup.extra_files.extend(paths);
        }
        Delivery::Queued
    }
}

#[derive(Debug, Default, PartialEq)]
pub(crate) struct LaunchRequest {
    pub print: Option<String>,
    pub files: Vec<String>,
}

pub(crate) fn parse_launch(args: &[String], cwd: &Path) -> LaunchRequest {
    let resolve = |arg: &str| {
        let path = Path::new(arg);
        let full = if path.is_absolute() { path.to_path_buf() } else { cwd.join(path) };
        std::path::absolute(&full).unwrap_or(full).to_string_lossy().into_owned()
    };
    let mut request = LaunchRequest::default();
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        if arg == "--print" {
            if let Some(path) = args.next() {
                request.print = Some(resolve(path));
            }
        } else if let Some(path) = file_argument(arg) {
            request.files.push(resolve(path));
        }
    }
    request
}

pub(crate) fn startup_files(request: LaunchRequest) -> (Option<String>, Vec<String>) {
    let mut files = Vec::new();
    if let Some(path) = request.print {
        files.push(path);
    }
    files.extend(request.files);
    let mut files = files.into_iter();
    (files.next(), files.collect())
}

pub(crate) fn wants_separate_instances() -> bool {
    std::env::var_os("TAURI_WEBVIEW_AUTOMATION").is_some()
        || std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_some()
}

pub(crate) fn on_second_launch(app: &AppHandle, argv: Vec<String>, cwd: String) {
    let request = parse_launch(argv.get(1..).unwrap_or_default(), Path::new(&cwd));
    if let Some(path) = request.print {
        allow_viewing(app, &path);
        let args = StartupArgs { file_path: Some(path), should_print: true, ..Default::default() };
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let _ = commands::window::open_window(&handle, args, None);
        });
        if request.files.is_empty() {
            return;
        }
    }
    deliver_files(app, request.files);
}

pub(crate) fn deliver_files(app: &AppHandle, paths: Vec<String>) {
    for path in &paths {
        allow_viewing(app, path);
    }
    let open_labels: Vec<String> = app.webview_windows().into_keys().collect();
    let delivery = app.state::<LaunchState>().route_files(paths, &open_labels);
    if let Delivery::FocusAndEmit { label, event, files } = delivery {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
            if event == "already-running" {
                let _ = window.emit_to(&label, event, true);
            } else {
                let _ = window.emit_to(&label, event, files);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_launch, startup_files, Delivery, LaunchRequest, LaunchState};
    use crate::StartupArgs;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn every_file_of_a_second_launch_is_kept_and_made_absolute() {
        let cwd = std::env::temp_dir();
        let other = cwd.join("b.pdf").to_string_lossy().into_owned();
        let request = parse_launch(&args(&["a.pdf", &other]), &cwd);
        assert_eq!(
            request,
            LaunchRequest { print: None, files: vec![cwd.join("a.pdf").to_string_lossy().into_owned(), other] }
        );
    }

    #[test]
    fn several_files_open_the_first_in_the_window_and_the_rest_as_tabs() {
        let files = vec!["/a.pdf", "/b.pdf", "/c.pdf", "/d.pdf"].into_iter().map(String::from).collect();
        let (first, rest) = startup_files(LaunchRequest { print: None, files });
        assert_eq!(first.as_deref(), Some("/a.pdf"));
        assert_eq!(rest, vec!["/b.pdf", "/c.pdf", "/d.pdf"]);
    }

    #[test]
    fn a_print_launch_keeps_the_printed_file_first() {
        let request = LaunchRequest { print: Some("/print.pdf".into()), files: vec!["/other.pdf".into()] };
        let (first, rest) = startup_files(request);
        assert_eq!(first.as_deref(), Some("/print.pdf"));
        assert_eq!(rest, vec!["/other.pdf"]);
    }

    #[test]
    fn a_print_request_names_its_file() {
        let cwd = std::env::temp_dir();
        let request = parse_launch(&args(&["--print", "doc.pdf"]), &cwd);
        assert_eq!(request.print, Some(cwd.join("doc.pdf").to_string_lossy().into_owned()));
        assert!(request.files.is_empty());
    }

    #[test]
    fn switches_and_urls_are_not_files() {
        let cwd = std::env::temp_dir();
        let request = parse_launch(&args(&["--remote-debugging-port=0", "data:,", "https://x.y/a.pdf"]), &cwd);
        assert_eq!(request, LaunchRequest::default());
    }

    #[test]
    fn queues_files_until_main_takes_its_startup_args() {
        let state = LaunchState::new(StartupArgs::default());
        assert_eq!(state.route_files(args(&["/a.pdf", "/b.pdf"]), &args(&["main"])), Delivery::Queued);
        assert_eq!(state.route_files(args(&["/c.pdf"]), &args(&["main"])), Delivery::Queued);

        let taken = state.take_startup_args("main");
        assert_eq!(taken.file_path.as_deref(), Some("/a.pdf"));
        assert_eq!(taken.extra_files, vec!["/b.pdf", "/c.pdf"]);

        assert_eq!(
            state.route_files(args(&["/d.pdf"]), &args(&["main"])),
            Delivery::FocusAndEmit { label: "main".into(), event: "open-files", files: args(&["/d.pdf"]) }
        );
        assert_eq!(
            state.route_files(vec![], &args(&["main"])),
            Delivery::FocusAndEmit { label: "main".into(), event: "already-running", files: vec![] }
        );
    }

    #[test]
    fn routes_to_last_focused_window_and_cleans_up_destroyed_windows() {
        let state = LaunchState::new(StartupArgs::default());
        state.take_startup_args("main");
        state.register_window("doc-1".into(), StartupArgs { file_path: Some("/s.pdf".into()), ..Default::default() });
        assert_eq!(state.take_startup_args("doc-1").file_path.as_deref(), Some("/s.pdf"));

        state.focus_window("doc-1", true);
        assert_eq!(
            state.route_files(args(&["/x.pdf"]), &args(&["main", "doc-1"])),
            Delivery::FocusAndEmit { label: "doc-1".into(), event: "open-files", files: args(&["/x.pdf"]) }
        );

        state.destroy_window("doc-1");
        assert_eq!(state.take_startup_args("doc-1").file_path, None);
        assert_eq!(
            state.route_files(args(&["/y.pdf"]), &args(&["main"])),
            Delivery::FocusAndEmit { label: "main".into(), event: "open-files", files: args(&["/y.pdf"]) }
        );
    }
}
