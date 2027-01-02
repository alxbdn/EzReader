use std::collections::{HashMap, HashSet};

use lopdf::{Dictionary, Document, IncrementalDocument, Object, ObjectId, StringFormat};
use serde::{Deserialize, Serialize};

use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::fsutil;
use crate::grants::{GrantedFile, GrantedFolder, RequestedPath};
use crate::pdf::writer::FormFieldValue;
use crate::pdf::{
    annotation_layer, erase_text, flatten, fonts, hidden_copies, iso_annots, models::Annotation, ocr_layer, page,
    page_picture, redact, redact_stream, straighten, writer,
};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayCopy {
    pub annotations: Vec<Annotation>,
    pub working_copy: bool,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PageAdjust {
    pub page: u32,
    #[serde(default)]
    pub crop: Option<[f64; 4]>,
    #[serde(default)]
    pub flip_h: bool,
    #[serde(default)]
    pub flip_v: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PageSlot<File = GrantedFile> {
    Original { page: u32, rotation: i64 },
    Blank { width: f64, height: f64, rotation: i64 },
    Imported { path: File, page: u32, rotation: i64 },
    Image { data: String, rotation: i64 },
}

impl PageSlot<RequestedPath> {
    pub fn granted(self) -> CmdResult<PageSlot> {
        Ok(match self {
            Self::Original { page, rotation } => PageSlot::Original { page, rotation },
            Self::Blank { width, height, rotation } => PageSlot::Blank { width, height, rotation },
            Self::Imported { path, page, rotation } => PageSlot::Imported { path: path.file()?, page, rotation },
            Self::Image { data, rotation } => PageSlot::Image { data, rotation },
        })
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct SplitRange {
    pub start: u32,
    pub end: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Bookmark {
    pub title: String,
    pub page: u32,
    pub depth: u32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookTocEntry {
    pub label: String,
    pub path: String,
    #[serde(default)]
    pub fragment: String,
    pub depth: u32,
}

pub fn page_count(file_path: &GrantedFile) -> CmdResult<u32> {
    let doc = Document::load(file_path).map_err(|e| e.to_string())?;
    Ok(doc.get_pages().len() as u32)
}

pub fn save_annotated(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    annotations: Vec<Annotation>,
    form_fields: Vec<FormFieldValue>,
) -> CmdResult<()> {
    if annotations.is_empty() && form_fields.is_empty() {
        let prev_empty = load_stored(input_path)
            .map(|stored| stored.is_none_or(|s| s.meta.is_empty() && !s.has_editable_iso))
            .unwrap_or(true);
        if prev_empty {
            fsutil::copy_atomic(input_path, output_path)?;
            return Ok(());
        }
    }

    let mut inc = fsutil::load_incremental(input_path)?;

    let mut meta = writer::load_meta(inc.get_prev_documents());

    let mut by_page: HashMap<u32, Vec<Annotation>> = HashMap::new();
    for ann in &annotations {
        by_page.entry(ann.page()).or_default().push(ann.clone());
    }

    let pages = inc.get_prev_documents().get_pages();
    let prev_iso_pages = iso_annots::pages_with_editable_iso_annots(inc.get_prev_documents());
    let mut touched_pages: HashSet<u32> = by_page.keys().copied().collect();
    touched_pages.extend(prev_iso_pages);
    touched_pages.extend(form_fields.iter().filter_map(|f| f.place.as_ref()).map(|place| place.page));

    let mut layers: HashMap<u32, ObjectId> = HashMap::new();

    for page_num in touched_pages {
        let page_id = pages.get(&page_num).copied().ok_or_else(|| format!("page {page_num} not found in document"))?;
        let anns = by_page.get(&page_num).map(Vec::as_slice).unwrap_or(&[]);
        let (iso, layer_anns): (Vec<Annotation>, Vec<Annotation>) =
            anns.iter().cloned().partition(iso_annots::is_iso_annotation);

        let existing = meta.layer(page_num);

        let kept = iso_annots::preserved_annots_for_page(inc.get_prev_documents(), page_id);
        inc.opt_clone_object_to_new_document(page_id).map_err(|e| e.to_string())?;
        iso_annots::write_iso_annotations_for_page(&mut inc.new_document, page_id, page_num, kept, &iso)?;

        if !layer_anns.is_empty() {
            bring_shared_page_parts(&mut inc, page_id)?;
            if let Some(sid) = existing {
                inc.opt_clone_object_to_new_document(sid).map_err(|e| e.to_string())?;
            }
            let contents = inc.new_document.get_page_contents(page_id);
            let isolation = writer::content_isolation(inc.get_prev_documents(), &contents, existing);
            if let Some(sid) =
                writer::write_annotations_for_page(&mut inc.new_document, page_id, &layer_anns, existing, isolation)?
            {
                layers.insert(page_num, sid);
            }
        }
    }

    let unused: Vec<ObjectId> =
        meta.layers().filter(|(page, _)| !layers.contains_key(page)).map(|(_, sid)| sid).collect();
    annotation_layer::blank_layers(&mut inc, unused)?;

    let covers = replaced_text_areas(&annotations);
    meta.annotations = annotations;
    meta.set_layers(layers);

    let cat_id = inc
        .get_prev_documents()
        .trailer
        .get(b"Root")
        .and_then(Object::as_reference)
        .map_err(|e| format!("No catalog: {e}"))?;
    inc.opt_clone_object_to_new_document(cat_id).map_err(|e| e.to_string())?;
    writer::save_meta(&mut inc.new_document, &meta)?;

    if !form_fields.is_empty() {
        clone_acroform_tree(&mut inc, cat_id).map_err(|e| e.to_string())?;
        let form_fields = writer::create_fields(&mut inc, form_fields)?;
        writer::write_form_fields(&mut inc.new_document, &form_fields)?;
    }

    if covers.is_empty() {
        fsutil::save_incremental(&mut inc, output_path)?;
        return Ok(());
    }
    let mut doc = fsutil::compacted(&mut inc)?;
    let keep: HashSet<ObjectId> = writer::load_meta(&doc).layers().map(|(_, sid)| sid).collect();
    let pages = doc.get_pages();
    for (page_num, areas) in &covers {
        if let Some(&page_id) = pages.get(page_num) {
            erase_text::erase_text(&mut doc, page_id, areas, &keep)?;
        }
    }
    doc.prune_objects();
    fsutil::save_document(&mut doc, output_path)?;
    Ok(())
}

pub fn strip_annotation_streams(input_path: &GrantedFile, output_path: &GrantedFile) -> CmdResult<bool> {
    let stripped = match load_stored(input_path) {
        Ok(Some(stored)) => write_without_layer(stored, output_path)?,
        _ => false,
    };
    if !stripped {
        fsutil::copy_atomic(input_path, output_path)?;
    }
    Ok(stripped)
}

pub fn open_for_display(file_path: &GrantedFile, working_path: &GrantedFile) -> CmdResult<DisplayCopy> {
    let Some(mut stored) = load_stored(file_path)? else {
        return Ok(DisplayCopy { annotations: Vec::new(), working_copy: false });
    };
    let mut annotations = std::mem::take(&mut stored.meta.annotations);
    annotations.extend(std::mem::take(&mut stored.foreign_iso));
    let working_copy = write_without_layer(stored, working_path)?;
    Ok(DisplayCopy { annotations, working_copy })
}

pub fn read_annotations(file_path: &GrantedFile) -> CmdResult<Vec<Annotation>> {
    let Some(mut stored) = load_stored(file_path)? else {
        return Ok(Vec::new());
    };
    let mut annotations = std::mem::take(&mut stored.meta.annotations);
    annotations.extend(stored.foreign_iso);
    Ok(annotations)
}

fn transform_preserving_page_count(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    action: &str,
    transform: impl FnOnce(&mut Document) -> Result<(), String>,
) -> CmdResult<()> {
    let mut doc = Document::load(input_path).map_err(|e| e.to_string())?;
    let count = doc.get_pages().len();
    transform(&mut doc)?;
    if doc.get_pages().len() != count {
        return Err(PdfError::new(ErrorCode::PageCountChanged, format!("{action} aborted: page count changed")));
    }
    fsutil::save_document(&mut doc, output_path).map_err(PdfError::from)
}

pub fn redact_pages(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    pages: &[page_picture::PagePicture],
    marks: &[redact_stream::RedactMark],
    terms: &[String],
) -> CmdResult<Vec<u32>> {
    let mut doc = Document::load(input_path).map_err(|e| e.to_string())?;
    let count = doc.get_pages().len();

    let raster_pages: HashSet<u32> = pages.iter().map(|p| p.page).collect();
    let vector_marks: Vec<redact_stream::RedactMark> =
        marks.iter().filter(|m| !raster_pages.contains(&m.page)).cloned().collect();

    if !vector_marks.is_empty() {
        let fallback = redact_stream::redact_vector(&mut doc, &vector_marks, terms)?;
        if !fallback.is_empty() {
            return Ok(fallback);
        }
    }

    let mut all_terms: Vec<String> = terms.to_vec();
    for m in marks {
        if let Some(t) = &m.text {
            if !t.trim().is_empty() {
                all_terms.push(t.clone());
            }
        }
    }

    if !pages.is_empty() {
        redact::redact_pages(&mut doc, pages)?;
        if !marks.is_empty() || !all_terms.is_empty() {
            redact_stream::scrub_container_metadata(&mut doc, &all_terms);
            doc.prune_objects();
        }
    }

    if doc.get_pages().len() != count {
        return Err(PdfError::new(ErrorCode::PageCountChanged, "Redaction aborted: page count changed"));
    }

    hidden_copies::remove(&mut doc);

    fsutil::save_document(&mut doc, output_path).map_err(PdfError::from)?;

    if !all_terms.is_empty() {
        let reloaded = Document::load(output_path).map_err(|e| e.to_string())?;
        redact_stream::verify_scrubbed_metadata(&reloaded, &all_terms)?;
    }

    Ok(Vec::new())
}

pub fn watermark_pages(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    pages: &[page_picture::PagePicture],
) -> CmdResult<()> {
    transform_preserving_page_count(input_path, output_path, "Watermark", |doc| redact::watermark_pages(doc, pages))
}

pub fn straighten_pages(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    pages: &[straighten::StraightenedPage],
) -> CmdResult<()> {
    transform_preserving_page_count(input_path, output_path, "Straighten", |doc| {
        straighten::straighten_pages(doc, pages)
    })
}

pub fn embed_ocr_text(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    layers: &[ocr_layer::OcrPageLayer],
) -> CmdResult<()> {
    transform_preserving_page_count(input_path, output_path, "OCR", |doc| ocr_layer::add_ocr_text_layers(doc, layers))
}

pub fn adjust_pages(input_path: &GrantedFile, output_path: &GrantedFile, pages: &[PageAdjust]) -> CmdResult<()> {
    let mut inc = fsutil::load_incremental(input_path)?;
    let prev_pages = inc.get_prev_documents().get_pages();
    let meta = writer::load_meta(inc.get_prev_documents());

    for adj in pages {
        let &page_id = prev_pages.get(&adj.page).ok_or_else(|| format!("Page {} does not exist", adj.page))?;
        let inherited = inherited_attributes(inc.get_prev_documents(), page_id);
        let prev = inc.get_prev_documents();
        let shown = page::shown_box(prev, page_id);
        let media = page::media_box(prev, page_id).unwrap_or(shown);
        let contents = page::contents(prev, page_id);
        let ann_stream = meta.layer(adj.page);

        inc.opt_clone_object_to_new_document(page_id).map_err(|e| e.to_string())?;
        let mut new_contents = contents.clone();
        if adj.flip_h || adj.flip_v {
            let [x0, y0, x1, y1] = shown;
            let (a, e) = if adj.flip_h { (-1.0, x0 + x1) } else { (1.0, 0.0) };
            let (d, f) = if adj.flip_v { (-1.0, y0 + y1) } else { (1.0, 0.0) };
            let pre = inc.new_document.add_object(lopdf::Stream::new(
                Dictionary::new(),
                format!("q {a} 0 0 {d} {e:.4} {f:.4} cm\n").into_bytes(),
            ));
            let post = inc.new_document.add_object(lopdf::Stream::new(Dictionary::new(), b"\nQ\n".to_vec()));
            let (layer, page_content): (Vec<Object>, Vec<Object>) = contents
                .into_iter()
                .partition(|o| matches!((o.as_reference().ok(), ann_stream), (Some(id), Some(a)) if id == a));
            new_contents = vec![Object::Reference(pre)];
            new_contents.extend(page_content);
            new_contents.push(Object::Reference(post));
            new_contents.extend(layer);
        }
        let dict = inc
            .new_document
            .get_object_mut(page_id)
            .and_then(Object::as_dict_mut)
            .map_err(|e| format!("page {}: {e}", adj.page))?;
        for (key, value) in inherited {
            if key != b"Parent" && !dict.has(key) {
                dict.set(key, value);
            }
        }
        dict.set("Contents", Object::Array(new_contents));
        if let Some(c) = adj.crop {
            let [mx0, my0, mx1, my1] = media;
            let x0 = c[0].min(c[2]).max(mx0);
            let y0 = c[1].min(c[3]).max(my0);
            let x1 = c[0].max(c[2]).min(mx1);
            let y1 = c[1].max(c[3]).min(my1);
            if x1 - x0 < 1.0 || y1 - y0 < 1.0 {
                return Err(PdfError::from(format!("page {}: crop area is empty", adj.page)));
            }
            let real = |v: f64| Object::Real(v);
            dict.set("CropBox", Object::Array(vec![real(x0), real(y0), real(x1), real(y1)]));
            for key in [b"TrimBox".as_slice(), b"BleedBox", b"ArtBox"] {
                dict.remove(key);
            }
        }
    }
    fsutil::save_incremental(&mut inc, output_path).map_err(PdfError::from)
}

pub fn image_bytes_to_pdf(images: &[(String, Vec<u8>)], output_path: &GrantedFile) -> Result<(), String> {
    if images.is_empty() {
        return Err("No pictures given".into());
    }
    pages_to_pdf(images, output_path, |doc, (name, bytes)| {
        image_page_from_bytes(doc, bytes).map_err(|e| format!("{name}: {e}"))
    })
}

#[cfg(any(not(target_os = "windows"), test))]
pub struct PlacedImage {
    pub bytes: Vec<u8>,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[cfg(any(not(target_os = "windows"), test))]
pub fn placed_images_to_pdf(
    images: &[PlacedImage],
    sheet: (f64, f64),
    output_path: &GrantedFile,
) -> Result<(), String> {
    pages_to_pdf(images, output_path, |doc, image| {
        let from_bottom = sheet.1 - image.y - image.height;
        image_page_on_sheet(doc, &image.bytes, sheet, [image.x, from_bottom, image.width, image.height])
    })
}

fn pages_to_pdf<T>(
    images: &[T],
    output_path: &GrantedFile,
    add_page: impl Fn(&mut Document, &T) -> Result<ObjectId, String>,
) -> Result<(), String> {
    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let mut kids = Vec::with_capacity(images.len());
    for image in images {
        let page = add_page(&mut doc, image)?;
        if let Ok(Object::Dictionary(d)) = doc.get_object_mut(page) {
            d.set("Parent", Object::Reference(pages_id));
        }
        kids.push(Object::Reference(page));
    }
    let mut pages = Dictionary::new();
    pages.set("Type", Object::Name(b"Pages".to_vec()));
    pages.set("Count", kids.len() as i64);
    pages.set("Kids", Object::Array(kids));
    doc.objects.insert(pages_id, Object::Dictionary(pages));
    let mut catalog = Dictionary::new();
    catalog.set("Type", Object::Name(b"Catalog".to_vec()));
    catalog.set("Pages", Object::Reference(pages_id));
    let catalog_id = doc.add_object(catalog);
    doc.trailer.set("Root", Object::Reference(catalog_id));
    doc.compress();
    fsutil::save_document(&mut doc, output_path)
}

pub fn images_to_pdf(image_paths: &[GrantedFile], output_path: &GrantedFile) -> CmdResult<()> {
    if image_paths.is_empty() {
        return Err("No pictures given".into());
    }
    let mut images = Vec::with_capacity(image_paths.len());
    for path in image_paths {
        images.push((path.display().to_string(), crate::commands::files::read_image_bytes(path)?));
    }
    image_bytes_to_pdf(&images, output_path).map_err(PdfError::from)
}

pub fn rearrange_pages(input_path: &GrantedFile, output_path: &GrantedFile, slots: &[PageSlot]) -> CmdResult<()> {
    let mut inc = fsutil::load_incremental(input_path)?;
    rewrite_pages(&mut inc, slots)?;
    fsutil::save_compacted(&mut inc, output_path)?;
    Ok(())
}

pub fn extract_pages(input_path: &GrantedFile, output_path: &GrantedFile, keep: &HashSet<u32>) -> CmdResult<()> {
    let mut inc = fsutil::load_incremental(input_path)?;
    extract_from_incremental(&mut inc, input_path, output_path, keep)
}

pub fn export_flattened_pages(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    keep: &HashSet<u32>,
) -> CmdResult<()> {
    let mut inc = fsutil::load_incremental(input_path)?;
    let total = inc.get_prev_documents().get_pages().len() as u32;
    let slots = kept_slots(keep, total);
    if slots.is_empty() {
        return Err(PdfError::new(ErrorCode::InvalidPages, "No page to export"));
    }
    rewrite_pages(&mut inc, &slots)?;
    let mut doc = fsutil::compacted(&mut inc)?;
    flatten::flatten(&mut doc)?;
    fsutil::save_document(&mut doc, output_path).map_err(PdfError::from)
}

pub fn split_pdf(
    input_path: &GrantedFile,
    output_dir: &GrantedFolder,
    base_name: &str,
    ranges: &[SplitRange],
) -> CmdResult<Vec<String>> {
    if ranges.is_empty() {
        return Err(PdfError::new(ErrorCode::InvalidPages, "No ranges to split"));
    }
    let bytes = std::fs::read(input_path).map_err(|e| e.to_string())?;
    let doc = Document::load_mem(&bytes).map_err(|e| e.to_string())?;
    let total = doc.get_pages().len() as u32;

    if !output_dir.is_dir() {
        return Err(PdfError::from(format!("Output directory not found: {}", output_dir.display())));
    }

    let safe_base = sanitize_filename(base_name);
    let mut created: Vec<String> = Vec::with_capacity(ranges.len());

    for range in ranges {
        if range.start == 0 || range.end < range.start || range.end > total {
            return Err(PdfError::new(
                ErrorCode::InvalidPages,
                format!(
                    "Invalid range {}-{} (document has {total} page{})",
                    range.start,
                    range.end,
                    if total == 1 { "" } else { "s" },
                ),
            ));
        }

        let stem = if range.start == range.end {
            format!("{safe_base}-page-{}", range.start)
        } else {
            format!("{safe_base}-pages-{}-{}", range.start, range.end)
        };
        let target = unique_file(output_dir, &stem, "pdf")?;
        let keep: HashSet<u32> = (range.start..=range.end).collect();
        let mut inc = fsutil::incremental_from(bytes.clone(), doc.clone())?;
        extract_from_incremental(&mut inc, input_path, &target, &keep)?;
        created.push(target.to_string_lossy().into_owned());
    }

    Ok(created)
}

pub fn list_fonts(file_path: &GrantedFile, password: Option<&str>) -> CmdResult<Vec<String>> {
    let doc = match password.filter(|p| !p.is_empty()) {
        Some(p) => {
            let mut doc = Document::load_with_password(file_path, p).map_err(|e| e.to_string())?;
            if doc.is_encrypted() {
                doc.decrypt(p).map_err(|e| e.to_string())?;
            }
            doc
        }
        None => Document::load(file_path).map_err(|e| e.to_string())?,
    };
    Ok(fonts::font_names(&doc))
}

pub fn join_pdfs(files: &[GrantedFile], output: &GrantedFile) -> Result<(), String> {
    match files {
        [] => Err("nothing to print".into()),
        [only] => {
            Document::load(only).map_err(|e| format!("{}: {e}", only.display()))?;
            fsutil::copy_atomic(only, output)
        }
        [first, ..] => {
            let mut counted = Vec::with_capacity(files.len());
            for file in files {
                let doc = Document::load(file).map_err(|e| format!("{}: {e}", file.display()))?;
                counted.push((file.clone(), doc.get_pages().len() as u32));
            }
            rearrange_pages(first, output, &join_slots(&counted)).map_err(|e| e.to_string())
        }
    }
}

fn join_slots(parts: &[(GrantedFile, u32)]) -> Vec<PageSlot> {
    let mut slots = Vec::new();
    for (i, (file, count)) in parts.iter().enumerate() {
        slots.extend((1..=*count).map(|page| {
            if i == 0 {
                PageSlot::Original { page, rotation: 0 }
            } else {
                PageSlot::Imported { path: file.clone(), page, rotation: 0 }
            }
        }));
    }
    slots
}

pub fn assemble_book(
    chapter_pdfs: &[GrantedFile],
    output: &GrantedFile,
    spine: &[String],
    toc: &[BookTocEntry],
    title: &str,
    author: &str,
) -> CmdResult<()> {
    if chapter_pdfs.is_empty() {
        return Err(PdfError::new(ErrorCode::InvalidPages, "No chapter to print"));
    }
    let text_needed = chapters_needing_text(spine, toc);
    let mut counted = Vec::with_capacity(chapter_pdfs.len());
    let mut starts = Vec::with_capacity(chapter_pdfs.len());
    let mut texts: HashMap<usize, Vec<String>> = HashMap::new();
    let mut first_doc = None;
    let mut next_page = 1u32;

    for (i, path) in chapter_pdfs.iter().enumerate() {
        let doc = Document::load(path).map_err(|e| PdfError::new(ErrorCode::Other, e.to_string()))?;
        let count = doc.get_pages().len() as u32;
        starts.push(next_page);
        next_page += count;
        if text_needed.contains(&i) {
            let pages = (1..=count).map(|p| doc.extract_text(&[p]).unwrap_or_default()).collect();
            texts.insert(i, pages);
        }
        if chapter_pdfs.len() == 1 {
            first_doc = Some(doc);
        }
        counted.push((path.clone(), count));
    }

    let bookmarks = plan_bookmarks(spine, toc, &starts, |ch| texts.get(&ch).map(Vec::as_slice).unwrap_or(&[]));
    let mut doc = match first_doc {
        Some(doc) => doc,
        None => {
            let mut inc = fsutil::load_incremental(&counted[0].0)?;
            rewrite_pages(&mut inc, &join_slots(&counted))?;
            fsutil::compacted(&mut inc)?
        }
    };
    add_outline(&mut doc, &bookmarks)?;
    set_info(&mut doc, title, author);
    fsutil::save_document(&mut doc, output).map_err(|e| PdfError::new(ErrorCode::Other, e))
}

fn chapters_needing_text(spine: &[String], toc: &[BookTocEntry]) -> HashSet<usize> {
    let mut seen = HashSet::new();
    let mut needed = HashSet::new();
    for entry in toc {
        let Some(ch) = spine.iter().position(|p| p == &entry.path) else { continue };
        if !entry.fragment.is_empty() && seen.contains(&ch) {
            needed.insert(ch);
        }
        seen.insert(ch);
    }
    needed
}

fn squash_heading(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        if ('\u{0300}'..='\u{036f}').contains(&c) {
            continue;
        }
        for lc in c.to_lowercase() {
            match lc {
                'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => out.push('a'),
                'æ' => out.push_str("ae"),
                'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => out.push('c'),
                'ď' | 'đ' => out.push('d'),
                'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => out.push('e'),
                'ĝ' | 'ğ' | 'ġ' | 'ģ' => out.push('g'),
                'ĥ' | 'ħ' => out.push('h'),
                'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' | 'ı' => out.push('i'),
                'ĵ' => out.push('j'),
                'ķ' => out.push('k'),
                'ĺ' | 'ļ' | 'ľ' | 'ŀ' | 'ł' => out.push('l'),
                'ñ' | 'ń' | 'ņ' | 'ň' => out.push('n'),
                'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' => out.push('o'),
                'œ' => out.push_str("oe"),
                'ŕ' | 'ŗ' | 'ř' => out.push('r'),
                'ś' | 'ŝ' | 'ş' | 'š' | 'ș' => out.push('s'),
                'ß' => out.push_str("ss"),
                'ţ' | 'ť' | 'ŧ' | 'ț' => out.push('t'),
                'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => out.push('u'),
                'ŵ' => out.push('w'),
                'ý' | 'ÿ' | 'ŷ' => out.push('y'),
                'ź' | 'ż' | 'ž' => out.push('z'),
                _ if lc.is_alphanumeric() => out.push(lc),
                _ => {}
            }
        }
    }
    out
}

fn find_heading_page(texts: &[String], label: &str, from: usize) -> Option<usize> {
    let needle = squash_heading(label);
    if needle.chars().count() < 3 {
        return None;
    }
    texts.iter().enumerate().skip(from).find_map(|(i, text)| squash_heading(text).contains(&needle).then_some(i))
}

fn plan_bookmarks<'a>(
    spine: &[String],
    toc: &[BookTocEntry],
    starts: &[u32],
    mut page_texts: impl FnMut(usize) -> &'a [String],
) -> Vec<Bookmark> {
    let mut out = Vec::new();
    let mut reached: HashMap<usize, usize> = HashMap::new();
    let mut seen: HashSet<usize> = HashSet::new();
    for entry in toc {
        let Some(ch) = spine.iter().position(|p| p == &entry.path) else { continue };
        let Some(&start) = starts.get(ch) else { continue };
        let mut offset = 0usize;
        if !entry.fragment.is_empty() && seen.contains(&ch) {
            let prev = reached.get(&ch).copied().unwrap_or(0);
            offset = find_heading_page(page_texts(ch), &entry.label, prev).unwrap_or(prev);
        }
        seen.insert(ch);
        reached.insert(ch, offset);
        out.push(Bookmark { title: entry.label.clone(), page: start + offset as u32, depth: entry.depth });
    }
    out
}

fn extract_from_incremental(
    inc: &mut IncrementalDocument,
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    keep: &HashSet<u32>,
) -> CmdResult<()> {
    let total = inc.get_prev_documents().get_pages().len() as u32;
    let keeping_all = total > 0 && keep.len() as u32 >= total && (1..=total).all(|p| keep.contains(&p));
    if keeping_all {
        fsutil::copy_atomic(input_path, output_path)?;
        return Ok(());
    }
    rewrite_pages(inc, &kept_slots(keep, total))?;
    fsutil::save_compacted(inc, output_path)?;
    Ok(())
}

fn text_string(s: &str) -> Object {
    if s.is_ascii() {
        return Object::String(s.as_bytes().to_vec(), StringFormat::Literal);
    }
    let mut bytes = vec![0xfe, 0xff];
    for unit in s.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn set_info(doc: &mut Document, title: &str, author: &str) {
    let mut info = Dictionary::new();
    if !title.is_empty() {
        info.set("Title", text_string(title));
    }
    if !author.is_empty() {
        info.set("Author", text_string(author));
    }
    info.set("Creator", Object::string_literal("EzReader"));
    let id = doc.add_object(info);
    doc.trailer.set("Info", Object::Reference(id));
}

fn add_outline(doc: &mut Document, bookmarks: &[Bookmark]) -> CmdResult<()> {
    let pages = doc.get_pages();
    let marks: Vec<(&Bookmark, ObjectId)> =
        bookmarks.iter().filter_map(|b| pages.get(&b.page).map(|&id| (b, id))).collect();
    if marks.is_empty() {
        return Ok(());
    }
    let root = doc.add_object(Dictionary::new());
    let ids: Vec<ObjectId> = marks.iter().map(|_| doc.add_object(Dictionary::new())).collect();

    let mut parent: Vec<ObjectId> = Vec::with_capacity(marks.len());
    let mut children: HashMap<ObjectId, Vec<usize>> = HashMap::new();
    let mut stack: Vec<(u32, usize)> = Vec::new();
    for (i, (mark, _)) in marks.iter().enumerate() {
        while stack.last().is_some_and(|&(depth, _)| depth >= mark.depth) {
            stack.pop();
        }
        let p = stack.last().map(|&(_, j)| ids[j]).unwrap_or(root);
        parent.push(p);
        children.entry(p).or_default().push(i);
        stack.push((mark.depth, i));
    }

    for (i, (mark, page)) in marks.iter().enumerate() {
        let mut d = Dictionary::new();
        d.set("Title", text_string(&mark.title));
        d.set("Parent", Object::Reference(parent[i]));
        d.set(
            "Dest",
            Object::Array(vec![
                Object::Reference(*page),
                Object::Name(b"XYZ".to_vec()),
                Object::Null,
                Object::Null,
                Object::Null,
            ]),
        );
        let siblings = &children[&parent[i]];
        let at = siblings.iter().position(|&s| s == i).expect("listed above");
        if at > 0 {
            d.set("Prev", Object::Reference(ids[siblings[at - 1]]));
        }
        if let Some(&next) = siblings.get(at + 1) {
            d.set("Next", Object::Reference(ids[next]));
        }
        if let Some(kids) = children.get(&ids[i]) {
            d.set("First", Object::Reference(ids[kids[0]]));
            d.set("Last", Object::Reference(ids[*kids.last().expect("not empty")]));
            d.set("Count", Object::Integer(-(kids.len() as i64)));
        }
        doc.objects.insert(ids[i], Object::Dictionary(d));
    }

    let top = &children[&root];
    let mut r = Dictionary::new();
    r.set("Type", Object::Name(b"Outlines".to_vec()));
    r.set("First", Object::Reference(ids[top[0]]));
    r.set("Last", Object::Reference(ids[*top.last().expect("not empty")]));
    r.set("Count", Object::Integer(top.len() as i64));
    doc.objects.insert(root, Object::Dictionary(r));

    let catalog = doc.catalog_mut().map_err(|e| PdfError::new(ErrorCode::Other, e.to_string()))?;
    catalog.set("Outlines", Object::Reference(root));
    catalog.set("PageMode", Object::Name(b"UseOutlines".to_vec()));
    Ok(())
}

fn replaced_text_areas(annotations: &[Annotation]) -> HashMap<u32, Vec<erase_text::Area>> {
    let mut out: HashMap<u32, Vec<erase_text::Area>> = HashMap::new();
    for ann in annotations {
        if let Annotation::Text(t) = ann {
            if let Some(c) = &t.cover {
                out.entry(t.page).or_default().push(erase_text::Area::new(c.x, c.y, c.width, c.height));
            }
        }
    }
    out
}

fn bring_shared_page_parts(inc: &mut IncrementalDocument, page_id: ObjectId) -> Result<(), String> {
    let resources = page::own_resources(inc.get_prev_documents(), page_id);
    let contents = page::contents(inc.get_prev_documents(), page_id);
    let page = inc.new_document.get_dictionary_mut(page_id).map_err(|e| e.to_string())?;
    page.set("Resources", resources);
    page.set("Contents", contents);
    Ok(())
}

fn clone_acroform_tree(inc: &mut IncrementalDocument, cat_id: ObjectId) -> lopdf::Result<()> {
    let acroform_id = {
        let dict = inc.get_prev_documents().get_object(cat_id).and_then(Object::as_dict)?;
        match dict.get(b"AcroForm") {
            Ok(Object::Reference(id)) => *id,
            _ => return Ok(()),
        }
    };
    inc.opt_clone_object_to_new_document(acroform_id)?;

    let field_refs: Vec<ObjectId> = {
        let dict = inc.get_prev_documents().get_object(acroform_id).and_then(Object::as_dict)?;
        match dict.get(b"Fields") {
            Ok(Object::Array(arr)) => arr.iter().filter_map(|o| o.as_reference().ok()).collect(),
            _ => return Ok(()),
        }
    };

    let mut stack: Vec<ObjectId> = field_refs;
    let mut seen: HashSet<ObjectId> = HashSet::new();
    while let Some(field_id) = stack.pop() {
        if !seen.insert(field_id) {
            continue;
        }
        inc.opt_clone_object_to_new_document(field_id)?;
        let kids_refs: Vec<ObjectId> = inc
            .get_prev_documents()
            .get_object(field_id)
            .and_then(Object::as_dict)
            .ok()
            .and_then(|d| d.get(b"Kids").ok())
            .and_then(|o| match o {
                Object::Array(arr) => Some(arr.iter().filter_map(|o| o.as_reference().ok()).collect()),
                _ => None,
            })
            .unwrap_or_default();
        for kid in kids_refs {
            stack.push(kid);
        }
    }
    Ok(())
}

struct Stored {
    bytes: Vec<u8>,
    doc: Document,
    meta: writer::AnnotationMeta,
    foreign_iso: Vec<Annotation>,
    has_editable_iso: bool,
}

fn load_stored(path: &GrantedFile) -> Result<Option<Stored>, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let maybe_meta = writer::may_hold_meta(&bytes);
    let maybe_iso = iso_annots::may_hold_iso_annots(&bytes);
    if !maybe_meta && !maybe_iso {
        return Ok(None);
    }
    let doc = Document::load_mem(&bytes).map_err(|e| e.to_string())?;
    let meta = if maybe_meta { writer::load_meta(&doc) } else { writer::AnnotationMeta::default() };
    let foreign_iso = if maybe_iso { iso_annots::read_iso_annotations(&doc, true) } else { Vec::new() };
    let has_editable_iso = maybe_iso && iso_annots::has_editable_iso_annots(&doc);
    if meta.is_empty() && foreign_iso.is_empty() && !has_editable_iso {
        return Ok(None);
    }
    Ok(Some(Stored { bytes, doc, meta, foreign_iso, has_editable_iso }))
}

fn write_without_layer(stored: Stored, output_path: &GrantedFile) -> CmdResult<bool> {
    if !stored.meta.has_layers() && !stored.has_editable_iso {
        return Ok(false);
    }
    let layers: Vec<ObjectId> = stored.meta.layers().map(|(_, sid)| sid).collect();
    let had_layers = !layers.is_empty();
    let mut inc = fsutil::incremental_from(stored.bytes, stored.doc)?;
    if had_layers {
        annotation_layer::blank_layers(&mut inc, layers)?;
    }
    let stripped_iso = if stored.has_editable_iso { iso_annots::strip_editable_iso_annots(&mut inc)? } else { false };
    if !had_layers && !stripped_iso {
        return Ok(false);
    }
    fsutil::save_incremental(&mut inc, output_path)?;
    Ok(true)
}

const IMAGE_PAGE_LONG: f64 = 842.0;
const IMAGE_PAGE_SHORT: f64 = 595.0;

fn image_page_size(w: u32, h: u32) -> (f64, f64) {
    let (w, h) = (f64::from(w.max(1)), f64::from(h.max(1)));
    let (box_w, box_h) = if w > h { (IMAGE_PAGE_LONG, IMAGE_PAGE_SHORT) } else { (IMAGE_PAGE_SHORT, IMAGE_PAGE_LONG) };
    let k = (box_w / w).min(box_h / h);
    ((w * k * 100.0).round() / 100.0, (h * k * 100.0).round() / 100.0)
}

fn image_page(doc: &mut Document, data: &str) -> Result<ObjectId, String> {
    use base64::Engine;
    let b64 = data.split_once(',').map_or(data, |(_, d)| d);
    let bytes =
        base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| format!("invalid image data: {e}"))?;
    image_page_from_bytes(doc, &bytes)
}

fn image_page_from_bytes(doc: &mut Document, bytes: &[u8]) -> Result<ObjectId, String> {
    let (w, h) = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| e.to_string())?
        .into_dimensions()
        .map_err(|e| format!("invalid image: {e}"))?;
    let (pw, ph) = image_page_size(w, h);
    image_page_on_sheet(doc, bytes, (pw, ph), [0.0, 0.0, pw, ph])
}

fn image_page_on_sheet(
    doc: &mut Document,
    bytes: &[u8],
    (pw, ph): (f64, f64),
    [x, y, w, h]: [f64; 4],
) -> Result<ObjectId, String> {
    let (img_id, _) = writer::embed_image(doc, bytes)?;
    let ops = format!("q\n{w:.2} 0 0 {h:.2} {x:.2} {y:.2} cm\n/Im0 Do\nQ\n");
    let contents = doc.add_object(lopdf::Stream::new(Dictionary::new(), ops.into_bytes()));
    let mut xobjects = Dictionary::new();
    xobjects.set("Im0", Object::Reference(img_id));
    let mut resources = Dictionary::new();
    resources.set("XObject", Object::Dictionary(xobjects));
    let mut dict = Dictionary::new();
    dict.set("Type", Object::Name(b"Page".to_vec()));
    dict.set("MediaBox", Object::Array(vec![0.into(), 0.into(), Object::Real(pw), Object::Real(ph)]));
    dict.set("Resources", Object::Dictionary(resources));
    dict.set("Contents", Object::Reference(contents));
    Ok(doc.add_object(dict))
}

const INHERITABLE: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];

fn rewrite_pages(inc: &mut IncrementalDocument, slots: &[PageSlot]) -> CmdResult<()> {
    if slots.is_empty() {
        return Err(PdfError::new(ErrorCode::InvalidPages, "A document needs at least one page"));
    }
    let prev_pages = inc.get_prev_documents().get_pages();

    let cat_id = inc
        .get_prev_documents()
        .trailer
        .get(b"Root")
        .and_then(Object::as_reference)
        .map_err(|e| format!("No catalog: {e}"))?;
    let root_pages = inc
        .get_prev_documents()
        .get_object(cat_id)
        .and_then(Object::as_dict)
        .and_then(|d| d.get(b"Pages"))
        .and_then(Object::as_reference)
        .map_err(|e| format!("No page tree: {e}"))?;

    let mut renumber: HashMap<u32, u32> = HashMap::new();
    let mut kids: Vec<Object> = Vec::with_capacity(slots.len());

    let mut importers: HashMap<GrantedFile, Importer> = HashMap::new();
    for slot in slots {
        if let PageSlot::Imported { path, .. } = slot {
            if !importers.contains_key(path) {
                importers.insert(path.clone(), Importer::load(path)?);
            }
        }
    }
    let mut imported_ids: Vec<Option<ObjectId>> = Vec::with_capacity(slots.len());
    for slot in slots {
        imported_ids.push(match slot {
            PageSlot::Imported { path, page, .. } => {
                let importer = importers.get_mut(path).expect("loaded above");
                Some(importer.reserve_page(*page, &mut inc.new_document)?)
            }
            _ => None,
        });
    }

    for (index, slot) in slots.iter().enumerate() {
        let new_num = index as u32 + 1;
        let (page_id, rotation) = match slot {
            PageSlot::Original { page, rotation } => {
                let &page_id = prev_pages.get(page).ok_or_else(|| format!("Page {page} does not exist"))?;
                if renumber.insert(*page, new_num).is_some() {
                    return Err(PdfError::new(ErrorCode::InvalidPages, format!("Page {page} is listed twice")));
                }
                let inherited = inherited_attributes(inc.get_prev_documents(), page_id);
                inc.opt_clone_object_to_new_document(page_id).map_err(|e| e.to_string())?;
                let dict = inc
                    .new_document
                    .get_object_mut(page_id)
                    .and_then(Object::as_dict_mut)
                    .map_err(|e| format!("page {page}: {e}"))?;
                for (key, value) in inherited {
                    dict.set(key, value);
                }
                (page_id, *rotation)
            }
            PageSlot::Blank { width, height, rotation } => {
                let contents = inc.new_document.add_object(lopdf::Stream::new(Dictionary::new(), Vec::new()));
                let mut dict = Dictionary::new();
                dict.set("Type", Object::Name(b"Page".to_vec()));
                dict.set(
                    "MediaBox",
                    Object::Array(vec![0.into(), 0.into(), Object::Real(*width), Object::Real(*height)]),
                );
                dict.set("Resources", Object::Dictionary(Dictionary::new()));
                dict.set("Contents", Object::Reference(contents));
                (inc.new_document.add_object(dict), *rotation)
            }
            PageSlot::Image { data, rotation } => (image_page(&mut inc.new_document, data)?, *rotation),
            PageSlot::Imported { path, rotation, .. } => {
                let page_id = imported_ids[index].expect("reserved above");
                importers.get_mut(path).expect("loaded above").copy_page(page_id, &mut inc.new_document)?;
                (page_id, *rotation)
            }
        };

        let dict = inc.new_document.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
        dict.set("Parent", Object::Reference(root_pages));
        if rotation != 0 {
            let current = dict.get(b"Rotate").and_then(Object::as_i64).unwrap_or(0);
            dict.set("Rotate", Object::Integer((current + rotation).rem_euclid(360)));
        }
        kids.push(Object::Reference(page_id));
    }

    inc.opt_clone_object_to_new_document(root_pages).map_err(|e| e.to_string())?;
    let root = inc.new_document.get_object_mut(root_pages).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
    for key in INHERITABLE {
        root.remove(key);
    }
    root.set("Count", Object::Integer(kids.len() as i64));
    root.set("Kids", Object::Array(kids));
    root.remove(b"Parent");

    let mut meta = writer::load_meta(inc.get_prev_documents());
    meta.renumber(&renumber);

    inc.opt_clone_object_to_new_document(cat_id).map_err(|e| e.to_string())?;
    writer::save_meta(&mut inc.new_document, &meta)?;
    Ok(())
}

fn kept_slots(keep: &HashSet<u32>, total: u32) -> Vec<PageSlot> {
    (1..=total).filter(|p| keep.contains(p)).map(|page| PageSlot::Original { page, rotation: 0 }).collect()
}

fn inherited_attributes(doc: &Document, page_id: ObjectId) -> Vec<(&'static [u8], Object)> {
    let Ok(page) = doc.get_object(page_id).and_then(Object::as_dict) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    let mut missing: Vec<&'static [u8]> = INHERITABLE.iter().copied().filter(|k| !page.has(k)).collect();
    let mut cursor = page.get(b"Parent").and_then(Object::as_reference).ok();
    let mut depth = 0;
    while let Some(id) = cursor {
        depth += 1;
        if missing.is_empty() || depth > 64 {
            break;
        }
        let Ok(node) = doc.get_object(id).and_then(Object::as_dict) else { break };
        missing.retain(|key| match node.get(key) {
            Ok(value) => {
                found.push((*key, value.clone()));
                false
            }
            Err(_) => true,
        });
        cursor = node.get(b"Parent").and_then(Object::as_reference).ok();
    }
    found
}

struct Importer {
    src: Document,
    pages: std::collections::BTreeMap<u32, ObjectId>,
    map: HashMap<ObjectId, ObjectId>,
    reserved: HashMap<ObjectId, ObjectId>,
}

impl Importer {
    fn load(path: &GrantedFile) -> Result<Self, String> {
        let src = Document::load(path).map_err(|e| format!("{}: {e}", path.display()))?;
        if src.is_encrypted() {
            return Err(format!("{}: encrypted PDFs cannot be inserted", path.display()));
        }
        let pages = src.get_pages();
        Ok(Self { src, pages, map: HashMap::new(), reserved: HashMap::new() })
    }

    fn reserve_page(&mut self, page: u32, dst: &mut Document) -> Result<ObjectId, String> {
        let &src_id =
            self.pages.get(&page).ok_or_else(|| format!("Page {page} does not exist in the inserted file"))?;
        let new_id = dst.new_object_id();
        self.map.entry(src_id).or_insert(new_id);
        self.reserved.insert(new_id, src_id);
        Ok(new_id)
    }

    fn copy_page(&mut self, new_id: ObjectId, dst: &mut Document) -> Result<(), String> {
        let src_id = *self.reserved.get(&new_id).ok_or_else(|| "internal error: page was not reserved".to_string())?;
        let mut dict = self.src.get_object(src_id).and_then(Object::as_dict).map_err(|e| e.to_string())?.clone();
        for (key, value) in inherited_attributes(&self.src, src_id) {
            dict.set(key, value);
        }
        for key in [&b"Parent"[..], b"StructParents", b"B", b"Tabs"] {
            dict.remove(key);
        }
        let copied = self.copy_dict(&dict, dst);
        dst.objects.insert(new_id, Object::Dictionary(copied));
        Ok(())
    }

    fn copy_dict(&mut self, dict: &Dictionary, dst: &mut Document) -> Dictionary {
        let mut out = Dictionary::new();
        for (key, value) in dict.iter() {
            out.set(key.clone(), self.copy_value(value, dst));
        }
        out
    }

    fn copy_value(&mut self, value: &Object, dst: &mut Document) -> Object {
        match value {
            Object::Reference(id) => self.copy_ref(*id, dst),
            Object::Array(items) => Object::Array(items.iter().map(|o| self.copy_value(o, dst)).collect()),
            Object::Dictionary(d) => Object::Dictionary(self.copy_dict(d, dst)),
            Object::Stream(s) => {
                let mut dict = self.copy_dict(&s.dict, dst);
                dict.set("Length", Object::Integer(s.content.len() as i64));
                let mut stream = s.clone();
                stream.dict = dict;
                Object::Stream(stream)
            }
            other => other.clone(),
        }
    }

    fn copy_ref(&mut self, id: ObjectId, dst: &mut Document) -> Object {
        if let Some(&new_id) = self.map.get(&id) {
            return Object::Reference(new_id);
        }
        let Ok(obj) = self.src.get_object(id) else { return Object::Null };
        let is_page_node = match obj {
            Object::Dictionary(d) => {
                d.get(b"Type").and_then(Object::as_name).is_ok_and(|t| t == b"Page" || t == b"Pages")
            }
            _ => false,
        };
        if is_page_node {
            return Object::Null;
        }
        let obj = obj.clone();
        let new_id = dst.new_object_id();
        self.map.insert(id, new_id);
        let copied = self.copy_value(&obj, dst);
        dst.objects.insert(new_id, copied);
        Object::Reference(new_id)
    }
}

fn sanitize_filename(name: &str) -> String {
    let trimmed = name.trim().trim_end_matches('.');
    let cleaned: String = trimmed
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if (c as u32) < 0x20 => '_',
            c => c,
        })
        .collect();
    if cleaned.is_empty() {
        "document".to_string()
    } else {
        cleaned
    }
}

fn unique_file(folder: &GrantedFolder, stem: &str, ext: &str) -> CmdResult<GrantedFile> {
    let candidate = folder.file(&format!("{stem}.{ext}"))?;
    if !candidate.exists() {
        return Ok(candidate);
    }
    for n in 2u32..=9999 {
        let p = folder.file(&format!("{stem}-{n}.{ext}"))?;
        if !p.exists() {
            return Ok(p);
        }
    }
    folder.file(&format!("{stem}-conflict.{ext}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Stream};

    use crate::pdf::models::{FontFamily, RgbColor, TextAlignment, TextAnnotation, TextCover};
    use crate::test_util::{granted_fixture as fixture, granted_tmp as tmp};

    fn shared_parts_doc(place: &str) -> Document {
        let mut doc = Document::with_version("1.7");
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let state = doc.add_object(dictionary! { "Type" => "ExtGState", "ca" => 1 });
        let picture = doc.add_object(Stream::new(
            dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 9.into(), 9.into()] },
            b"0 0 9 9 re f".to_vec(),
        ));
        let fonts = doc.add_object(dictionary! { "F1" => font });
        let states = doc.add_object(dictionary! { "G1" => state });
        let pictures = doc.add_object(dictionary! { "Fm1" => picture });
        let resources = dictionary! { "Font" => fonts, "ExtGState" => states, "XObject" => pictures };
        let first = doc.add_object(Stream::new(dictionary! {}, b"q /G1 gs BT /F1 12 Tf 100 500 Td".to_vec()));
        let second = doc.add_object(Stream::new(dictionary! {}, b"(Kept) Tj ET /Fm1 Do Q".to_vec()));
        let contents = doc.add_object(vec![Object::Reference(first), Object::Reference(second)]);
        let pages_id = doc.new_object_id();
        let mut page = dictionary! {
            "Type" => "Page", "Parent" => pages_id, "Contents" => contents,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
        };
        let mut pages = dictionary! { "Type" => "Pages", "Count" => 1 };
        let value =
            if place.ends_with("reference") { doc.add_object(resources).into() } else { Object::Dictionary(resources) };
        if place.starts_with("parent") {
            pages.set("Resources", value);
        } else {
            page.set("Resources", value);
        }
        let page_id = doc.add_object(page);
        pages.set("Kids", vec![Object::Reference(page_id)]);
        doc.objects.insert(pages_id, Object::Dictionary(pages));
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        doc
    }

    fn page_parts(path: &GrantedFile) -> (HashSet<String>, String) {
        let doc = Document::load(path).unwrap();
        let page_id = doc.get_pages()[&1];
        let resources = page::resources(&doc, page_id);
        let mut names = HashSet::new();
        for category in ["Font", "ExtGState", "XObject"] {
            for (name, _) in
                page::dictionary(&doc, &resources, category.as_bytes()).into_iter().flat_map(Dictionary::iter)
            {
                names.insert(format!("{category}/{}", String::from_utf8_lossy(name)));
            }
        }
        for entry in doc.get_dictionary(page_id).unwrap().get(b"Contents").unwrap().as_array().unwrap() {
            assert!(doc.get_object(entry.as_reference().unwrap()).unwrap().as_stream().is_ok(), "nested content array");
        }
        (names, String::from_utf8_lossy(&doc.get_page_content(page_id)).into_owned())
    }

    #[test]
    fn writing_on_a_page_keeps_the_fonts_and_images_it_inherits_or_shares() {
        let covered = Annotation::Text(TextAnnotation {
            page: 1,
            x: 300.0,
            y: 300.0,
            width: 60.0,
            content: "New".into(),
            color: RgbColor { r: 0, g: 0, b: 0 },
            font_size: 12.0,
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
            alignment: TextAlignment::Left,
            font_family: FontFamily::Helvetica,
            font_name: None,
            background_color: None,
            cover: Some(TextCover {
                x: 299.0,
                y: 296.0,
                width: 62.0,
                height: 14.0,
                color: RgbColor { r: 255, g: 255, b: 255 },
            }),
        });
        let words = || vec![ocr_layer::OcrPageWord { text: "scan".into(), x: 0.1, y: 0.1, w: 0.1, h: 0.03 }];
        for place in ["page", "page reference", "parent", "parent reference"] {
            let input = tmp(&format!("shared-{}.pdf", place.replace(' ', "-")));
            let output = tmp(&format!("shared-{}-out.pdf", place.replace(' ', "-")));
            shared_parts_doc(place).save(&input).unwrap();

            save_annotated(&input, &output, vec![covered.clone()], vec![]).unwrap();
            let (names, content) = page_parts(&output);
            for name in ["Font/F1", "ExtGState/G1", "XObject/Fm1"] {
                assert!(names.contains(name), "{place}: saving lost {name}, left {names:?}");
            }
            assert!(content.contains("(Kept)") && content.contains("New"), "{place}: {content}");

            let mut doc = Document::load(&input).unwrap();
            ocr_layer::add_ocr_text_layers(&mut doc, &[ocr_layer::OcrPageLayer { page: 1, words: words() }]).unwrap();
            fsutil::save_document(&mut doc, &output).unwrap();
            let (names, content) = page_parts(&output);
            for name in ["Font/F1", "Font/EzOcr", "ExtGState/G1", "XObject/Fm1"] {
                assert!(names.contains(name), "{place}: OCR lost {name}, left {names:?}");
            }
            assert!(content.contains("(Kept)"), "{place}: {content}");
        }
    }

    #[test]
    fn replaced_text_is_removed_from_the_saved_file() {
        let mut doc = Document::with_version("1.7");
        let font_id = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let content = b"BT /F1 12 Tf 100 500 Td (SecretWord) Tj 0 -30 Td (OtherLine) Tj ET".to_vec();
        let content_id = doc.add_object(Stream::new(dictionary! {}, content));
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1 }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        let input = tmp("replace-in.pdf");
        let output = tmp("replace-out.pdf");
        doc.save(&input).unwrap();

        let replaced = Annotation::Text(TextAnnotation {
            page: 1,
            x: 100.0,
            y: 500.0,
            width: 60.0,
            content: "Hello".into(),
            color: RgbColor { r: 0, g: 0, b: 0 },
            font_size: 12.0,
            bold: false,
            italic: false,
            underline: false,
            strikethrough: false,
            alignment: TextAlignment::Left,
            font_family: FontFamily::Helvetica,
            font_name: None,
            background_color: None,
            cover: Some(TextCover {
                x: 99.0,
                y: 496.6,
                width: 62.0,
                height: 14.2,
                color: RgbColor { r: 255, g: 255, b: 255 },
            }),
        });
        save_annotated(&input, &output, vec![replaced], vec![]).unwrap();

        let saved = Document::load(&output).unwrap();
        let page = *saved.get_pages().get(&1).unwrap();
        let text = String::from_utf8_lossy(&saved.get_page_content(page)).into_owned();
        assert!(!text.contains("SecretWord"), "original words are gone: {text}");
        assert!(text.contains("OtherLine"), "the next line stays: {text}");
        let raw = std::fs::read(&output).unwrap();
        assert!(!raw.windows(10).any(|w| w == b"SecretWord"), "no earlier revision keeps them");
        assert_eq!(read_annotations(&output).unwrap().len(), 1, "the replacement stays editable");
    }

    fn page_ctm_at_first(doc: &Document, page: ObjectId, operator: &str) -> [f64; 6] {
        let content = lopdf::content::Content::decode(&doc.get_page_content(page)).unwrap();
        let num = |o: &Object| o.as_float().map(f64::from).or_else(|_| o.as_i64().map(|i| i as f64)).unwrap();
        let mut ctm = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
        let mut stack = Vec::new();
        for op in content.operations {
            match op.operator.as_str() {
                "q" => stack.push(ctm),
                "Q" => ctm = stack.pop().unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]),
                "cm" => {
                    let m: Vec<f64> = op.operands.iter().map(num).collect();
                    ctm = [
                        m[0] * ctm[0] + m[1] * ctm[2],
                        m[0] * ctm[1] + m[1] * ctm[3],
                        m[2] * ctm[0] + m[3] * ctm[2],
                        m[2] * ctm[1] + m[3] * ctm[3],
                        m[4] * ctm[0] + m[5] * ctm[2] + ctm[4],
                        m[4] * ctm[1] + m[5] * ctm[3] + ctm[5],
                    ];
                }
                name if name == operator => return ctm,
                _ => {}
            }
        }
        panic!("no {operator} in the page content");
    }

    #[test]
    fn signatures_ignore_a_transform_the_page_leaves_open() {
        use crate::pdf::models::{InkVector, SignatureAnnotation};

        let mut doc = Document::with_version("1.7");
        let content = b"0.24 0 0 -0.24 0 841.92 cm\nq\n0 0 2480 3508 re\nW* n\nq\n0 0 10 10 re f\n".to_vec();
        let content_id = doc.add_object(Stream::new(dictionary! {}, content));
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Resources" => dictionary! {},
            "Contents" => content_id,
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1 }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        let input = tmp("open-ctm-in.pdf");
        let first = tmp("open-ctm-first.pdf");
        let second = tmp("open-ctm-second.pdf");
        doc.save(&input).unwrap();

        let signature = Annotation::Signature(SignatureAnnotation {
            page: 1,
            x: 100.0,
            y: 120.0,
            width: 100.0,
            height: 40.0,
            image_data: String::new(),
            vector: Some(InkVector { w: 50.0, h: 20.0, segs: vec![1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 2.5] }),
            color: None,
        });
        save_annotated(&input, &first, vec![signature.clone()], vec![]).unwrap();
        save_annotated(&first, &second, vec![signature], vec![]).unwrap();

        let saved = Document::load(&second).unwrap();
        let page = *saved.get_pages().get(&1).unwrap();
        let ctm = page_ctm_at_first(&saved, page, "S");
        let expected = [2.0, 0.0, 0.0, -2.0, 100.0, 160.0];
        for (got, want) in ctm.iter().zip(expected) {
            assert!((got - want).abs() < 1e-3, "signature drawn in page space, got {ctm:?}");
        }
        assert_eq!(saved.get_page_contents(page).len(), 3, "saving again adds no stream");
    }

    #[test]
    fn images_become_a_pdf_one_page_each() {
        let dir = std::env::temp_dir().join(format!("ezreader-img2pdf-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let wide = dir.join("wide.png");
        let tall = dir.join("tall.jpg");
        image::RgbImage::from_pixel(300, 200, image::Rgb([200, 30, 30])).save(&wide).unwrap();
        image::RgbImage::from_pixel(200, 400, image::Rgb([30, 30, 200])).save(&tall).unwrap();
        let out = GrantedFile::for_tests(dir.join("out.pdf"));
        images_to_pdf(&[GrantedFile::for_tests(&wide), GrantedFile::for_tests(&tall)], &out).unwrap();
        let doc = Document::load(&out).unwrap();
        let pages = doc.get_pages();
        assert_eq!(pages.len(), 2);
        let media = |n: u32| -> Vec<f32> {
            doc.get_dictionary(pages[&n])
                .unwrap()
                .get(b"MediaBox")
                .unwrap()
                .as_array()
                .unwrap()
                .iter()
                .map(|o| o.as_float().unwrap())
                .collect()
        };
        assert!(media(1)[2] > media(1)[3], "landscape picture, landscape page");
        assert!(media(2)[2] < media(2)[3]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn placed_images_keep_their_place_on_the_sheet() {
        let mut jpeg = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(20, 10).write_to(&mut jpeg, image::ImageFormat::Jpeg).unwrap();
        let image = PlacedImage { bytes: jpeg.into_inner(), x: 50.0, y: 100.0, width: 200.0, height: 300.0 };
        let dir = std::env::temp_dir().join(format!("ezreader-placed-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let out = GrantedFile::for_tests(dir.join("sheet.pdf"));
        placed_images_to_pdf(&[image], (612.0, 792.0), &out).unwrap();
        let doc = Document::load(&out).unwrap();
        let page = doc.get_pages()[&1];
        let content = String::from_utf8(doc.get_page_content(page)).unwrap();
        assert!(content.contains("200.00 0 0 300.00 50.00 392.00 cm"), "{content}");
        let media = doc.get_dictionary(page).unwrap().get(b"MediaBox").unwrap().as_array().unwrap();
        assert_eq!(media[2].as_float().unwrap(), 612.0);
        assert_eq!(media[3].as_float().unwrap(), 792.0);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn image_pages_fit_a4_in_their_orientation() {
        assert_eq!(image_page_size(1000, 2000), (421.0, 842.0));
        assert_eq!(image_page_size(3000, 2000), (842.0, 561.33));
        assert_eq!(image_page_size(100, 100), (595.0, 595.0));
    }

    struct PageOperation {
        page: u32,
        rotation: i64,
        delete: bool,
    }

    fn modify_pages(input: &GrantedFile, output: &GrantedFile, ops: Vec<PageOperation>) -> CmdResult<()> {
        let total = Document::load(input).unwrap().get_pages().len() as u32;
        let slots: Vec<PageSlot> = (1..=total)
            .filter_map(|page| {
                let op = ops.iter().find(|op| op.page == page);
                match op {
                    Some(op) if op.delete => None,
                    _ => Some(PageSlot::Original { page, rotation: op.map_or(0, |op| op.rotation) }),
                }
            })
            .collect();
        rearrange_pages(input, output, &slots)
    }

    fn rect(page: u32, w: f64) -> Annotation {
        serde_json::from_value(serde_json::json!({
            "kind": "rect", "page": page, "x": 10.0, "y": 10.0, "width": w,
            "height": 40.0, "color": {"r": 255, "g": 0, "b": 0}, "strokeWidth": 2.0
        }))
        .unwrap()
    }

    #[test]
    fn adjust_crops_and_mirrors_without_touching_the_annotation_layer() {
        let annotated = tmp("adjust-in.pdf");
        let out = tmp("adjust-out.pdf");
        let stamp = Annotation::Stamp(crate::pdf::models::StampAnnotation {
            page: 1,
            x: 200.0,
            y: 200.0,
            width: 30.0,
            height: 30.0,
            mark: crate::pdf::models::StampMark::Check,
            color: crate::pdf::models::RgbColor { r: 0, g: 0, b: 0 },
        });
        save_annotated(&fixture("objstm-indirect-length.pdf"), &annotated, vec![stamp], vec![]).unwrap();
        let layer = writer::load_meta(&Document::load(&annotated).unwrap()).layer(1).unwrap();

        adjust_pages(
            &annotated,
            &out,
            &[PageAdjust { page: 1, crop: Some([50.0, 60.0, 300.0, 400.0]), flip_h: true, flip_v: false }],
        )
        .unwrap();
        crate::test_util::assert_lengths_consistent(&out);

        let doc = Document::load(&out).unwrap();
        let page = doc.get_pages()[&1];
        let dict = doc.get_dictionary(page).unwrap();
        let crop: Vec<f32> =
            dict.get(b"CropBox").unwrap().as_array().unwrap().iter().map(|o| o.as_float().unwrap()).collect();
        assert_eq!(crop, vec![50.0, 60.0, 300.0, 400.0]);

        let contents = dict.get(b"Contents").unwrap().as_array().unwrap();
        let first = contents[0].as_reference().unwrap();
        let pre = doc
            .get_object(first)
            .unwrap()
            .as_stream()
            .unwrap()
            .decompressed_content()
            .unwrap_or_else(|_| doc.get_object(first).unwrap().as_stream().unwrap().content.clone());
        assert!(String::from_utf8_lossy(&pre).starts_with("q -1 0 0 1 "), "mirror comes first");
        let last = contents.last().unwrap().as_reference().unwrap();
        assert_eq!(last, layer, "the annotation layer stays outside the mirror");
        assert!(doc.extract_text(&[1]).unwrap().contains("Page 1"), "text stays text");
        assert_eq!(read_annotations(&out).unwrap().len(), 1);

        for p in [annotated, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn open_for_display_reads_a_plain_file_without_writing_a_copy() {
        let working = tmp("display-plain.pdf");
        std::fs::remove_file(&working).ok();
        let shown = open_for_display(&fixture("objstm-indirect-length.pdf"), &working).unwrap();
        assert!(shown.annotations.is_empty());
        assert!(!shown.working_copy);
        assert!(!working.exists(), "nothing to strip, nothing written");
    }

    #[test]
    fn open_for_display_strips_the_drawn_layer_in_one_read() {
        let annotated = tmp("display-annotated.pdf");
        let working = tmp("display-working.pdf");
        save_annotated(&fixture("objstm-indirect-length.pdf"), &annotated, vec![rect(1, 40.0)], vec![]).unwrap();

        let shown = open_for_display(&annotated, &working).unwrap();
        assert_eq!(shown.annotations.len(), 1);
        assert!(shown.working_copy);
        crate::test_util::assert_lengths_consistent(&working);

        let doc = Document::load(&working).unwrap();
        let meta = writer::load_meta(&doc);
        for (_, sid) in meta.layers() {
            let layer = doc.get_object(sid).unwrap().as_stream().unwrap();
            assert!(layer.content.is_empty(), "the viewer draws the annotations, not the page");
        }
        assert_eq!(read_annotations(&working).unwrap().len(), 1, "the copy keeps the record");

        for p in [annotated, working] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn meta_marker_is_found_only_in_files_ezreader_annotated() {
        let plain = std::fs::read(fixture("objstm-indirect-length.pdf")).unwrap();
        assert!(!writer::may_hold_meta(&plain));
        let annotated = tmp("marker-annotated.pdf");
        save_annotated(&fixture("objstm-indirect-length.pdf"), &annotated, vec![rect(1, 40.0)], vec![]).unwrap();
        assert!(writer::may_hold_meta(&std::fs::read(&annotated).unwrap()));
        std::fs::remove_file(annotated).ok();
    }

    #[test]
    fn annotate_resave_strip_and_delete_on_object_stream_pdf() {
        let first = tmp("first.pdf");
        let second = tmp("second.pdf");
        let stripped = tmp("stripped.pdf");
        let one_page = tmp("one.pdf");

        save_annotated(&fixture("objstm-indirect-length.pdf"), &first, vec![rect(1, 200.0)], vec![]).unwrap();
        assert_eq!(read_annotations(&first).unwrap().len(), 1);

        save_annotated(&first, &second, vec![rect(1, 20.0), rect(1, 30.0)], vec![]).unwrap();
        crate::test_util::assert_lengths_consistent(&second);
        assert_eq!(read_annotations(&second).unwrap().len(), 2);

        assert!(strip_annotation_streams(&second, &stripped).unwrap());
        crate::test_util::assert_lengths_consistent(&stripped);

        modify_pages(&second, &one_page, vec![PageOperation { page: 2, rotation: 0, delete: true }]).unwrap();
        let doc = Document::load(&one_page).unwrap();
        assert_eq!(doc.get_pages().len(), 1);
        assert!(doc.extract_text(&[1]).unwrap().contains("Page 1"));

        for p in [first, second, stripped, one_page] {
            std::fs::remove_file(p).ok();
        }
    }

    fn build_nested_pdf(pages_per_group: usize, groups: usize) -> (Document, Vec<ObjectId>) {
        let mut doc = Document::new();
        doc.version = "1.7".to_string();

        let root_id = doc.add_object(dictionary! {
            b"Type" => Object::Name(b"Pages".to_vec()),
            b"Kids" => Object::Array(vec![]),
            b"Count" => Object::Integer(0),
        });

        let mut intermediate_ids = Vec::new();
        let mut leaf_ids = Vec::new();

        for _ in 0..groups {
            let mid_id = doc.add_object(dictionary! {
                b"Type" => Object::Name(b"Pages".to_vec()),
                b"Parent" => Object::Reference(root_id),
                b"Kids" => Object::Array(vec![]),
                b"Count" => Object::Integer(0),
            });
            let mut kids_for_mid = Vec::new();
            for _ in 0..pages_per_group {
                let leaf_id = doc.add_object(dictionary! {
                    b"Type" => Object::Name(b"Page".to_vec()),
                    b"Parent" => Object::Reference(mid_id),
                    b"MediaBox" => Object::Array(vec![
                        Object::Integer(0), Object::Integer(0),
                        Object::Integer(612), Object::Integer(792),
                    ]),
                    b"Resources" => Object::Dictionary(Dictionary::new()),
                });
                kids_for_mid.push(Object::Reference(leaf_id));
                leaf_ids.push(leaf_id);
            }
            if let Ok(Object::Dictionary(d)) = doc.get_object_mut(mid_id) {
                d.set(b"Kids".to_vec(), Object::Array(kids_for_mid));
                d.set(b"Count".to_vec(), Object::Integer(pages_per_group as i64));
            }
            intermediate_ids.push(mid_id);
        }

        let root_kids: Vec<Object> = intermediate_ids.iter().copied().map(Object::Reference).collect();
        let total = (pages_per_group * groups) as i64;
        if let Ok(Object::Dictionary(d)) = doc.get_object_mut(root_id) {
            d.set(b"Kids".to_vec(), Object::Array(root_kids));
            d.set(b"Count".to_vec(), Object::Integer(total));
        }

        let cat_id = doc.add_object(dictionary! {
            b"Type" => Object::Name(b"Catalog".to_vec()),
            b"Pages" => Object::Reference(root_id),
        });
        doc.trailer.set(b"Root", Object::Reference(cat_id));

        (doc, leaf_ids)
    }

    #[test]
    fn delete_first_page_of_multi_level_tree() {
        let (mut doc, _leaves) = build_nested_pdf(20, 4);
        assert_eq!(doc.get_pages().len(), 80);

        let input = GrantedFile::for_tests(std::env::temp_dir().join("ezreader-test-multilevel-in.pdf"));
        let output = GrantedFile::for_tests(std::env::temp_dir().join("ezreader-test-multilevel-out.pdf"));
        doc.save(&input).unwrap();

        modify_pages(&input, &output, vec![PageOperation { page: 1, rotation: 0, delete: true }]).unwrap();

        let saved = Document::load(&output).unwrap();
        assert_eq!(saved.get_pages().len(), 79, "saved file should have 79 pages after deleting page 1");

        let cat_id = saved.trailer.get(b"Root").and_then(|o| o.as_reference()).unwrap();
        let root_pages_id = saved
            .get_object(cat_id)
            .and_then(Object::as_dict)
            .and_then(|d| d.get(b"Pages"))
            .and_then(Object::as_reference)
            .unwrap();
        let root = saved.get_object(root_pages_id).and_then(Object::as_dict).unwrap();
        let root_count = root.get(b"Count").and_then(Object::as_i64).unwrap();
        assert_eq!(root_count, 79, "root /Pages Count must be 79");

        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&output);
    }

    fn page_order(path: &GrantedFile) -> Vec<String> {
        let doc = Document::load(path).unwrap();
        doc.get_pages().keys().map(|&n| doc.extract_text(&[n]).unwrap_or_default().trim().to_string()).collect()
    }

    #[test]
    fn rearrange_reorders_pages_and_annotations() {
        let annotated = tmp("rearrange-annotated.pdf");
        let out = tmp("rearrange-out.pdf");
        save_annotated(&fixture("objstm-indirect-length.pdf"), &annotated, vec![rect(1, 50.0)], vec![]).unwrap();
        let before = page_order(&annotated);
        assert!(before.len() >= 2);

        rearrange_pages(
            &annotated,
            &out,
            &[PageSlot::Original { page: 2, rotation: 90 }, PageSlot::Original { page: 1, rotation: 0 }],
        )
        .unwrap();
        crate::test_util::assert_lengths_consistent(&out);
        let after = page_order(&out);
        assert_eq!(after, vec![before[1].clone(), before[0].clone()]);

        let anns = read_annotations(&out).unwrap();
        assert_eq!(anns.len(), 1);
        assert_eq!(anns[0].page(), 2, "the annotation moves with page 1");

        let doc = Document::load(&out).unwrap();
        let first = doc.get_pages()[&1];
        let rotate = doc.get_object(first).unwrap().as_dict().unwrap().get(b"Rotate").unwrap().as_i64().unwrap();
        assert_eq!(rotate, 90);

        for p in [annotated, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn rearrange_inserts_blank_pages_and_keeps_inherited_boxes() {
        let (mut doc, leaves) = build_nested_pdf(2, 2);
        let mid = doc.get_object(leaves[0]).unwrap().as_dict().unwrap().get(b"Parent").unwrap().as_reference().unwrap();
        for &leaf in &leaves[..2] {
            doc.get_object_mut(leaf).unwrap().as_dict_mut().unwrap().remove(b"MediaBox");
        }
        doc.get_object_mut(mid)
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("MediaBox", Object::Array(vec![0.into(), 0.into(), 300.into(), 400.into()]));
        let input = tmp("rearrange-blank-in.pdf");
        let out = tmp("rearrange-blank-out.pdf");
        doc.save(&input).unwrap();

        rearrange_pages(
            &input,
            &out,
            &[
                PageSlot::Original { page: 4, rotation: 0 },
                PageSlot::Blank { width: 200.0, height: 100.0, rotation: 0 },
                PageSlot::Original { page: 1, rotation: 0 },
            ],
        )
        .unwrap();

        let saved = Document::load(&out).unwrap();
        let pages = saved.get_pages();
        assert_eq!(pages.len(), 3);
        let media = |n: u32| -> Vec<f32> {
            let dict = saved.get_object(pages[&n]).unwrap().as_dict().unwrap();
            dict.get(b"MediaBox").unwrap().as_array().unwrap().iter().map(|o| o.as_float().unwrap()).collect()
        };
        assert_eq!(media(1), vec![0.0, 0.0, 612.0, 792.0]);
        assert_eq!(media(2), vec![0.0, 0.0, 200.0, 100.0]);
        assert_eq!(media(3), vec![0.0, 0.0, 300.0, 400.0], "page 1 keeps the box it inherited");

        for p in [input, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn rearrange_imports_pages_from_another_pdf() {
        let (mut doc, _) = build_nested_pdf(1, 1);
        let input = tmp("rearrange-import-in.pdf");
        let out = tmp("rearrange-import-out.pdf");
        doc.save(&input).unwrap();
        let other = fixture("objstm-indirect-length.pdf");
        let other_text = page_order(&other);

        rearrange_pages(
            &input,
            &out,
            &[
                PageSlot::Imported { path: other.clone(), page: 2, rotation: 0 },
                PageSlot::Original { page: 1, rotation: 0 },
                PageSlot::Imported { path: other.clone(), page: 1, rotation: 180 },
            ],
        )
        .unwrap();
        crate::test_util::assert_lengths_consistent(&out);

        let after = page_order(&out);
        assert_eq!(after.len(), 3);
        assert_eq!(after[0], other_text[1]);
        assert_eq!(after[2], other_text[0]);

        let again = tmp("rearrange-import-again.pdf");
        rearrange_pages(&out, &again, &[PageSlot::Original { page: 3, rotation: 0 }]).unwrap();
        assert_eq!(page_order(&again), vec![other_text[0].clone()]);

        for p in [input, out, again] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn rearrange_rejects_empty_and_duplicate_lists() {
        let (mut doc, _) = build_nested_pdf(2, 1);
        let input = tmp("rearrange-bad-in.pdf");
        let out = tmp("rearrange-bad-out.pdf");
        doc.save(&input).unwrap();
        assert!(rearrange_pages(&input, &out, &[]).is_err());
        let dup = vec![PageSlot::Original { page: 1, rotation: 0 }, PageSlot::Original { page: 1, rotation: 0 }];
        assert!(rearrange_pages(&input, &out, &dup).unwrap_err().code == ErrorCode::InvalidPages);
        std::fs::remove_file(input).ok();
    }

    #[test]
    fn split_pdf_produces_one_file_per_range() {
        let (mut doc, _) = build_nested_pdf(5, 2);
        let dir = std::env::temp_dir().join(format!("ezreader-split-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folder = GrantedFolder::for_tests(&dir);
        let input = GrantedFile::for_tests(dir.join("in.pdf"));
        doc.save(&input).unwrap();

        let ranges =
            vec![SplitRange { start: 1, end: 3 }, SplitRange { start: 4, end: 4 }, SplitRange { start: 5, end: 10 }];
        let created = split_pdf(&input, &folder, "doc", &ranges).unwrap();

        assert_eq!(created.len(), 3);
        assert!(created[0].ends_with("doc-pages-1-3.pdf"));
        assert!(created[1].ends_with("doc-page-4.pdf"));
        assert!(created[2].ends_with("doc-pages-5-10.pdf"));

        let counts: Vec<usize> = created.iter().map(|p| Document::load(p).unwrap().get_pages().len()).collect();
        assert_eq!(counts, vec![3, 1, 6]);

        let created2 = split_pdf(&input, &folder, "doc", &[SplitRange { start: 1, end: 3 }]).unwrap();
        assert!(created2[0].ends_with("doc-pages-1-3-2.pdf"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn split_pdf_rejects_out_of_range() {
        let (mut doc, _) = build_nested_pdf(3, 1);
        let dir = std::env::temp_dir().join(format!("ezreader-split-oob-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folder = GrantedFolder::for_tests(&dir);
        let input = GrantedFile::for_tests(dir.join("in.pdf"));
        doc.save(&input).unwrap();

        let err = split_pdf(&input, &folder, "doc", &[SplitRange { start: 1, end: 99 }]).unwrap_err();
        assert_eq!(err.code, ErrorCode::InvalidPages, "got: {err}");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_pages_across_intermediates() {
        let (mut doc, _) = build_nested_pdf(5, 4);
        assert_eq!(doc.get_pages().len(), 20);

        let input = GrantedFile::for_tests(std::env::temp_dir().join("ezreader-test-cross-in.pdf"));
        let output = GrantedFile::for_tests(std::env::temp_dir().join("ezreader-test-cross-out.pdf"));
        doc.save(&input).unwrap();

        let ops: Vec<PageOperation> =
            (1..=20).map(|p| PageOperation { page: p, rotation: 0, delete: matches!(p, 5..=7) }).collect();

        modify_pages(&input, &output, ops).unwrap();

        let saved = Document::load(&output).unwrap();
        assert_eq!(saved.get_pages().len(), 17);

        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&output);
    }

    fn marked_pdf(path: &GrantedFile) {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for n in 1..=3 {
            let content = doc.add_object(Stream::new(
                dictionary! {},
                format!("BT /F1 12 Tf 72 720 Td (CONTENT-MARKER-{n}) Tj ET").into_bytes(),
            ));
            let annot = doc.add_object(dictionary! {
                "Type" => "Annot",
                "Subtype" => "Text",
                "Rect" => vec![0.into(), 0.into(), 10.into(), 10.into()],
                "Contents" => Object::string_literal(format!("ANNOT-MARKER-{n}")),
            });
            kids.push(Object::Reference(doc.add_object(dictionary! {
                "Type" => "Page",
                "Parent" => pages_id,
                "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
                "Contents" => content,
                "Annots" => vec![Object::Reference(annot)],
            })));
        }
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Kids" => kids, "Count" => 3,
            }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        let mut file = std::fs::File::create(path).unwrap();
        doc.save_modern(&mut file).unwrap();
    }

    fn recoverable_bytes(path: &GrantedFile) -> Vec<u8> {
        let mut all = std::fs::read(path).unwrap();
        let doc = Document::load(path).unwrap();
        for obj in doc.objects.values() {
            if let Ok(stream) = obj.as_stream() {
                all.extend(stream.decompressed_content().unwrap_or_else(|_| stream.content.clone()));
            }
        }
        all
    }

    fn contains(hay: &[u8], needle: &str) -> bool {
        hay.windows(needle.len()).any(|w| w == needle.as_bytes())
    }

    fn assert_only_pages(path: &GrantedFile, kept: &[u32]) {
        let bytes = recoverable_bytes(path);
        for n in 1..=3 {
            let wanted = kept.contains(&n);
            for marker in [format!("CONTENT-MARKER-{n}"), format!("ANNOT-MARKER-{n}")] {
                assert_eq!(contains(&bytes, &marker), wanted, "{marker} in {}", path.display());
            }
        }
        assert_eq!(Document::load(path).unwrap().get_pages().len(), kept.len());
    }

    #[test]
    fn extracting_pages_removes_every_trace_of_the_others() {
        let input = tmp("marked-extract-in.pdf");
        let out = tmp("marked-extract-out.pdf");
        marked_pdf(&input);
        extract_pages(&input, &out, &HashSet::from([2])).unwrap();
        assert_only_pages(&out, &[2]);
        for p in [input, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn extracting_pages_renumbers_their_annotations() {
        let plain = tmp("extract-plain.pdf");
        let annotated = tmp("extract-annotated.pdf");
        let out = tmp("extract-annotated-out.pdf");
        marked_pdf(&plain);
        save_annotated(&plain, &annotated, vec![rect(1, 10.0), rect(2, 20.0), rect(3, 30.0)], vec![]).unwrap();
        let before = page_order(&annotated);

        extract_pages(&annotated, &out, &HashSet::from([3, 1, 99])).unwrap();
        crate::test_util::assert_lengths_consistent(&out);
        assert_eq!(page_order(&out), vec![before[0].clone(), before[2].clone()]);
        let mut pages: Vec<u32> = read_annotations(&out).unwrap().iter().map(|a| a.page()).collect();
        pages.sort();
        assert_eq!(pages, vec![1, 2], "page 3's annotation is now on page 2, page 2's is gone");

        for p in [plain, annotated, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn extracting_across_intermediates_keeps_the_chosen_pages() {
        let (mut doc, _) = build_nested_pdf(3, 2);
        let input = tmp("extract-nested-in.pdf");
        let out = tmp("extract-nested-out.pdf");
        doc.save(&input).unwrap();
        extract_pages(&input, &out, &HashSet::from([2, 5])).unwrap();
        crate::test_util::assert_lengths_consistent(&out);
        assert_eq!(Document::load(&out).unwrap().get_pages().len(), 2);
        for p in [input, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn deleting_pages_removes_every_trace_of_them() {
        let input = tmp("marked-delete-in.pdf");
        let out = tmp("marked-delete-out.pdf");
        marked_pdf(&input);
        modify_pages(&input, &out, vec![PageOperation { page: 1, rotation: 0, delete: true }]).unwrap();
        assert_only_pages(&out, &[2, 3]);
        for p in [input, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn splitting_removes_every_trace_of_the_other_ranges() {
        let dir = std::env::temp_dir().join(format!("ezreader-split-marked-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let input = GrantedFile::for_tests(dir.join("in.pdf"));
        marked_pdf(&input);
        let created = split_pdf(
            &input,
            &GrantedFolder::for_tests(&dir),
            "doc",
            &[SplitRange { start: 1, end: 1 }, SplitRange { start: 2, end: 3 }],
        )
        .unwrap();
        assert_only_pages(&GrantedFile::for_tests(&created[0]), &[1]);
        assert_only_pages(&GrantedFile::for_tests(&created[1]), &[2, 3]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn flattened_export_keeps_the_drawing_but_nothing_editable() {
        let annotated = tmp("flat-in.pdf");
        let out = tmp("flat-out.pdf");
        save_annotated(&fixture("objstm-indirect-length.pdf"), &annotated, vec![rect(1, 200.0)], vec![]).unwrap();
        assert_eq!(read_annotations(&annotated).unwrap().len(), 1);

        export_flattened_pages(&annotated, &out, &HashSet::from([1])).unwrap();
        crate::test_util::assert_lengths_consistent(&out);
        assert!(read_annotations(&out).unwrap().is_empty(), "nothing to edit after reopening");
        let doc = Document::load(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 1);
        assert!(doc.extract_text(&[1]).unwrap().contains("Page 1"));
        let content = String::from_utf8_lossy(&doc.get_page_content(doc.get_pages()[&1])).into_owned();
        assert!(content.contains("EzFlat0 Do"), "the flattened appearance is drawn: {content}");
        let page_dict = doc.get_dictionary(doc.get_pages()[&1]).unwrap();
        assert!(page_dict.get(b"Annots").is_err(), "no editable /Annots remain after flattening");
        for p in [annotated, out] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn extracting_from_an_object_stream_pdf_keeps_text_and_drops_the_rest() {
        let out = tmp("objstm-extract-out.pdf");
        let input = fixture("objstm-indirect-length.pdf");
        let src = Document::load(&input).unwrap();
        let dropped: Vec<Vec<u8>> = src
            .get_page_contents(src.get_pages()[&2])
            .into_iter()
            .map(|id| src.get_object(id).unwrap().as_stream().unwrap().content.clone())
            .collect();

        extract_pages(&input, &out, &HashSet::from([1])).unwrap();
        crate::test_util::assert_lengths_consistent(&out);

        let doc = Document::load(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 1);
        assert!(doc.extract_text(&[1]).unwrap().contains("Page 1"));
        let raw = std::fs::read(&out).unwrap();
        for content in dropped {
            assert!(!raw.windows(content.len()).any(|w| w == content.as_slice()), "page 2 content survived");
        }
        std::fs::remove_file(out).ok();
    }

    fn black_jpeg(page: u32) -> page_picture::PagePicture {
        use base64::Engine;
        let img = image::RgbImage::from_pixel(20, 30, image::Rgb([0, 0, 0]));
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Jpeg)
            .unwrap();
        page_picture::PagePicture {
            page,
            jpeg_base64: base64::engine::general_purpose::STANDARD.encode(buf),
            width_px: 20,
            height_px: 30,
            view: [0.0, 0.0, 612.0, 792.0],
        }
    }

    #[test]
    fn redact_keeps_every_page() {
        let input = fixture("objstm-indirect-length.pdf");
        let out = tmp("redact-command.pdf");
        let fallback = redact_pages(&input, &out, &[black_jpeg(1)], &[], &[]).unwrap();
        assert!(fallback.is_empty());
        assert_eq!(Document::load(&out).unwrap().get_pages().len(), 2);
        let _ = std::fs::remove_file(out);
    }

    #[test]
    fn redact_asks_for_a_picture_when_the_font_has_no_widths_and_keeps_other_pages() {
        let input = fixture("objstm-indirect-length.pdf");
        let out = tmp("vector-redact-command.pdf");
        let mark = redact_stream::RedactMark {
            page: 1,
            x: 0.0,
            y: 0.0,
            width: 300.0,
            height: 800.0,
            shape: Some("rect".into()),
            points: None,
            text: Some("Page 1".into()),
        };
        let fallback = redact_pages(&input, &out, &[], std::slice::from_ref(&mark), &[]).unwrap();
        assert_eq!(fallback, vec![1]);
        assert!(!out.exists(), "nothing is written before the picture is ready");
        let fallback = redact_pages(&input, &out, &[black_jpeg(1)], &[mark], &[]).unwrap();
        assert!(fallback.is_empty());
        let doc = Document::load(&out).unwrap();
        assert_eq!(doc.get_pages().len(), 2);
        assert!(!doc.extract_text(&[1]).unwrap_or_default().contains("Page 1"));
        assert!(doc.extract_text(&[2]).unwrap().contains("Page 2"));
        let _ = std::fs::remove_file(out);
    }

    fn invoice_with_hidden_copies() -> GrantedFile {
        let mut doc = Document::with_version("1.7");
        let font = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica", "FirstChar" => 32,
            "Widths" => (32..=126).map(|_| Object::Integer(500)).collect::<Vec<_>>(),
        });
        let fonts = doc.add_object(dictionary! { "F1" => font, "EF" => font });
        let secret = |doc: &mut Document, kind: &str| {
            let file =
                Stream::new(dictionary! { "Type" => "EmbeddedFile" }, b"<BuyerName>Alice Smith</BuyerName>".to_vec());
            let file = doc.add_object(file);
            doc.add_object(dictionary! {
                "Type" => "Filespec", "F" => Object::string_literal(format!("alice-{kind}.xml")),
                "EF" => dictionary! { "F" => file },
            })
        };
        let listed = secret(&mut doc, "listed");
        let pinned = secret(&mut doc, "pinned");
        let on_page = secret(&mut doc, "page");
        let pin = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "FileAttachment", "FS" => pinned,
            "Rect" => vec![500.into(), 20.into(), 520.into(), 40.into()],
        });
        let link = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Link", "Rect" => vec![500.into(), 60.into(), 520.into(), 80.into()],
        });
        let content = doc.add_object(Stream::new(
            dictionary! {},
            b"BT /F1 10 Tf 100 500 Td (Dear Alice Smith hello) Tj ET".to_vec(),
        ));
        let pages = doc.new_object_id();
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages, "Contents" => content, "AF" => vec![on_page.into()],
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => dictionary! { "Font" => fonts },
            "Annots" => vec![pin.into(), link.into()],
        });
        doc.objects.insert(
            pages,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }),
        );
        let datasets = doc.add_object(Stream::new(dictionary! {}, b"<name>Alice Smith</name>".to_vec()));
        let root = doc.add_object(dictionary! {
            "Type" => "Catalog", "Pages" => pages, "AF" => vec![listed.into()],
            "Names" => dictionary! { "EmbeddedFiles" => dictionary! { "Names" => vec![Object::string_literal("alice.xml"), listed.into()] } },
            "AcroForm" => dictionary! { "Fields" => Vec::<Object>::new(), "XFA" => vec![Object::string_literal("datasets"), datasets.into()] },
        });
        doc.trailer.set("Root", root);
        let path = tmp("redact-hidden-copies-in.pdf");
        doc.save(&path).unwrap();
        path
    }

    fn holds(path: &GrantedFile, words: &str) -> bool {
        let doc = Document::load(path).unwrap();
        let all: String = doc
            .objects
            .values()
            .map(|o| match o {
                Object::Stream(s) => String::from_utf8_lossy(&s.get_plain_content().unwrap_or_default()).into_owned(),
                other => format!("{other:?}"),
            })
            .collect();
        all.to_lowercase().contains(&words.to_lowercase())
    }

    #[test]
    fn redaction_removes_the_copies_hidden_in_attached_files_and_form_data() {
        let input = invoice_with_hidden_copies();
        assert!(holds(&input, "Alice Smith"));
        let mark = redact_stream::RedactMark {
            page: 1,
            x: 124.0,
            y: 496.0,
            width: 56.0,
            height: 14.0,
            shape: Some("rect".into()),
            points: None,
            text: Some("Alice Smith".into()),
        };
        for pages in [vec![], vec![black_jpeg(1)]] {
            let out = tmp("redact-hidden-copies-out.pdf");
            let fallback = redact_pages(&input, &out, &pages, std::slice::from_ref(&mark), &[]).unwrap();
            assert!(fallback.is_empty());
            assert!(!holds(&out, "alice"), "a copy of the hidden words stayed in the file");
            let doc = Document::load(&out).unwrap();
            assert_eq!(doc.get_pages().len(), 1);
            if pages.is_empty() {
                assert!(doc.extract_text(&[1]).unwrap().contains("Dear"));
                assert_eq!(doc.get_page_annotations(doc.get_pages()[&1]).unwrap().len(), 1, "the link stays");
                let fonts = doc.get_page_fonts(doc.get_pages()[&1]).unwrap();
                assert!(fonts.contains_key(b"EF".as_slice()), "a font may be called EF");
            }
            let _ = std::fs::remove_file(out);
        }
        let _ = std::fs::remove_file(input);
    }

    #[test]
    fn straighten_keeps_every_page() {
        let input = fixture("objstm-indirect-length.pdf");
        let out = tmp("straighten-command.pdf");
        let page = straighten::StraightenedPage {
            picture: black_jpeg(2),
            map: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
            text: vec![],
        };
        straighten_pages(&input, &out, &[page]).unwrap();
        assert_eq!(Document::load(&out).unwrap().get_pages().len(), 2);
        let _ = std::fs::remove_file(out);
    }

    #[test]
    fn engine_reports_a_missing_file() {
        let missing = tmp("does-not-exist.pdf");
        let out = tmp("never-written.pdf");
        assert!(redact_pages(&missing, &out, &[], &[], &[]).is_err());
        assert!(straighten_pages(&missing, &out, &[]).is_err());
        assert!(!out.exists());
    }

    fn pdf_with_pages(n: u32) -> Document {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let mut kids = Vec::new();
        for _ in 0..n {
            let mut page = Dictionary::new();
            page.set("Type", Object::Name(b"Page".to_vec()));
            page.set("Parent", Object::Reference(pages_id));
            page.set("MediaBox", Object::Array(vec![0.into(), 0.into(), 400.into(), 600.into()]));
            kids.push(Object::Reference(doc.add_object(page)));
        }
        let mut pages = Dictionary::new();
        pages.set("Type", Object::Name(b"Pages".to_vec()));
        pages.set("Kids", Object::Array(kids));
        pages.set("Count", Object::Integer(n as i64));
        doc.objects.insert(pages_id, Object::Dictionary(pages));
        let mut catalog = Dictionary::new();
        catalog.set("Type", Object::Name(b"Catalog".to_vec()));
        catalog.set("Pages", Object::Reference(pages_id));
        let catalog_id = doc.add_object(catalog);
        doc.trailer.set("Root", Object::Reference(catalog_id));
        doc
    }

    fn outline_titles(doc: &Document, first: ObjectId) -> Vec<(String, Vec<String>)> {
        let mut out = Vec::new();
        let mut cur = Some(first);
        while let Some(id) = cur {
            let d = doc.get_dictionary(id).unwrap();
            let title = String::from_utf8_lossy(d.get(b"Title").unwrap().as_str().unwrap()).into_owned();
            let mut kids = Vec::new();
            let mut child = d.get(b"First").ok().and_then(|o| o.as_reference().ok());
            while let Some(cid) = child {
                let cd = doc.get_dictionary(cid).unwrap();
                kids.push(String::from_utf8_lossy(cd.get(b"Title").unwrap().as_str().unwrap()).into_owned());
                child = cd.get(b"Next").ok().and_then(|o| o.as_reference().ok());
            }
            out.push((title, kids));
            cur = d.get(b"Next").ok().and_then(|o| o.as_reference().ok());
        }
        out
    }

    #[test]
    fn nests_bookmarks_by_depth() {
        let mut doc = pdf_with_pages(5);
        let marks = vec![
            Bookmark { title: "Part 1".into(), page: 1, depth: 0 },
            Bookmark { title: "Ch 1".into(), page: 2, depth: 1 },
            Bookmark { title: "Ch 2".into(), page: 3, depth: 1 },
            Bookmark { title: "Part 2".into(), page: 4, depth: 0 },
        ];
        add_outline(&mut doc, &marks).unwrap();
        let root_id = doc.catalog().unwrap().get(b"Outlines").unwrap().as_reference().unwrap();
        let root = doc.get_dictionary(root_id).unwrap();
        assert_eq!(root.get(b"Count").unwrap().as_i64().unwrap(), 2);
        let first = root.get(b"First").unwrap().as_reference().unwrap();
        assert_eq!(
            outline_titles(&doc, first),
            vec![("Part 1".into(), vec!["Ch 1".into(), "Ch 2".into()]), ("Part 2".into(), vec![])]
        );
    }

    #[test]
    fn skips_bookmarks_past_the_last_page() {
        let mut doc = pdf_with_pages(2);
        let marks = vec![Bookmark { title: "Gone".into(), page: 9, depth: 0 }];
        add_outline(&mut doc, &marks).unwrap();
        assert!(doc.catalog().unwrap().get(b"Outlines").is_err());
    }

    #[test]
    fn leaves_out_empty_fields_and_encodes_accents() {
        let mut doc = pdf_with_pages(1);
        set_info(&mut doc, "", "Zoé");
        let info = doc.get_dictionary(doc.trailer.get(b"Info").unwrap().as_reference().unwrap()).unwrap();
        assert!(info.get(b"Title").is_err());
        let author = info.get(b"Author").unwrap().as_str().unwrap();
        assert_eq!(&author[..2], &[0xfe, 0xff]);
        assert_eq!(author.len(), 2 + 2 * "Zoé".encode_utf16().count());
        assert!(matches!(text_string("plain"), Object::String(_, StringFormat::Literal)));
    }

    #[test]
    fn plans_bookmarks_across_chapters_and_intra_chapter_headings() {
        let pages = vec!["Premier\nIl était une fois".into(), "texte".into(), "LA FORÊT\nprofonde. Le chemin".into()];
        assert_eq!(find_heading_page(&pages, "La forêt profonde", 0), Some(2));
        assert_eq!(find_heading_page(&pages, "La fore\u{0302}t profonde", 0), Some(2));
        assert_eq!(find_heading_page(&pages, "La forêt profonde", 3), None);
        assert_eq!(find_heading_page(&pages, "ab", 0), None);

        let spine = vec!["c0.xhtml".into(), "c1.xhtml".into(), "c2.xhtml".into()];
        let toc = vec![
            BookTocEntry { label: "Premier".into(), path: "c0.xhtml".into(), fragment: String::new(), depth: 0 },
            BookTocEntry {
                label: "La forêt profonde".into(),
                path: "c0.xhtml".into(),
                fragment: "s2".into(),
                depth: 1,
            },
            BookTocEntry { label: "Introuvable".into(), path: "c0.xhtml".into(), fragment: "s3".into(), depth: 1 },
            BookTocEntry { label: "Dernier".into(), path: "c2.xhtml".into(), fragment: String::new(), depth: 0 },
        ];
        let marks = plan_bookmarks(&spine, &toc, &[1, 4, 9], |ch| if ch == 0 { &pages } else { &[] });
        assert_eq!(
            marks,
            vec![
                Bookmark { title: "Premier".into(), page: 1, depth: 0 },
                Bookmark { title: "La forêt profonde".into(), page: 3, depth: 1 },
                Bookmark { title: "Introuvable".into(), page: 3, depth: 1 },
                Bookmark { title: "Dernier".into(), page: 9, depth: 0 },
            ]
        );
    }
}
