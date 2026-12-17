use std::path::Path;
use std::sync::atomic::Ordering;

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::{allow_viewing, commands, file_argument, AppState, StartupArgs};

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
    let state = app.state::<AppState>();
    let mut rest = paths;
    {
        let mut startup = state.startup_args.lock().unwrap();
        if !state.startup_taken.load(Ordering::SeqCst) && startup.file_path.is_none() && !rest.is_empty() {
            startup.file_path = Some(rest.remove(0));
        }
    }
    let target = target_window(app).filter(|w| w.label() != "main" || state.startup_taken.load(Ordering::SeqCst));
    match target {
        Some(window) => {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
            if rest.is_empty() {
                let _ = window.emit_to(window.label(), "already-running", true);
            } else {
                let _ = window.emit_to(window.label(), "open-files", rest);
            }
        }
        None => {
            let mut startup = state.startup_args.lock().unwrap();
            if startup.file_path.is_none() && !rest.is_empty() {
                startup.file_path = Some(rest.remove(0));
            }
            startup.extra_files.extend(rest);
        }
    }
}

fn target_window(app: &AppHandle) -> Option<WebviewWindow> {
    let last = app.state::<AppState>().last_focused.lock().unwrap().clone();
    last.and_then(|label| app.get_webview_window(&label))
        .or_else(|| app.get_webview_window("main"))
        .or_else(|| app.webview_windows().into_values().next())
}

pub(crate) fn remember_focus(state: &AppState, label: &str, focused: bool) {
    if focused {
        *state.last_focused.lock().unwrap() = Some(label.to_string());
    }
}

pub(crate) fn forget_window(state: &AppState, label: &str) {
    let mut last = state.last_focused.lock().unwrap();
    if last.as_deref() == Some(label) {
        *last = None;
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_launch, startup_files, LaunchRequest};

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
}
