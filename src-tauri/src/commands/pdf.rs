use std::collections::HashSet;

use crate::error::CmdResult;
use crate::pdf::clean_scan::{self, CleanScanOptions, CleanScanPageInput};
use crate::pdf::document::{self, DisplayCopy, PageAdjust, PageSlot, SplitRange};
use crate::pdf::models::Annotation;
use crate::pdf::ocr_layer::OcrPageLayer;
use crate::pdf::page_picture::PagePicture;
use crate::pdf::redact_stream::RedactMark;
use crate::pdf::straighten::StraightenedPage;
use crate::pdf::writer::FormFieldValue;

#[tauri::command(async)]
pub fn get_page_count(file_path: String) -> CmdResult<u32> {
    crate::grants::check(&file_path)?;
    document::page_count(&file_path)
}

#[tauri::command(async)]
pub fn save_annotated_pdf(
    input_path: String,
    output_path: String,
    annotations: Vec<Annotation>,
    form_fields: Vec<FormFieldValue>,
) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::save_annotated(&input_path, &output_path, annotations, form_fields)
}

#[tauri::command(async)]
pub fn strip_annotation_streams(input_path: String, output_path: String) -> CmdResult<bool> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::strip_annotation_streams(&input_path, &output_path)
}

#[tauri::command(async)]
pub fn open_for_display(file_path: String, working_path: String) -> CmdResult<DisplayCopy> {
    crate::grants::check_all([&file_path, &working_path])?;
    document::open_for_display(&file_path, &working_path)
}

#[tauri::command(async)]
pub fn redact_pages(
    input_path: String,
    output_path: String,
    pages: Vec<PagePicture>,
    marks: Option<Vec<RedactMark>>,
    terms: Option<Vec<String>>,
) -> CmdResult<Vec<u32>> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::redact_pages(
        &input_path,
        &output_path,
        &pages,
        marks.as_deref().unwrap_or(&[]),
        terms.as_deref().unwrap_or(&[]),
    )
}

#[tauri::command(async)]
pub fn watermark_pages(input_path: String, output_path: String, pages: Vec<PagePicture>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::watermark_pages(&input_path, &output_path, &pages)
}

#[tauri::command(async)]
pub fn straighten_pages(input_path: String, output_path: String, pages: Vec<StraightenedPage>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::straighten_pages(&input_path, &output_path, &pages)
}

#[tauri::command(async)]
pub fn embed_ocr_text(input_path: String, output_path: String, layers: Vec<OcrPageLayer>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::embed_ocr_text(&input_path, &output_path, &layers)
}

#[tauri::command(async)]
pub fn preview_clean_scan(image_base64: String, options: CleanScanOptions) -> CmdResult<String> {
    clean_scan::preview_clean_scan(&image_base64, &options).map_err(Into::into)
}

#[tauri::command(async)]
pub fn clean_scan_pages(
    input_path: String,
    output_path: String,
    pages: Vec<CleanScanPageInput>,
    options: CleanScanOptions,
) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::clean_scan_pages(&input_path, &output_path, &pages, &options)
}

#[tauri::command(async)]
pub fn read_annotations(file_path: String) -> CmdResult<Vec<Annotation>> {
    crate::grants::check(&file_path)?;
    document::read_annotations(&file_path)
}

#[tauri::command(async)]
pub fn adjust_pages(input_path: String, output_path: String, pages: Vec<PageAdjust>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    document::adjust_pages(&input_path, &output_path, &pages)
}

#[tauri::command(async)]
pub fn rearrange_pages(input_path: String, output_path: String, slots: Vec<PageSlot>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    for slot in &slots {
        if let PageSlot::Imported { path, .. } = slot {
            crate::grants::check(path)?;
        }
    }
    document::rearrange_pages(&input_path, &output_path, &slots)
}

#[tauri::command(async)]
pub fn extract_pdf_pages(input_path: String, output_path: String, pages: Vec<u32>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    let keep: HashSet<u32> = pages.into_iter().collect();
    document::extract_pages(&input_path, &output_path, &keep)
}

#[tauri::command(async)]
pub fn export_flattened_pages(input_path: String, output_path: String, pages: Vec<u32>) -> CmdResult<()> {
    crate::grants::check_all([&input_path, &output_path])?;
    let keep: HashSet<u32> = pages.into_iter().collect();
    document::export_flattened_pages(&input_path, &output_path, &keep)
}

#[tauri::command(async)]
pub fn split_pdf(
    input_path: String,
    output_dir: String,
    base_name: String,
    ranges: Vec<SplitRange>,
) -> CmdResult<Vec<String>> {
    crate::grants::check(&input_path)?;
    crate::grants::check_dir(&output_dir)?;
    document::split_pdf(&input_path, &output_dir, &base_name, &ranges)
}

#[tauri::command(async)]
pub fn list_pdf_fonts(file_path: String, password: Option<String>) -> CmdResult<Vec<String>> {
    crate::grants::check(&file_path)?;
    document::list_fonts(&file_path, password.as_deref())
}

#[tauri::command]
pub async fn list_system_fonts() -> Vec<String> {
    tauri::async_runtime::spawn_blocking(crate::pdf::sysfont::installed).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;

    #[test]
    fn commands_refuse_paths_that_were_not_granted() {
        let dir = std::env::temp_dir().join(format!("ungranted-pdf-{}", std::process::id()));
        let input = dir.join("secret.pdf").to_string_lossy().into_owned();
        let output = dir.join("out.pdf").to_string_lossy().into_owned();
        assert_eq!(get_page_count(input.clone()).unwrap_err().code, ErrorCode::NotAllowed);
        assert_eq!(read_annotations(input.clone()).unwrap_err().code, ErrorCode::NotAllowed);
        assert_eq!(
            split_pdf(
                crate::test_util::tmp("granted-in.pdf"),
                dir.to_string_lossy().into_owned(),
                "doc".into(),
                vec![SplitRange { start: 1, end: 1 }],
            )
            .unwrap_err()
            .code,
            ErrorCode::NotAllowed
        );
        assert_eq!(
            rearrange_pages(
                crate::test_util::tmp("granted-in.pdf"),
                crate::test_util::tmp("granted-out.pdf"),
                vec![PageSlot::Imported { path: input, page: 1, rotation: 0 }],
            )
            .unwrap_err()
            .code,
            ErrorCode::NotAllowed
        );
        assert_eq!(
            extract_pdf_pages(crate::test_util::tmp("granted-in.pdf"), output, vec![1]).unwrap_err().code,
            ErrorCode::NotAllowed
        );
    }
}
