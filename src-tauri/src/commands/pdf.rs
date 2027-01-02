use std::collections::HashSet;

use crate::error::CmdResult;
use crate::grants::RequestedPath;
use crate::pdf::document::{self, DisplayCopy, PageAdjust, PageSlot, SplitRange};
use crate::pdf::models::Annotation;
use crate::pdf::ocr_layer::OcrPageLayer;
use crate::pdf::page_picture::PagePicture;
use crate::pdf::redact_stream::RedactMark;
use crate::pdf::straighten::StraightenedPage;
use crate::pdf::writer::FormFieldValue;

#[tauri::command(async)]
pub fn get_page_count(file_path: RequestedPath) -> CmdResult<u32> {
    document::page_count(&file_path.file()?)
}

#[tauri::command(async)]
pub fn save_annotated_pdf(
    input_path: RequestedPath,
    output_path: RequestedPath,
    annotations: Vec<Annotation>,
    form_fields: Vec<FormFieldValue>,
) -> CmdResult<()> {
    document::save_annotated(&input_path.file()?, &output_path.file()?, annotations, form_fields)
}

#[tauri::command(async)]
pub fn strip_annotation_streams(input_path: RequestedPath, output_path: RequestedPath) -> CmdResult<bool> {
    document::strip_annotation_streams(&input_path.file()?, &output_path.file()?)
}

#[tauri::command(async)]
pub fn open_for_display(file_path: RequestedPath, working_path: RequestedPath) -> CmdResult<DisplayCopy> {
    document::open_for_display(&file_path.file()?, &working_path.file()?)
}

#[tauri::command(async)]
pub fn redact_pages(
    input_path: RequestedPath,
    output_path: RequestedPath,
    pages: Vec<PagePicture>,
    marks: Option<Vec<RedactMark>>,
    terms: Option<Vec<String>>,
) -> CmdResult<Vec<u32>> {
    document::redact_pages(
        &input_path.file()?,
        &output_path.file()?,
        &pages,
        marks.as_deref().unwrap_or(&[]),
        terms.as_deref().unwrap_or(&[]),
    )
}

#[tauri::command(async)]
pub fn watermark_pages(
    input_path: RequestedPath,
    output_path: RequestedPath,
    pages: Vec<PagePicture>,
) -> CmdResult<()> {
    document::watermark_pages(&input_path.file()?, &output_path.file()?, &pages)
}

#[tauri::command(async)]
pub fn straighten_pages(
    input_path: RequestedPath,
    output_path: RequestedPath,
    pages: Vec<StraightenedPage>,
) -> CmdResult<()> {
    document::straighten_pages(&input_path.file()?, &output_path.file()?, &pages)
}

#[tauri::command(async)]
pub fn embed_ocr_text(
    input_path: RequestedPath,
    output_path: RequestedPath,
    layers: Vec<OcrPageLayer>,
) -> CmdResult<()> {
    document::embed_ocr_text(&input_path.file()?, &output_path.file()?, &layers)
}

#[tauri::command(async)]
pub fn read_annotations(file_path: RequestedPath) -> CmdResult<Vec<Annotation>> {
    document::read_annotations(&file_path.file()?)
}

#[tauri::command(async)]
pub fn adjust_pages(input_path: RequestedPath, output_path: RequestedPath, pages: Vec<PageAdjust>) -> CmdResult<()> {
    document::adjust_pages(&input_path.file()?, &output_path.file()?, &pages)
}

#[tauri::command(async)]
pub fn rearrange_pages(
    input_path: RequestedPath,
    output_path: RequestedPath,
    slots: Vec<PageSlot<RequestedPath>>,
) -> CmdResult<()> {
    let (input, output) = (input_path.file()?, output_path.file()?);
    let slots = slots.into_iter().map(PageSlot::granted).collect::<CmdResult<Vec<_>>>()?;
    document::rearrange_pages(&input, &output, &slots)
}

#[tauri::command(async)]
pub fn extract_pdf_pages(input_path: RequestedPath, output_path: RequestedPath, pages: Vec<u32>) -> CmdResult<()> {
    let keep: HashSet<u32> = pages.into_iter().collect();
    document::extract_pages(&input_path.file()?, &output_path.file()?, &keep)
}

#[tauri::command(async)]
pub fn export_flattened_pages(input_path: RequestedPath, output_path: RequestedPath, pages: Vec<u32>) -> CmdResult<()> {
    let keep: HashSet<u32> = pages.into_iter().collect();
    document::export_flattened_pages(&input_path.file()?, &output_path.file()?, &keep)
}

#[tauri::command(async)]
pub fn split_pdf(
    input_path: RequestedPath,
    output_dir: RequestedPath,
    base_name: String,
    ranges: Vec<SplitRange>,
) -> CmdResult<Vec<String>> {
    document::split_pdf(&input_path.file()?, &output_dir.folder()?, &base_name, &ranges)
}

#[tauri::command(async)]
pub fn list_pdf_fonts(file_path: RequestedPath, password: Option<String>) -> CmdResult<Vec<String>> {
    document::list_fonts(&file_path.file()?, password.as_deref())
}

#[tauri::command]
pub async fn list_system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(crate::pdf::sysfont::installed).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, not_granted, requested, tmp};

    type ReadsOneFile = fn(RequestedPath) -> CmdResult<()>;
    type WritesACopy = fn(RequestedPath, RequestedPath) -> CmdResult<()>;

    const READS_ONE_FILE: [(&str, ReadsOneFile); 3] = [
        ("get_page_count", |file| get_page_count(file).map(|_| ())),
        ("read_annotations", |file| read_annotations(file).map(|_| ())),
        ("list_pdf_fonts", |file| list_pdf_fonts(file, None).map(|_| ())),
    ];

    const WRITES_A_COPY: [(&str, WritesACopy); 11] = [
        ("save_annotated_pdf", |input, output| save_annotated_pdf(input, output, vec![], vec![])),
        ("strip_annotation_streams", |input, output| strip_annotation_streams(input, output).map(|_| ())),
        ("open_for_display", |input, output| open_for_display(input, output).map(|_| ())),
        ("redact_pages", |input, output| redact_pages(input, output, vec![], None, None).map(|_| ())),
        ("watermark_pages", |input, output| watermark_pages(input, output, vec![])),
        ("straighten_pages", |input, output| straighten_pages(input, output, vec![])),
        ("embed_ocr_text", |input, output| embed_ocr_text(input, output, vec![])),
        ("adjust_pages", |input, output| adjust_pages(input, output, vec![])),
        ("rearrange_pages", |input, output| rearrange_pages(input, output, vec![])),
        ("extract_pdf_pages", |input, output| extract_pdf_pages(input, output, vec![1])),
        ("export_flattened_pages", |input, output| export_flattened_pages(input, output, vec![1])),
    ];

    fn granted(name: &str) -> RequestedPath {
        requested(tmp(name))
    }

    #[test]
    fn commands_that_read_refuse_a_path_that_was_not_granted() {
        for (name, command) in READS_ONE_FILE {
            assert_refused(name, command(requested(not_granted("secret.pdf"))));
        }
    }

    #[test]
    fn commands_that_write_refuse_each_path_that_was_not_granted() {
        for (name, command) in WRITES_A_COPY {
            let output = not_granted("out.pdf");
            assert_refused(name, command(requested(not_granted("secret.pdf")), granted("refusal-out.pdf")));
            assert_refused(name, command(granted("refusal-in.pdf"), requested(&output)));
            assert!(!output.exists(), "{name}");
        }
    }

    #[test]
    fn splitting_refuses_a_file_or_a_folder_that_was_not_granted() {
        let folder = std::env::temp_dir().join(format!("ezreader-split-refusal-{}", std::process::id()));
        crate::grants::allow_dir(&folder.to_string_lossy());
        let range = || vec![SplitRange { start: 1, end: 1 }];
        let secret = requested(not_granted("secret.pdf"));
        assert_refused("the file", split_pdf(secret, requested(&folder), "doc".into(), range()));
        let elsewhere = requested(not_granted("folder"));
        assert_refused("the folder", split_pdf(granted("refusal-in.pdf"), elsewhere, "doc".into(), range()));
    }

    #[test]
    fn an_imported_page_needs_a_granted_file() {
        let slots = |path: std::path::PathBuf| -> Vec<PageSlot<RequestedPath>> {
            let imported = serde_json::json!({ "kind": "imported", "path": path, "page": 1, "rotation": 0 });
            vec![serde_json::from_value(imported).unwrap()]
        };
        let rearrange = |path| rearrange_pages(granted("refusal-in.pdf"), granted("refusal-out.pdf"), slots(path));
        assert_refused("an imported file", rearrange(not_granted("secret.pdf")));
        assert_ne!(rearrange(tmp("refusal-import.pdf").into()).unwrap_err().code, crate::error::ErrorCode::NotAllowed);
    }
}
