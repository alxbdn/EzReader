use std::path::PathBuf;
use std::time::Duration;

use tauri::ipc::Channel;
use tauri::AppHandle;

use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::pdf::document::{self, BookTocEntry};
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

struct TempBatch(Vec<PathBuf>);

impl TempBatch {
    fn new() -> Self {
        Self(Vec::new())
    }

    fn alloc(&mut self, name: &str) -> PathBuf {
        let path = webview_print::temp_path(name);
        self.0.push(path.clone());
        path
    }
}

impl Drop for TempBatch {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[tauri::command]
pub fn can_print_html_to_pdf() -> bool {
    webview_print::can_print_html_to_pdf()
}

#[allow(clippy::too_many_arguments)]
fn export_book(
    chapters: &[String],
    output: &str,
    spine: &[String],
    toc: &[BookTocEntry],
    title: &str,
    author: &str,
    printer: &mut dyn PagePrinter,
    mut on_printed: impl FnMut(u32),
) -> CmdResult<()> {
    if chapters.is_empty() {
        return Err(PdfError::new(ErrorCode::InvalidPages, "No chapter to print"));
    }
    let mut temps = TempBatch::new();
    let mut html_paths = Vec::with_capacity(chapters.len());
    for (i, html) in chapters.iter().enumerate() {
        let path = temps.alloc(&format!("book-{i}.html"));
        std::fs::write(&path, html).map_err(other)?;
        html_paths.push(path);
    }
    let mut pdf_paths = Vec::with_capacity(chapters.len());
    for (i, html_path) in html_paths.iter().enumerate() {
        let url = webview_print::file_url(html_path).map_err(other)?;
        let pdf = temps.alloc(&format!("book-{i}.pdf"));
        printer.print(&url, &pdf).map_err(other)?;
        on_printed(i as u32 + 1);
        pdf_paths.push(pdf);
    }
    document::assemble_book(&pdf_paths, output, spine, toc, title, author)
}

#[allow(clippy::too_many_arguments)]
fn export_granted_book(
    chapters: &[String],
    output: &str,
    spine: &[String],
    toc: &[BookTocEntry],
    title: &str,
    author: &str,
    printer: &mut dyn PagePrinter,
    on_printed: impl FnMut(u32),
) -> CmdResult<()> {
    crate::grants::check(output)?;
    export_book(chapters, output, spine, toc, title, author, printer, on_printed)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn export_book_pdf(
    app: AppHandle,
    output: String,
    title: String,
    author: String,
    spine: Vec<String>,
    toc: Vec<BookTocEntry>,
    chapters: Vec<String>,
    progress: Channel<u32>,
) -> CmdResult<()> {
    crate::grants::check(&output)?;
    if !can_print_html_to_pdf() {
        return Err(other("printing to PDF is not available on this system"));
    }
    let mut printer = WebviewPrinter::new(app, BOOK_CONFIG);
    export_granted_book(&chapters, &output, &spine, &toc, &title, &author, &mut printer, |done| {
        let _ = progress.send(done);
    })
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use lopdf::{dictionary, Document, Object, Stream};

    use super::*;

    fn write_text_pdf(out: &Path, page_texts: &[&str]) -> Result<(), String> {
        let mut doc = Document::with_version("1.7");
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });
        let resources_id = doc.add_object(dictionary! {
            "Font" => dictionary! { "F1" => font_id },
        });
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for text in page_texts {
            let content = doc
                .add_object(Stream::new(dictionary! {}, format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET").into_bytes()));
            let page_id = doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 420.into(), 595.into()],
                "Resources" => resources_id,
                "Contents" => content,
            });
            kids.push(Object::Reference(page_id));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => kids,
                "Count" => page_texts.len() as i64,
            }),
        );
        let catalog_id = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog_id);
        let mut file = std::fs::File::create(out).map_err(|e| e.to_string())?;
        doc.save_modern(&mut file).map_err(|e| e.to_string())
    }

    struct FakePrinter {
        fail_on: Option<usize>,
        chapter_pages: Vec<Vec<&'static str>>,
        seen_html_paths: Vec<PathBuf>,
        seen_pdf_paths: Vec<PathBuf>,
    }

    impl PagePrinter for FakePrinter {
        fn print(&mut self, page: &url::Url, out: &Path) -> Result<(), String> {
            let html = page.to_file_path().unwrap();
            assert!(html.exists());
            let idx = self.seen_html_paths.len();
            self.seen_html_paths.push(html);
            self.seen_pdf_paths.push(out.to_path_buf());
            if self.fail_on == Some(idx + 1) {
                return Err("printer failed".into());
            }
            let pages = self.chapter_pages.get(idx).map(Vec::as_slice).unwrap_or(&["Chapter"]);
            write_text_pdf(out, pages)
        }
    }

    #[test]
    fn exports_combined_book_with_bookmarks_metadata_and_cleans_all_temps() {
        let mut printer = FakePrinter {
            fail_on: None,
            chapter_pages: vec![vec!["Chapter One", "Filler", "Deep Forest Section"], vec!["Chapter Two"]],
            seen_html_paths: Vec::new(),
            seen_pdf_paths: Vec::new(),
        };
        let mut progress = Vec::new();
        let out = webview_print::temp_path("assembled-book.pdf");
        let chapters = vec!["<h1>One</h1>".into(), "<h1>Two</h1>".into()];
        let spine = vec!["c0.xhtml".into(), "c1.xhtml".into()];
        let toc = vec![
            BookTocEntry { label: "One".into(), path: "c0.xhtml".into(), fragment: String::new(), depth: 0 },
            BookTocEntry { label: "Deep Forest".into(), path: "c0.xhtml".into(), fragment: "forest".into(), depth: 1 },
            BookTocEntry { label: "Two".into(), path: "c1.xhtml".into(), fragment: String::new(), depth: 0 },
        ];
        export_book(&chapters, &out.to_string_lossy(), &spine, &toc, "My Book", "Alice", &mut printer, |done| {
            progress.push(done)
        })
        .unwrap();

        assert_eq!(progress, vec![1, 2]);
        for path in printer.seen_html_paths.iter().chain(printer.seen_pdf_paths.iter()) {
            assert!(!path.exists(), "temp file leaked: {}", path.display());
        }

        let saved = Document::load(&out).unwrap();
        assert_eq!(saved.get_pages().len(), 4);
        assert!(saved.extract_text(&[3]).unwrap().contains("Deep Forest"));
        assert!(saved.extract_text(&[4]).unwrap().contains("Chapter Two"));
        let outlines_id = saved.catalog().unwrap().get(b"Outlines").unwrap().as_reference().unwrap();
        let outlines = saved.get_dictionary(outlines_id).unwrap();
        assert_eq!(outlines.get(b"Count").unwrap().as_i64().unwrap(), 2);
        let info = saved.get_dictionary(saved.trailer.get(b"Info").unwrap().as_reference().unwrap()).unwrap();
        assert_eq!(info.get(b"Title").unwrap().as_str().unwrap(), b"My Book");
        assert_eq!(info.get(b"Author").unwrap().as_str().unwrap(), b"Alice");
        let _ = std::fs::remove_file(out);
    }

    #[test]
    fn cleans_up_temp_html_and_pdf_when_printing_fails_mid_book() {
        let mut printer = FakePrinter {
            fail_on: Some(2),
            chapter_pages: vec![vec!["Page 1"]],
            seen_html_paths: Vec::new(),
            seen_pdf_paths: Vec::new(),
        };
        let out = webview_print::temp_path("failed-book.pdf");
        let chapters = vec!["<p>1</p>".into(), "<p>2</p>".into(), "<p>3</p>".into()];
        let err = export_book(&chapters, &out.to_string_lossy(), &[], &[], "", "", &mut printer, |_| {}).unwrap_err();
        assert_eq!(err.code, ErrorCode::Other);
        assert!(!out.exists());
        for path in printer.seen_html_paths.iter().chain(printer.seen_pdf_paths.iter()) {
            assert!(!path.exists(), "temp file leaked: {}", path.display());
        }
    }

    #[test]
    fn empty_book_returns_invalid_pages() {
        let mut printer = webview_print::NoPrinter;
        let out = webview_print::temp_path("empty-book.pdf");
        let err = export_book(&[], &out.to_string_lossy(), &[], &[], "", "", &mut printer, |_| {}).unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidPages);
    }

    #[test]
    fn refuses_files_it_was_not_given() {
        let mut printer = webview_print::NoPrinter;
        let dir = std::env::temp_dir().join(format!("ungranted-book-{}", std::process::id()));
        let output = dir.join("book-not-granted-out.pdf").to_string_lossy().into_owned();
        let chapters = vec!["<h1>One</h1>".into()];
        let err = export_granted_book(&chapters, &output, &[], &[], "", "", &mut printer, |_| {}).unwrap_err();
        assert_eq!(err.code, ErrorCode::NotAllowed);
    }
}
