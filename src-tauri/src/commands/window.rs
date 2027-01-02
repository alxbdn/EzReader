use crate::error::{CmdResult, PdfError};
use crate::grants::{GrantedFile, ReadOnlyFile, RequestedPath};
use std::sync::atomic::{AtomicU32, Ordering};

use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::launch::LaunchState;
use crate::StartupArgs;

static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);

pub(crate) fn safe_file_name(name: &str) -> String {
    let cleaned: String =
        name.chars().map(|c| if "<>:\"/\\|?*".contains(c) || c.is_control() { '_' } else { c }).collect();
    let trimmed = cleaned.trim().trim_end_matches('.').trim();
    if trimmed.is_empty() {
        "Pages.pdf".to_string()
    } else {
        trimmed.to_string()
    }
}

fn window_file(name: &str) -> CmdResult<GrantedFile> {
    let n = NEXT_WINDOW.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ezreader-window-{}-{n}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    crate::grants::file(dir.join(safe_file_name(name)))
}

fn viewable(app: &AppHandle, file: &GrantedFile) -> String {
    let path = file.to_string_lossy().into_owned();
    crate::allow_viewing(app, &path);
    path
}

async fn extract_to_temp(input_path: RequestedPath, pages: Vec<u32>, name: &str) -> CmdResult<GrantedFile> {
    let input = input_path.file()?;
    let out = window_file(name)?;
    tauri::async_runtime::spawn_blocking(move || {
        let keep: std::collections::HashSet<u32> = pages.into_iter().collect();
        crate::pdf::document::extract_pages(&input, &out, &keep).map(|()| out)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn open_pages_in_new_window(
    app: AppHandle,
    input_path: RequestedPath,
    pages: Vec<u32>,
    name: String,
    unlocked: bool,
    x: Option<f64>,
    y: Option<f64>,
) -> CmdResult<()> {
    let out = extract_to_temp(input_path, pages, &name).await?;
    let args = StartupArgs { file_path: Some(viewable(&app, &out)), unsaved: true, unlocked, ..Default::default() };
    open_window(&app, args, x.zip(y).map(|(x, y)| (x - 160.0, y - 16.0)))
}

#[tauri::command]
pub async fn extract_pages_to_temp(
    app: AppHandle,
    input_path: RequestedPath,
    pages: Vec<u32>,
    name: String,
) -> CmdResult<String> {
    Ok(viewable(&app, &extract_to_temp(input_path, pages, &name).await?))
}

fn args_to_open(path: &RequestedPath) -> CmdResult<StartupArgs> {
    Ok(StartupArgs { file_path: Some(path.reading()?.to_string()), ..Default::default() })
}

#[tauri::command(async)]
pub fn open_file_in_new_window(app: AppHandle, path: RequestedPath) -> CmdResult<()> {
    open_window(&app, args_to_open(&path)?, None)
}

pub(crate) fn open_window(app: &AppHandle, args: StartupArgs, position: Option<(f64, f64)>) -> CmdResult<()> {
    let n = NEXT_WINDOW.fetch_add(1, Ordering::Relaxed);
    let label = format!("doc-{n}");
    app.state::<LaunchState>().register_window(label.clone(), args);

    let mut builder =
        crate::with_webdriver_args(WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into())))
            .title("EzReader")
            .inner_size(1100.0, 760.0)
            .min_inner_size(720.0, 480.0)
            .resizable(true);
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(tauri::LogicalPosition::new(crate::TRAFFIC_LIGHTS.0, crate::TRAFFIC_LIGHTS.1));
    }
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.decorations(false);
    }
    if let Some((x, y)) = position {
        builder = builder.position(x, y);
    }
    if let Err(e) = builder.build() {
        app.state::<LaunchState>().destroy_window(&label);
        return Err(PdfError::from(e.to_string()));
    }
    Ok(())
}

static TAB_HOVER: Mutex<Option<String>> = Mutex::new(None);

fn window_at(app: &AppHandle, own: &str, x: f64, y: f64) -> Option<String> {
    let mut hits: Vec<String> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, w)| {
            if label == own || !w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false) {
                return false;
            }
            let (Ok(sf), Ok(pos), Ok(size)) = (w.scale_factor(), w.outer_position(), w.outer_size()) else {
                return false;
            };
            let pos = pos.to_logical::<f64>(sf);
            let size = size.to_logical::<f64>(sf);
            contains((pos.x, pos.y, size.width, size.height), (x, y))
        })
        .map(|(label, _)| label)
        .collect();
    hits.sort_by_key(|l| !app.get_webview_window(l).and_then(|w| w.is_focused().ok()).unwrap_or(false));
    hits.into_iter().next()
}

fn contains((left, top, width, height): (f64, f64, f64, f64), (x, y): (f64, f64)) -> bool {
    x >= left && x < left + width && y >= top && y < top + height
}

fn set_hover(app: &AppHandle, target: Option<String>) {
    let mut hover = TAB_HOVER.lock().unwrap();
    if *hover == target {
        return;
    }
    if let Some(old) = hover.take() {
        let _ = app.emit_to(old.as_str(), "tab-drag-hover", false);
    }
    if let Some(new) = &target {
        let _ = app.emit_to(new.as_str(), "tab-drag-hover", true);
    }
    *hover = target;
}

#[tauri::command]
pub fn tab_drag_hover(app: AppHandle, window: WebviewWindow, x: f64, y: f64) -> bool {
    let target = window_at(&app, window.label(), x, y);
    let over = target.is_some();
    set_hover(&app, target);
    over
}

#[tauri::command]
pub fn tab_drag_end(app: AppHandle) {
    set_hover(&app, None);
}

fn file_of_tab(tab: &StartupArgs) -> CmdResult<ReadOnlyFile> {
    let file = crate::grants::reading(tab.file_path.as_ref().ok_or("No file")?)?;
    if let Some(save) = &tab.save_path {
        crate::grants::file(save)?;
    }
    Ok(file)
}

#[tauri::command]
pub async fn move_tab(
    app: AppHandle,
    window: WebviewWindow,
    x: f64,
    y: f64,
    mut tab: StartupArgs,
    name: Option<String>,
    allow_new: bool,
) -> CmdResult<String> {
    let file = file_of_tab(&tab)?;
    tab.should_print = false;
    let target = window_at(&app, window.label(), x, y);
    set_hover(&app, None);
    if target.is_none() && !allow_new {
        return Ok("stayed".into());
    }
    if let Some(name) = name {
        let out = window_file(&name)?;
        file.copy_to(&out).map_err(|e| e.to_string())?;
        tab.file_path = Some(viewable(&app, &out));
    }
    match target.and_then(|l| app.get_webview_window(&l)) {
        Some(w) => {
            w.emit_to(w.label(), "tab-received", &tab).map_err(|e| e.to_string())?;
            let _ = w.set_focus();
            Ok("merged".into())
        }
        None => {
            open_window(&app, tab, Some((x - 160.0, y - 16.0)))?;
            Ok("window".into())
        }
    }
}

pub(crate) fn new_document_dir() -> CmdResult<std::path::PathBuf> {
    let n = NEXT_WINDOW.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("ezreader-window-new-{}-{n}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

async fn pictures_to_temp(image_paths: Vec<RequestedPath>, name: &str) -> CmdResult<GrantedFile> {
    let images = image_paths.iter().map(RequestedPath::file).collect::<CmdResult<Vec<_>>>()?;
    let out = crate::grants::file(new_document_dir()?.join(safe_file_name(name)))?;
    tauri::async_runtime::spawn_blocking(move || crate::pdf::document::images_to_pdf(&images, &out).map(|()| out))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pictures_to_new_pdf(app: AppHandle, image_paths: Vec<RequestedPath>, name: String) -> CmdResult<String> {
    Ok(viewable(&app, &pictures_to_temp(image_paths, &name).await?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, not_granted, requested, tmp};
    use tauri::async_runtime::block_on;

    #[test]
    fn commands_that_open_a_window_refuse_paths_that_were_not_granted() {
        let secret = || requested(not_granted("secret.pdf"));
        assert_refused("extract pages", block_on(extract_to_temp(secret(), vec![1], "Pages.pdf")));
        assert_refused("open a file", args_to_open(&secret()));
        let pictures = vec![requested(tmp("window-picture.png")), requested(not_granted("secret.png"))];
        assert_refused("pictures", block_on(pictures_to_temp(pictures, "Pictures.pdf")));
    }

    #[test]
    fn a_tab_moves_only_with_granted_paths() {
        let tab = |file: &std::path::Path, save: Option<&std::path::Path>| StartupArgs {
            file_path: Some(file.to_string_lossy().into_owned()),
            save_path: save.map(|path| path.to_string_lossy().into_owned()),
            ..Default::default()
        };
        let (secret, granted) = (not_granted("secret.pdf"), std::path::PathBuf::from(tmp("tab.pdf")));
        assert_refused("the file of a tab", file_of_tab(&tab(&secret, None)));
        assert_refused("the path to save to", file_of_tab(&tab(&granted, Some(&secret))));
        assert!(file_of_tab(&tab(&granted, Some(&granted))).is_ok());
        assert_eq!(file_of_tab(&StartupArgs::default()).unwrap_err().detail, "No file");

        let note = not_granted("tab-of-a-workspace.md");
        crate::grants::allow_reading(&note.to_string_lossy());
        assert!(file_of_tab(&tab(&note, None)).is_ok());
        assert_refused("save to a file open to read", file_of_tab(&tab(&note, Some(&note))));
    }

    #[test]
    fn a_window_gets_its_own_granted_file() {
        let file = window_file("a/b.pdf").unwrap();
        assert!(file.ends_with("a_b.pdf"));
        assert!(file.parent().unwrap().is_dir());
        std::fs::remove_dir_all(file.parent().unwrap()).unwrap();
    }

    #[test]
    fn a_point_is_in_a_window_up_to_its_edge() {
        let w = (100.0, 50.0, 800.0, 600.0);
        assert!(contains(w, (100.0, 50.0)));
        assert!(contains(w, (899.0, 649.0)));
        assert!(!contains(w, (900.0, 300.0)));
        assert!(!contains(w, (99.0, 300.0)));
        assert!(!contains(w, (300.0, 650.0)));
    }

    #[test]
    fn new_documents_get_their_own_temp_folder() {
        let a = new_document_dir().unwrap();
        let b = new_document_dir().unwrap();
        assert_ne!(a, b);
        assert!(a.file_name().unwrap().to_string_lossy().starts_with("ezreader-window-"));
        assert_eq!(a.parent().unwrap(), std::env::temp_dir().as_path());
        std::fs::remove_dir_all(&a).ok();
        std::fs::remove_dir_all(&b).ok();
    }

    #[test]
    fn file_names_are_made_safe() {
        assert_eq!(safe_file_name("report (pages 2-3).pdf"), "report (pages 2-3).pdf");
        assert_eq!(safe_file_name("a/b:c?.pdf"), "a_b_c_.pdf");
        assert_eq!(safe_file_name("  ...  "), "Pages.pdf");
    }
}
