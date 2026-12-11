use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Duration;

use crate::commands::book_pdf::PrintLayout;
use crate::commands::pdf::PageSlot;

pub(crate) const USAGE: &str = "Usage: ezreader --headless --print-to-pdf[=<output.pdf>] <input>...
Inputs: web pages (.html, .htm, .xhtml, .svg, http:// or https:// links), text files (.txt, .md, .csv, .log), pictures (.png, .jpg, .jpeg, .webp, .gif, .bmp) and PDF files.
Several inputs are joined into one PDF, in order. Without a name, the output is output.pdf in the current folder.";

const PAGE_LAYOUT: PrintLayout = PrintLayout { width_in: 8.27, height_in: 11.69, margin_in: 0.4, backgrounds: true };
const PRINT_WINDOW: &str = "headless-print";
const SETTLE: Duration = Duration::from_millis(500);
const TEXT_EXTENSIONS: [&str; 4] = ["txt", "md", "csv", "log"];

pub(crate) const EXIT_OK: i32 = 0;
pub(crate) const EXIT_FAILED: i32 = 1;
pub(crate) const EXIT_USAGE: i32 = 2;

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Input {
    Picture(PathBuf),
    Pdf(PathBuf),
    Text(PathBuf),
    Page(url::Url),
}

impl Input {
    fn needs_webview(&self) -> bool {
        matches!(self, Input::Text(_) | Input::Page(_))
    }
}

#[derive(Debug, PartialEq)]
pub(crate) struct HeadlessRequest {
    pub output: PathBuf,
    pub inputs: Vec<Input>,
}

impl HeadlessRequest {
    pub fn needs_webview(&self) -> bool {
        self.inputs.iter().any(Input::needs_webview)
    }
}

pub(crate) fn wants_headless(args: &[String]) -> bool {
    args.iter().any(|a| a == "--headless")
}

fn absolute(path: &Path, cwd: &Path) -> PathBuf {
    let full = if path.is_absolute() { path.to_path_buf() } else { cwd.join(path) };
    std::path::absolute(&full).unwrap_or(full)
}

fn extension(path: &Path) -> String {
    path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default()
}

fn classify(arg: &str, cwd: &Path) -> Result<Input, String> {
    if let Ok(link) = url::Url::parse(arg) {
        match link.scheme() {
            "http" | "https" => return Ok(Input::Page(link)),
            "file" => {
                let path = link.to_file_path().map_err(|()| format!("{arg}: not a local file"))?;
                return classify_path(path);
            }
            scheme if scheme.len() > 1 => return Err(format!("{arg}: {scheme} links are not supported")),
            _ => {}
        }
    }
    classify_path(absolute(Path::new(arg), cwd))
}

fn classify_path(path: PathBuf) -> Result<Input, String> {
    if !path.is_file() {
        return Err(format!("{}: file not found", path.display()));
    }
    let ext = extension(&path);
    Ok(if ext == "pdf" {
        Input::Pdf(path)
    } else if crate::commands::dialog::IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        Input::Picture(path)
    } else if TEXT_EXTENSIONS.contains(&ext.as_str()) {
        Input::Text(path)
    } else {
        let link = url::Url::from_file_path(&path).map_err(|()| format!("{}: invalid path", path.display()))?;
        Input::Page(link)
    })
}

pub(crate) fn parse(args: &[String], cwd: &Path) -> Result<HeadlessRequest, String> {
    let mut output = None;
    let mut inputs = Vec::new();
    for arg in args {
        if arg == "--headless" {
            continue;
        }
        if arg == "--print-to-pdf" {
            output.get_or_insert_with(|| cwd.join("output.pdf"));
            continue;
        }
        if let Some(path) = arg.strip_prefix("--print-to-pdf=") {
            let path = path.trim_matches('"');
            if path.is_empty() {
                return Err("--print-to-pdf= needs a file name".into());
            }
            output = Some(absolute(Path::new(path), cwd));
            continue;
        }
        if arg.starts_with("--") {
            continue;
        }
        inputs.push(classify(arg, cwd)?);
    }
    let output = output.ok_or("--headless needs --print-to-pdf")?;
    if inputs.is_empty() {
        return Err("give at least one file or link to print".into());
    }
    if extension(&output) != "pdf" {
        return Err(format!("{}: the output must end in .pdf", output.display()));
    }
    if output.parent().is_some_and(|dir| !dir.is_dir()) {
        return Err(format!("{}: the folder does not exist", output.display()));
    }
    Ok(HeadlessRequest { output, inputs })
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

fn html_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            c => out.push(c),
        }
    }
    out
}

pub(crate) fn text_page(text: &str) -> String {
    format!(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><style>body{{margin:0}}pre{{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:10pt/1.4 ui-monospace,Consolas,\"DejaVu Sans Mono\",monospace}}</style></head><body><pre>{}</pre></body></html>",
        html_escape(text)
    )
}

struct Parts {
    files: Vec<PathBuf>,
    temps: Vec<PathBuf>,
}

impl Parts {
    fn temp(&mut self, ext: &str) -> PathBuf {
        let path = crate::commands::book_pdf::temp_path(&format!("headless-{}.{ext}", self.temps.len()));
        self.temps.push(path.clone());
        path
    }
}

impl Drop for Parts {
    fn drop(&mut self) {
        for path in &self.temps {
            let _ = std::fs::remove_file(path);
        }
    }
}

fn flush_pictures(pictures: &mut Vec<(String, Vec<u8>)>, parts: &mut Parts) -> Result<(), String> {
    if pictures.is_empty() {
        return Ok(());
    }
    let out = parts.temp("pdf");
    crate::commands::pdf::image_bytes_to_pdf(pictures, &out.to_string_lossy())?;
    parts.files.push(out);
    pictures.clear();
    Ok(())
}

fn print_text(path: &Path, out: &Path, printer: &mut dyn PagePrinter, parts: &mut Parts) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let html = parts.temp("html");
    std::fs::write(&html, text_page(&String::from_utf8_lossy(&bytes))).map_err(|e| e.to_string())?;
    let link = url::Url::from_file_path(&html).map_err(|()| "invalid temporary path".to_string())?;
    printer.print(&link, out)
}

pub(crate) fn render(request: &HeadlessRequest, printer: &mut dyn PagePrinter) -> Result<(), String> {
    let mut parts = Parts { files: Vec::new(), temps: Vec::new() };
    let mut pictures: Vec<(String, Vec<u8>)> = Vec::new();
    for input in &request.inputs {
        if let Input::Picture(path) = input {
            let name = path.display().to_string();
            let bytes = crate::commands::files::read_image_bytes(&path.to_string_lossy())
                .map_err(|e| format!("{name}: {e}"))?;
            pictures.push((name, bytes));
            continue;
        }
        flush_pictures(&mut pictures, &mut parts)?;
        match input {
            Input::Pdf(path) => parts.files.push(path.clone()),
            Input::Text(path) => {
                let out = parts.temp("pdf");
                print_text(path, &out, printer, &mut parts)?;
                parts.files.push(out);
            }
            Input::Page(link) => {
                let out = parts.temp("pdf");
                printer.print(link, &out).map_err(|e| format!("{link}: {e}"))?;
                parts.files.push(out);
            }
            Input::Picture(_) => {}
        }
    }
    flush_pictures(&mut pictures, &mut parts)?;
    join(&parts.files, &request.output)
}

fn join(files: &[PathBuf], output: &Path) -> Result<(), String> {
    let output_text = output.to_string_lossy().into_owned();
    match files {
        [] => Err("nothing to print".into()),
        [only] => {
            lopdf::Document::load(only).map_err(|e| format!("{}: {e}", only.display()))?;
            crate::fsutil::copy_atomic(only, output)
        }
        [first, ..] => {
            let mut slots = Vec::new();
            for (i, file) in files.iter().enumerate() {
                let doc = lopdf::Document::load(file).map_err(|e| format!("{}: {e}", file.display()))?;
                let count = doc.get_pages().len() as u32;
                let path = file.to_string_lossy().into_owned();
                slots.extend((1..=count).map(|page| {
                    if i == 0 {
                        PageSlot::Original { page, rotation: 0 }
                    } else {
                        PageSlot::Imported { path: path.clone(), page, rotation: 0 }
                    }
                }));
                crate::grants::allow_file(&path);
            }
            let first_text = first.to_string_lossy().into_owned();
            crate::grants::allow_file(&output_text);
            crate::commands::pdf::rearrange_pages(first_text, output_text, slots).map_err(|e| e.to_string())
        }
    }
}

struct WebviewPrinter {
    app: tauri::AppHandle,
    printed: usize,
}

impl PagePrinter for WebviewPrinter {
    fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String> {
        use crate::commands::book_pdf::{print_to_pdf, print_window, STEP_TIMEOUT};
        let (loaded_tx, loaded_rx) = mpsc::channel::<()>();
        self.printed += 1;
        let label = format!("{PRINT_WINDOW}-{}", self.printed);
        let window = print_window(&self.app, &label, page.clone(), loaded_tx, true).map_err(|e| e.to_string())?;
        let result = (|| {
            loaded_rx.recv_timeout(STEP_TIMEOUT).map_err(|_| "the page took too long to load".to_string())?;
            std::thread::sleep(SETTLE);
            print_to_pdf(&window, out, PAGE_LAYOUT).map_err(|e| e.to_string())
        })();
        let _ = window.destroy();
        result
    }
}

fn report(message: &str) {
    attach_console();
    eprintln!("ezreader: {message}");
}

#[cfg(windows)]
fn attach_console() {
    use std::sync::Once;
    static ATTACH: Once = Once::new();
    ATTACH.call_once(|| unsafe {
        winapi::um::wincon::AttachConsole(winapi::um::wincon::ATTACH_PARENT_PROCESS);
    });
}

#[cfg(not(windows))]
fn attach_console() {}

fn finish(result: Result<(), String>, output: &Path) -> i32 {
    match result {
        Ok(()) => {
            attach_console();
            println!("{}", output.display());
            EXIT_OK
        }
        Err(e) => {
            report(&e);
            EXIT_FAILED
        }
    }
}

pub(crate) fn run(args: &[String], cwd: &Path, context: tauri::Context<tauri::Wry>) -> i32 {
    let request = match parse(args, cwd) {
        Ok(request) => request,
        Err(e) => {
            report(&format!("{e}\n{USAGE}"));
            return EXIT_USAGE;
        }
    };
    if !request.needs_webview() || !crate::commands::book_pdf::can_print_html_to_pdf() {
        return finish(render(&request, &mut NoPrinter), &request.output);
    }
    run_with_webview(request, context)
}

fn run_with_webview(request: HeadlessRequest, context: tauri::Context<tauri::Wry>) -> i32 {
    let app = match tauri::Builder::default().build(context) {
        Ok(app) => app,
        Err(e) => {
            report(&e.to_string());
            return EXIT_FAILED;
        }
    };
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let mut printer = WebviewPrinter { app: handle.clone(), printed: 0 };
        let code = finish(render(&request, &mut printer), &request.output);
        handle.exit(code);
    });
    app.run_return(|_, event| {
        if let tauri::RunEvent::ExitRequested { code: None, api, .. } = event {
            api.prevent_exit();
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::tmp;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn touch(name: &str, bytes: &[u8]) -> PathBuf {
        let path = PathBuf::from(tmp(name));
        std::fs::write(&path, bytes).unwrap();
        path
    }

    fn png() -> Vec<u8> {
        let mut bytes = Vec::new();
        image::RgbImage::from_pixel(4, 2, image::Rgb([200, 10, 10]))
            .write_to(&mut std::io::Cursor::new(&mut bytes), image::ImageFormat::Png)
            .unwrap();
        bytes
    }

    fn pdf_pages(path: &Path) -> usize {
        lopdf::Document::load(path).unwrap().get_pages().len()
    }

    struct FakePrinter {
        printed: Vec<url::Url>,
    }

    impl PagePrinter for FakePrinter {
        fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String> {
            self.printed.push(page.clone());
            crate::commands::pdf::image_bytes_to_pdf(&[("page".into(), png())], &out.to_string_lossy())
        }
    }

    #[test]
    fn only_a_headless_switch_starts_headless_mode() {
        assert!(wants_headless(&args(&["--headless", "--print-to-pdf", "a.html"])));
        assert!(!wants_headless(&args(&["--print", "a.pdf"])));
        assert!(!wants_headless(&args(&["a.pdf"])));
    }

    #[test]
    fn reads_the_output_and_classifies_each_input() {
        let cwd = std::env::temp_dir();
        let html = touch("cli-page.html", b"<p>hi</p>");
        let text = touch("cli-notes.txt", b"hi");
        let picture = touch("cli-pic.png", &png());
        let request = parse(
            &args(&[
                "--headless",
                "--disable-gpu",
                "--print-to-pdf=out.pdf",
                html.to_str().unwrap(),
                text.to_str().unwrap(),
                picture.to_str().unwrap(),
                "https://example.com/a",
            ]),
            &cwd,
        )
        .unwrap();
        assert_eq!(request.output, absolute(Path::new("out.pdf"), &cwd));
        assert_eq!(
            request.inputs,
            vec![
                Input::Page(url::Url::from_file_path(&html).unwrap()),
                Input::Text(text.clone()),
                Input::Picture(picture.clone()),
                Input::Page(url::Url::parse("https://example.com/a").unwrap()),
            ]
        );
        assert!(request.needs_webview());
        for path in [html, text, picture] {
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn a_bare_print_to_pdf_writes_output_pdf_in_the_current_folder() {
        let cwd = std::env::temp_dir();
        let request = parse(&args(&["--headless", "--print-to-pdf", "https://example.com"]), &cwd).unwrap();
        assert_eq!(request.output, cwd.join("output.pdf"));
    }

    #[test]
    fn refuses_bad_requests() {
        let cwd = std::env::temp_dir();
        assert!(parse(&args(&["--headless", "https://example.com"]), &cwd).unwrap_err().contains("--print-to-pdf"));
        assert!(parse(&args(&["--headless", "--print-to-pdf=a.pdf"]), &cwd).is_err());
        assert!(parse(&args(&["--headless", "--print-to-pdf=a.png", "https://example.com"]), &cwd)
            .unwrap_err()
            .contains(".pdf"));
        assert!(parse(&args(&["--headless", "--print-to-pdf=a.pdf", "missing-file.html"]), &cwd)
            .unwrap_err()
            .contains("not found"));
        assert!(parse(&args(&["--headless", "--print-to-pdf=a.pdf", "ftp://x.y/a"]), &cwd).is_err());
        assert!(parse(&args(&["--headless", "--print-to-pdf=no-such-dir/a.pdf", "https://x.y"]), &cwd)
            .unwrap_err()
            .contains("folder"));
    }

    #[test]
    fn pictures_become_a_pdf_without_a_webview() {
        let first = touch("cli-one.png", &png());
        let second = touch("cli-two.png", &png());
        let output = PathBuf::from(tmp("cli-pictures.pdf"));
        let request = HeadlessRequest {
            output: output.clone(),
            inputs: vec![Input::Picture(first.clone()), Input::Picture(second.clone())],
        };
        assert!(!request.needs_webview());
        render(&request, &mut NoPrinter).unwrap();
        assert_eq!(pdf_pages(&output), 2);
        for path in [first, second, output] {
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn mixed_inputs_are_joined_in_order() {
        let picture = touch("cli-mixed.png", &png());
        let existing = PathBuf::from(tmp("cli-existing.pdf"));
        crate::commands::pdf::image_bytes_to_pdf(
            &[("a".into(), png()), ("b".into(), png()), ("c".into(), png())],
            &existing.to_string_lossy(),
        )
        .unwrap();
        let text = touch("cli-mixed.txt", b"a < b & c");
        let output = PathBuf::from(tmp("cli-mixed.pdf"));
        let link = url::Url::parse("https://example.com/").unwrap();
        let request = HeadlessRequest {
            output: output.clone(),
            inputs: vec![
                Input::Page(link.clone()),
                Input::Pdf(existing.clone()),
                Input::Picture(picture.clone()),
                Input::Text(text.clone()),
            ],
        };
        let mut printer = FakePrinter { printed: Vec::new() };
        render(&request, &mut printer).unwrap();
        assert_eq!(pdf_pages(&output), 1 + 3 + 1 + 1);
        assert_eq!(printer.printed[0], link);
        assert_eq!(printer.printed[1].scheme(), "file");
        for path in [picture, existing, text, output] {
            let _ = std::fs::remove_file(path);
        }
    }

    #[test]
    fn web_pages_fail_cleanly_without_a_printer() {
        let output = PathBuf::from(tmp("cli-none.pdf"));
        let request = HeadlessRequest {
            output: output.clone(),
            inputs: vec![Input::Page(url::Url::parse("https://example.com/").unwrap())],
        };
        assert!(render(&request, &mut NoPrinter).unwrap_err().contains("not available"));
        assert!(!output.exists());
    }

    #[test]
    fn a_single_pdf_input_is_copied_after_a_check() {
        let bad = touch("cli-bad.pdf", b"not a pdf");
        let output = PathBuf::from(tmp("cli-bad-out.pdf"));
        let request = HeadlessRequest { output: output.clone(), inputs: vec![Input::Pdf(bad.clone())] };
        assert!(render(&request, &mut NoPrinter).is_err());
        assert!(!output.exists());
        let _ = std::fs::remove_file(bad);
    }

    #[test]
    fn text_is_escaped_into_a_page() {
        let html = text_page("<b>x</b> & y");
        assert!(html.contains("&lt;b&gt;x&lt;/b&gt; &amp; y"));
        assert!(html.contains("charset=\"utf-8\""));
    }

    #[test]
    fn the_print_window_reaches_the_web_only_when_asked() {
        use crate::commands::book_pdf::allowed_print_navigation;
        let web = url::Url::parse("https://example.com").unwrap();
        let file = url::Url::parse("file:///tmp/a.html").unwrap();
        let script = url::Url::parse("javascript:alert(1)").unwrap();
        assert!(allowed_print_navigation(&web, true));
        assert!(!allowed_print_navigation(&web, false));
        assert!(allowed_print_navigation(&file, false));
        assert!(!allowed_print_navigation(&script, true));
    }
}
