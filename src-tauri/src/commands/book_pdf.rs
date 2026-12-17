use std::path::PathBuf;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::AppHandle;

use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::pdf::document::{self, Bookmark};
use crate::webview_print::{self, PagePrinter, PrintLayout, WebviewPrintConfig, WebviewPrinter};

const BOOK_CONFIG: WebviewPrintConfig = WebviewPrintConfig {
    label: "book-print",
    layout: PrintLayout { width_in: 5.83, height_in: 8.27, margin_in: 0.59, backgrounds: false },
    settle: Duration::from_millis(150),
    allow_web: false,
    reuse_window: true,
};

fn other(e: impl ToString) -> PdfError {
    PdfError::new(ErrorCode::Other, e.to_string())
}

#[tauri::command]
pub fn can_print_html_to_pdf() -> bool {
    webview_print::can_print_html_to_pdf()
}

fn print_book_pages(
    pages: &[String],
    printer: &mut dyn PagePrinter,
    mut on_printed: impl FnMut(&str, u32),
) -> CmdResult<Vec<String>> {
    if pages.is_empty() {
        return Ok(Vec::new());
    }
    let html_paths: Vec<PathBuf> =
        (0..pages.len()).map(|i| webview_print::temp_path(&format!("book-{i}.html"))).collect();
    for (path, html) in html_paths.iter().zip(pages) {
        std::fs::write(path, html).map_err(other)?;
    }
    let result = (|| {
        let mut out = Vec::with_capacity(pages.len());
        for (i, html_path) in html_paths.iter().enumerate() {
            let url = webview_print::file_url(html_path).map_err(other)?;
            let pdf = webview_print::temp_path(&format!("book-{i}.pdf"));
            printer.print(&url, &pdf).map_err(other)?;
            let pdf = pdf.to_string_lossy().into_owned();
            on_printed(&pdf, i as u32 + 1);
            out.push(pdf);
        }
        Ok(out)
    })();
    for path in &html_paths {
        let _ = std::fs::remove_file(path);
    }
    result
}

#[tauri::command(async)]
pub fn print_html_pages(app: AppHandle, pages: Vec<String>, progress: Channel<u32>) -> CmdResult<Vec<String>> {
    if !can_print_html_to_pdf() {
        return Err(other("printing to PDF is not available on this system"));
    }
    let mut printer = WebviewPrinter::new(app.clone(), BOOK_CONFIG);
    print_book_pages(&pages, &mut printer, |pdf, done| {
        crate::allow_viewing(&app, pdf);
        let _ = progress.send(done);
    })
}

#[tauri::command(async)]
pub fn finish_book_pdf(
    input: String,
    output: String,
    bookmarks: Vec<Bookmark>,
    title: String,
    author: String,
) -> CmdResult<()> {
    crate::grants::check_all([&input, &output])?;
    document::finish_book(&input, &output, &bookmarks, &title, &author)
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    struct FakePrinter {
        fail_on: Option<usize>,
        seen_html_paths: Vec<PathBuf>,
    }

    impl PagePrinter for FakePrinter {
        fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String> {
            let html = page.to_file_path().unwrap();
            assert!(html.exists());
            self.seen_html_paths.push(html);
            if self.fail_on == Some(self.seen_html_paths.len()) {
                return Err("printer failed".into());
            }
            std::fs::write(out, b"%PDF-1.7").map_err(|e| e.to_string())
        }
    }

    #[test]
    fn prints_chapters_in_order_reports_progress_and_cleans_temp_html() {
        let mut printer = FakePrinter { fail_on: None, seen_html_paths: Vec::new() };
        let mut progress = Vec::new();
        let pages = vec!["<h1>One</h1>".into(), "<h1>Two</h1>".into()];
        let out = print_book_pages(&pages, &mut printer, |_, done| progress.push(done)).unwrap();
        assert_eq!(out.len(), 2);
        assert_eq!(progress, vec![1, 2]);
        assert_eq!(printer.seen_html_paths.len(), 2);
        for html in &printer.seen_html_paths {
            assert!(!html.exists());
        }
        for pdf in &out {
            assert!(Path::new(pdf).exists());
            let _ = std::fs::remove_file(pdf);
        }
    }

    #[test]
    fn cleans_up_temp_html_when_printing_fails_mid_book() {
        let mut printer = FakePrinter { fail_on: Some(2), seen_html_paths: Vec::new() };
        let pages = vec!["<p>1</p>".into(), "<p>2</p>".into(), "<p>3</p>".into()];
        let err = print_book_pages(&pages, &mut printer, |_, _| {}).unwrap_err();
        assert_eq!(err.code, ErrorCode::Other);
        for html in &printer.seen_html_paths {
            assert!(!html.exists());
        }
    }

    #[test]
    fn empty_book_returns_immediately() {
        let mut printer = webview_print::NoPrinter;
        assert!(print_book_pages(&[], &mut printer, |_, _| {}).unwrap().is_empty());
    }

    #[test]
    fn refuses_files_it_was_not_given() {
        let dir = std::env::temp_dir().join(format!("ungranted-book-{}", std::process::id()));
        let input = dir.join("book-not-granted.pdf").to_string_lossy().into_owned();
        let output = dir.join("book-not-granted-out.pdf").to_string_lossy().into_owned();
        assert_eq!(
            finish_book_pdf(input, output, vec![], String::new(), String::new()).unwrap_err().code,
            ErrorCode::NotAllowed
        );
    }
}
