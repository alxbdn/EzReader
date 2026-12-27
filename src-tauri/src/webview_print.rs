use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::time::Duration;

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const STEP_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct PrintLayout {
    pub width_in: f64,
    pub height_in: f64,
    pub margin_in: f64,
    pub backgrounds: bool,
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct WebviewPrintConfig {
    pub label: &'static str,
    pub layout: PrintLayout,
    pub settle: Duration,
    pub allow_web: bool,
    pub reuse_window: bool,
}

pub(crate) trait PagePrinter {
    fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String>;
}

pub(crate) struct NoPrinter;

impl PagePrinter for NoPrinter {
    fn print(&mut self, _page: &url::Url, _out: &Path) -> Result<(), String> {
        Err("printing web pages and text to PDF is not available on this system".into())
    }
}

pub(crate) fn can_print_html_to_pdf() -> bool {
    cfg!(any(windows, target_os = "linux"))
}

static TEMP_COUNT: AtomicU64 = AtomicU64::new(0);

pub(crate) fn temp_path(name: &str) -> PathBuf {
    let count = TEMP_COUNT.fetch_add(1, Ordering::Relaxed);
    let n = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    std::env::temp_dir().join(format!("ezreader-{}-{n:x}-{count:x}-{name}", crate::tempfiles::tag()))
}

pub(crate) fn file_url(path: &Path) -> Result<url::Url, String> {
    url::Url::from_file_path(path).map_err(|()| "invalid temporary path".to_string())
}

pub(crate) fn allowed_print_navigation(url: &url::Url, allow_web: bool) -> bool {
    match url.scheme() {
        "file" | "about" => true,
        "http" | "https" => allow_web,
        _ => false,
    }
}

struct ReusableSession {
    window: WebviewWindow,
    loaded: mpsc::Receiver<()>,
}

pub(crate) struct WebviewPrinter {
    app: AppHandle,
    config: WebviewPrintConfig,
    printed: usize,
    reusable: Option<ReusableSession>,
}

impl WebviewPrinter {
    pub(crate) fn new(app: AppHandle, config: WebviewPrintConfig) -> Self {
        Self { app, config, printed: 0, reusable: None }
    }
}

impl Drop for WebviewPrinter {
    fn drop(&mut self) {
        if let Some(session) = self.reusable.take() {
            let _ = session.window.destroy();
        }
    }
}

impl PagePrinter for WebviewPrinter {
    fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String> {
        if self.config.reuse_window {
            if let Some(session) = &self.reusable {
                session.window.navigate(page.clone()).map_err(|e| e.to_string())?;
            } else {
                let (tx, rx) = mpsc::channel::<()>();
                let window = print_window(&self.app, self.config.label, page.clone(), tx, self.config.allow_web)?;
                self.reusable = Some(ReusableSession { window, loaded: rx });
            }
            let session = self.reusable.as_ref().expect("initialized above");
            session.loaded.recv_timeout(STEP_TIMEOUT).map_err(|_| "the page took too long to load".to_string())?;
            std::thread::sleep(self.config.settle);
            return print_to_pdf(&session.window, out, self.config.layout);
        }

        let (loaded_tx, loaded_rx) = mpsc::channel::<()>();
        self.printed += 1;
        let label = format!("{}-{}", self.config.label, self.printed);
        let window = print_window(&self.app, &label, page.clone(), loaded_tx, self.config.allow_web)?;
        let result = (|| {
            loaded_rx.recv_timeout(STEP_TIMEOUT).map_err(|_| "the page took too long to load".to_string())?;
            std::thread::sleep(self.config.settle);
            print_to_pdf(&window, out, self.config.layout)
        })();
        let _ = window.destroy();
        result
    }
}

fn print_window(
    app: &AppHandle,
    label: &str,
    first: url::Url,
    loaded: mpsc::Sender<()>,
    allow_web: bool,
) -> Result<WebviewWindow, String> {
    if let Some(old) = app.get_webview_window(label) {
        let _ = old.destroy();
    }
    let builder = crate::with_webdriver_args(WebviewWindowBuilder::new(app, label, WebviewUrl::External(first)))
        .title("EzReader")
        .inner_size(800.0, 1000.0)
        .position(-20000.0, -20000.0)
        .skip_taskbar(true)
        .focused(false)
        .decorations(false)
        .on_navigation(move |url| allowed_print_navigation(url, allow_web))
        .on_page_load(move |_, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = loaded.send(());
            }
        });
    builder.build().map_err(|e| e.to_string())
}

#[cfg(windows)]
fn print_to_pdf(window: &WebviewWindow, out: &Path, layout: PrintLayout) -> Result<(), String> {
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2Environment6, ICoreWebView2_7};
    use webview2_com::PrintToPdfCompletedHandler;
    use windows::core::{Interface, HSTRING, PCWSTR};

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let target = HSTRING::from(out.as_os_str());
    window
        .with_webview(move |pv| {
            let failed = tx.clone();
            let started = (|| -> windows::core::Result<()> {
                unsafe {
                    let core: ICoreWebView2_7 = pv.controller().CoreWebView2()?.cast()?;
                    let env: ICoreWebView2Environment6 = pv.environment().cast()?;
                    let settings = env.CreatePrintSettings()?;
                    settings.SetPageWidth(layout.width_in)?;
                    settings.SetPageHeight(layout.height_in)?;
                    settings.SetMarginTop(layout.margin_in)?;
                    settings.SetMarginBottom(layout.margin_in)?;
                    settings.SetMarginLeft(layout.margin_in)?;
                    settings.SetMarginRight(layout.margin_in)?;
                    settings.SetShouldPrintBackgrounds(layout.backgrounds)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                        let _ = tx.send(match result {
                            Ok(()) if ok => Ok(()),
                            Ok(()) => Err("the page could not be printed".to_string()),
                            Err(e) => Err(e.to_string()),
                        });
                        Ok(())
                    }));
                    core.PrintToPdf(PCWSTR::from_raw(target.as_ptr()), &settings, &handler)
                }
            })();
            if let Err(e) = started {
                let _ = failed.send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(STEP_TIMEOUT).map_err(|_| "printing took too long".to_string())?
}

#[cfg(target_os = "linux")]
fn print_to_pdf(window: &WebviewWindow, out: &Path, layout: PrintLayout) -> Result<(), String> {
    use webkit2gtk::PrintOperationExt;

    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let uri = file_url(out)?.to_string();
    window
        .with_webview(move |pv| {
            let op = webkit2gtk::PrintOperation::new(&pv.inner());
            let settings = gtk::PrintSettings::new();
            settings.set_printer("Print to File");
            settings.set("output-file-format", Some("pdf"));
            settings.set("output-uri", Some(&uri));
            op.set_print_settings(&settings);
            let setup = gtk::PageSetup::new();
            let mm = |inches: f64| inches * 25.4;
            setup.set_paper_size(&gtk::PaperSize::new_custom(
                "ezreader-book",
                "A5",
                mm(layout.width_in),
                mm(layout.height_in),
                gtk::Unit::Mm,
            ));
            setup.set_top_margin(mm(layout.margin_in), gtk::Unit::Mm);
            setup.set_bottom_margin(mm(layout.margin_in), gtk::Unit::Mm);
            setup.set_left_margin(mm(layout.margin_in), gtk::Unit::Mm);
            setup.set_right_margin(mm(layout.margin_in), gtk::Unit::Mm);
            op.set_page_setup(&setup);
            let done = tx.clone();
            op.connect_finished(move |_| {
                let _ = done.send(Ok(()));
            });
            op.connect_failed(move |_, err| {
                let _ = tx.send(Err(err.to_string()));
            });
            op.print();
        })
        .map_err(|e| e.to_string())?;
    rx.recv_timeout(STEP_TIMEOUT).map_err(|_| "printing took too long".to_string())??;
    for _ in 0..50 {
        if std::fs::metadata(out).map(|m| m.len() > 0).unwrap_or(false) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    Err("the printed file is missing".to_string())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn print_to_pdf(_window: &WebviewWindow, _out: &Path, _layout: PrintLayout) -> Result<(), String> {
    Err("printing to PDF is not available on this system".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temporary_pages_live_in_the_temp_folder() {
        let a = temp_path("book-0.html");
        assert!(a.starts_with(std::env::temp_dir()));
        assert_eq!(file_url(&a).unwrap().scheme(), "file");
        assert_eq!(can_print_html_to_pdf(), cfg!(any(windows, target_os = "linux")));
    }

    #[test]
    fn temporary_pages_never_share_a_name() {
        let threads: Vec<_> = (0..8)
            .map(|_| std::thread::spawn(|| (0..5000).map(|_| temp_path("book-0.html")).collect::<Vec<_>>()))
            .collect();
        let paths: std::collections::HashSet<_> = threads.into_iter().flat_map(|t| t.join().unwrap()).collect();
        assert_eq!(paths.len(), 8 * 5000);
    }

    #[test]
    fn the_print_window_reaches_the_web_only_when_asked() {
        let web = url::Url::parse("https://example.com").unwrap();
        let file = url::Url::parse("file:///tmp/a.html").unwrap();
        let script = url::Url::parse("javascript:alert(1)").unwrap();
        assert!(allowed_print_navigation(&web, true));
        assert!(!allowed_print_navigation(&web, false));
        assert!(allowed_print_navigation(&file, false));
        assert!(!allowed_print_navigation(&script, true));
    }
}
