mod commands;
mod convert;
#[cfg(test)]
mod corpus_tests;
mod error;
mod folders;
mod fsutil;
#[cfg(feature = "fuzzing")]
pub mod fuzzing;
mod grants;
mod headless;
#[cfg(test)]
mod hostile_input_tests;
mod launch;
#[cfg(target_os = "macos")]
mod macos;
mod ocr;
mod pdf;
#[cfg(not(any(windows, target_os = "macos")))]
mod rapid_ocr;
mod recovery;
mod resize_border;
mod tempfiles;
#[cfg(test)]
mod test_util;
mod webview_print;
#[cfg(windows)]
mod winrt;

use tauri::{DragDropEvent, Manager, WindowEvent};

#[derive(Debug, Default, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct StartupArgs {
    pub file_path: Option<String>,
    pub extra_files: Vec<String>,
    pub should_print: bool,
    pub unsaved: bool,
    pub save_path: Option<String>,
    pub dirty: bool,
    pub password: Option<String>,
    pub unlocked: bool,
    pub new_password: Option<String>,
    pub page: u32,
}

fn fit_to_screen(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    let Some(monitor) = window.current_monitor()? else { return Ok(()) };
    let area = monitor.work_area();
    let outer = window.outer_size()?;
    let inner = window.inner_size()?;
    let chrome = (outer.width.saturating_sub(inner.width), outer.height.saturating_sub(inner.height));
    let k = monitor.scale_factor();
    let frame = ((SIDE_WIDTH * k).round() as u32, (BARS_HEIGHT * k).round() as u32);
    let (w, h) = a4_window((area.size.width, area.size.height), frame, (MIN_WIDTH * k).round() as u32);
    window.set_size(tauri::PhysicalSize::new(w.saturating_sub(chrome.0), h.saturating_sub(chrome.1)))?;
    let x = area.position.x as i64 + (area.size.width as i64 - w as i64) / 2;
    let y = area.position.y as i64 + (area.size.height as i64 - h as i64) / 2;
    window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32))
}

const MIN_WIDTH: f64 = 720.0;
const SIDE_WIDTH: f64 = 290.0;
const BARS_HEIGHT: f64 = 122.0;

fn a4_window(area: (u32, u32), frame: (u32, u32), min_width: u32) -> (u32, u32) {
    let height = (area.1 as f64 * 0.9).round();
    let centre = (height - frame.1 as f64).max(0.0) / std::f64::consts::SQRT_2;
    let width = (centre + frame.0 as f64).round().max(min_width as f64).min(area.0 as f64 * 0.95);
    (width as u32, height as u32)
}

pub(crate) fn allow_viewing<R: tauri::Runtime, M: Manager<R>>(app: &M, path: &str) {
    grants::allow_file(path);
    let _ = app.asset_protocol_scope().allow_file(path);
}

pub(crate) fn allow_reading<R: tauri::Runtime, M: Manager<R>>(app: &M, path: &str) {
    grants::allow_reading(path);
    let _ = app.asset_protocol_scope().allow_file(path);
}

fn is_file_argument(arg: &str) -> bool {
    !arg.starts_with("--") && !arg.starts_with("data:") && !arg.contains("://")
}

fn file_argument(arg: &str) -> Option<&str> {
    if is_file_argument(arg) {
        return Some(arg);
    }
    if cfg!(all(windows, debug_assertions)) {
        return arg.strip_prefix("--").filter(|path| std::path::Path::new(path).exists());
    }
    None
}

const WEBVIEW2_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

pub(crate) fn with_webdriver_args<'a, R: tauri::Runtime, M: Manager<R>>(
    builder: tauri::WebviewWindowBuilder<'a, R, M>,
) -> tauri::WebviewWindowBuilder<'a, R, M> {
    if !cfg!(all(windows, debug_assertions)) {
        return builder;
    }
    let mut builder = builder;
    if let Ok(extra) = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS") {
        builder = builder.additional_browser_args(&format!("{WEBVIEW2_DEFAULT_ARGS} {extra}"));
    }
    if let Some(dir) = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER") {
        builder = builder.data_directory(dir.into());
    }
    builder
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let cwd = std::env::current_dir().unwrap_or_default();
    let args: Vec<String> = std::env::args().skip(1).collect();
    let context = tauri::generate_context!();
    if headless::wants_headless(&args) {
        std::process::exit(headless::run(&args, &cwd, context));
    }
    let request = launch::parse_launch(&args, &cwd);
    let should_print = request.print.is_some();
    let (file_path, extra_files) = launch::startup_files(request);
    let startup = StartupArgs { file_path, extra_files, should_print, ..Default::default() };
    let startup_files: Vec<String> = startup.file_path.iter().chain(startup.extra_files.iter()).cloned().collect();

    let mut builder = tauri::Builder::default();
    if !launch::wants_separate_instances() {
        builder = builder.plugin(tauri_plugin_single_instance::init(launch::on_second_launch));
    }
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            app.manage(commands::recovery::store_for(app.handle())?);
            app.manage(commands::folders::store_for(app.handle())?);
            std::thread::spawn(tempfiles::sweep_leftovers);
            let handle = app.handle().clone();
            std::thread::spawn(move || commands::quick_look::resume_quick_look(handle));
            for path in &startup_files {
                allow_viewing(app, path);
            }
            if let Some(config) = app.config().app.windows.first() {
                let main =
                    with_webdriver_args(tauri::WebviewWindowBuilder::from_config(app.handle(), config)?).build()?;
                let _ = fit_to_screen(&main);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                for p in paths {
                    allow_viewing(window, &p.to_string_lossy());
                }
            }
            WindowEvent::Focused(focused) => {
                window.state::<launch::LaunchState>().focus_window(window.label(), *focused)
            }
            WindowEvent::Destroyed => {
                window.state::<launch::LaunchState>().destroy_window(window.label());
                window.state::<commands::read_aloud::ReadAloud>().stop_window(window.label());
                window.state::<commands::audio_export::AudioExports>().stop_window(window.label());
            }
            _ => {}
        })
        .manage(launch::LaunchState::new(startup))
        .manage(commands::compress::CompressCancel::default())
        .manage(commands::update::PendingUpdate::default())
        .manage(commands::read_aloud::ReadAloud::default())
        .manage(commands::audio_export::AudioExports::default())
        .invoke_handler(tauri::generate_handler![
            commands::pdf::list_system_fonts,
            commands::pdf::list_pdf_fonts,
            commands::compress::compress_pdf,
            commands::compress::cancel_compression,
            commands::compress::estimate_compression,
            commands::security::encrypt_pdf,
            commands::security::decrypt_pdf,
            commands::sign::list_signing_certificates,
            commands::sign::open_certificate_dialog,
            commands::sign::inspect_pdf_signatures,
            commands::sign::sign_pdf_with_certificate,
            commands::dialog::open_pages_dialog,
            commands::dialog::open_document_dialog,
            commands::dialog::open_documents_dialog,
            commands::dialog::save_pdf_dialog,
            commands::dialog::pick_directory_dialog,
            commands::dialog::open_image_dialog,
            commands::dialog::open_stamp_dialog,
            commands::dialog::open_images_dialog,
            commands::folders::saved_folders,
            commands::folders::pick_folder,
            commands::folders::save_folder,
            commands::folders::forget_folder,
            commands::folders::list_folder,
            commands::folders::open_folder_file,
            commands::files::rename_file,
            commands::files::file_identity,
            commands::files::load_picture,
            commands::files::load_svg,
            commands::files::inflate_raw,
            commands::book_pdf::can_print_html_to_pdf,
            commands::book_pdf::export_book_pdf,
            commands::files::existing_files,
            commands::files::write_image_file,
            commands::files::temp_tag,
            commands::convert::convert_text,
            commands::convert::save_as_dialog,
            commands::ocr::ocr_languages,
            commands::ocr::ocr_image,
            commands::pdf::get_page_count,
            commands::pdf::save_annotated_pdf,
            commands::pdf::strip_annotation_streams,
            commands::pdf::read_annotations,
            commands::pdf::open_for_display,
            commands::pdf::rearrange_pages,
            commands::pdf::extract_pdf_pages,
            commands::pdf::export_flattened_pages,
            commands::pdf::straighten_pages,
            commands::pdf::embed_ocr_text,
            commands::pdf::split_pdf,
            commands::pdf::redact_pages,
            commands::pdf::watermark_pages,
            commands::pdf::adjust_pages,
            commands::print::list_printers,
            commands::print::printer_sheet,
            commands::print::print_pages,
            commands::shell::get_startup_args,
            commands::default_reader::check_pdf_association,
            commands::default_reader::is_default_pdf_reader,
            commands::default_reader::register_pdf_handler,
            commands::default_reader::unregister_pdf_handler,
            commands::default_reader::register_print_verb,
            commands::default_reader::open_default_apps_settings,
            commands::shell::open_url,
            commands::recovery::save_recovery,
            commands::recovery::clear_recovery,
            commands::recovery::list_recoveries,
            commands::recovery::restore_recovery,
            commands::recovery::discard_recovery,
            commands::quick_look::quick_look_state,
            commands::quick_look::set_quick_look,
            commands::read_aloud::read_aloud_available,
            commands::read_aloud::start_voice,
            commands::read_aloud::say,
            commands::read_aloud::cancel_speech,
            commands::read_aloud::stop_voice,
            commands::audio_export::export_audio,
            commands::audio_export::stop_audio_export,
            commands::update::check_for_update,
            commands::update::install_update,
            commands::update::prepare_update,
            commands::window::open_pages_in_new_window,
            commands::window::extract_pages_to_temp,
            commands::window::open_file_in_new_window,
            commands::window::pictures_to_new_pdf,
            commands::window::tab_drag_hover,
            commands::window::tab_drag_end,
            commands::window::move_tab,
            resize_border::set_resize_border,
        ])
        .build(context)
        .expect("error while building tauri application")
        .run(|_app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                open_from_finder(_app, urls);
            }
            if let tauri::RunEvent::Exit = event {
                _app.state::<commands::read_aloud::ReadAloud>().stop();
                _app.state::<commands::audio_export::AudioExports>().stop();
                tempfiles::remove_own();
                if let Some(store) = _app.try_state::<recovery::RecoveryStore>() {
                    store.close();
                }
                commands::update::apply_on_exit(_app);
            }
        })
}

#[cfg(target_os = "macos")]
pub(crate) const TRAFFIC_LIGHTS: (f64, f64) = (14.0, 18.0);

#[cfg(target_os = "macos")]
fn open_from_finder(app: &tauri::AppHandle, urls: &[url::Url]) {
    let paths: Vec<String> =
        urls.iter().filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect();
    if !paths.is_empty() {
        launch::deliver_files(app, paths);
    }
}

#[cfg(test)]
mod icon_tests {
    #[test]
    fn the_window_icon_is_the_biggest_image_of_icon_ico() {
        let d = include_bytes!("../icons/icon.ico");
        let count = u16::from_le_bytes([d[4], d[5]]) as usize;
        let side = |i: usize| match d[6 + 16 * i] {
            0 => 256,
            w => u32::from(w),
        };
        assert!(count > 1);
        assert_eq!(side(0), (0..count).map(side).max().unwrap());
    }
}

#[cfg(test)]
mod fit_tests {
    use super::a4_window;

    #[test]
    fn the_central_area_opens_in_a4_portrait() {
        let (w, h) = a4_window((2560, 1400), (290, 122), 720);
        assert_eq!(h, 1260);
        assert_eq!(w, 1095);
        let ratio = (h - 122) as f64 / (w - 290) as f64;
        assert!((ratio - std::f64::consts::SQRT_2).abs() < 0.01);
    }

    #[test]
    fn a_short_screen_keeps_the_minimum_width() {
        assert_eq!(a4_window((1366, 600), (290, 122), 720), (720, 540));
    }

    #[test]
    fn a_narrow_screen_caps_the_width() {
        assert_eq!(a4_window((800, 1400), (290, 122), 720).0, 760);
    }
}

#[cfg(test)]
mod startup_args_tests {
    use super::StartupArgs;

    #[test]
    fn a_clean_tab_moves_without_the_unsaved_flag() {
        let tab: StartupArgs =
            serde_json::from_str(r#"{"shouldPrint":false,"page":3,"filePath":"C:\\a.pdf"}"#).unwrap();
        assert_eq!(tab.file_path.as_deref(), Some("C:\\a.pdf"));
        assert!(!tab.unsaved);
        assert!(!tab.dirty);
        assert_eq!(tab.page, 3);
    }

    #[test]
    fn a_protected_tab_moves_with_its_password() {
        let tab: StartupArgs = serde_json::from_str(r#"{"filePath":"/a.pdf","password":"pw"}"#).unwrap();
        assert_eq!(tab.password.as_deref(), Some("pw"));
        assert!(!tab.should_print);
    }

    #[test]
    fn a_tab_moves_with_the_password_that_waits_for_a_save() {
        let tab: StartupArgs = serde_json::from_str(r#"{"filePath":"/a.pdf","newPassword":"pw"}"#).unwrap();
        assert_eq!(serde_json::to_value(&tab).unwrap()["newPassword"], "pw");
        assert!(tab.password.is_none());
    }
}

#[cfg(test)]
mod tests {
    use super::{file_argument, is_file_argument};

    #[test]
    fn only_paths_count_as_the_file_to_open() {
        assert!(is_file_argument("C:\\Users\\a\\doc.pdf"));
        assert!(is_file_argument("/home/a/doc.pdf"));
        assert!(!is_file_argument("--remote-debugging-port=0"));
        assert!(!is_file_argument("data:,"));
        assert!(!is_file_argument("about://blank"));
    }

    #[test]
    fn a_switch_is_not_a_file_unless_a_debug_windows_driver_wraps_a_real_path() {
        let real = std::env::temp_dir().join(format!("ezreader-argument-{}.pdf", std::process::id()));
        std::fs::write(&real, b"%PDF-1.4").unwrap();
        let wrapped = format!("--{}", real.display());
        assert_eq!(file_argument(&wrapped).is_some(), cfg!(all(windows, debug_assertions)));
        assert_eq!(file_argument("--remote-debugging-port=0"), None);
        assert_eq!(file_argument("/home/a/doc.pdf"), Some("/home/a/doc.pdf"));
        let _ = std::fs::remove_file(real);
    }
}
