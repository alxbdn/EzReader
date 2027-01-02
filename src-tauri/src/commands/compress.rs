use crate::error::{CmdResult, ErrorCode, PdfError};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use lopdf::Document;
use serde::Serialize;
use tauri::Emitter;

use crate::fsutil;
use crate::grants::{GrantedFile, RequestedPath};
use crate::pdf::compress::{self, ImageSettings, BALANCED, LADDER, MAXIMUM};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressResult {
    pub original_bytes: u64,
    pub compressed_bytes: u64,
    pub reached_target: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompressEstimate {
    pub original_bytes: u64,
    pub lossless_bytes: u64,
    pub balanced_bytes: u64,
    pub maximum_bytes: u64,
}

pub fn cancelled() -> PdfError {
    PdfError::new(ErrorCode::Cancelled, "cancelled")
}

pub struct Job<'a> {
    pub cancel: &'a AtomicBool,
    pub progress: &'a dyn Fn(f64),
}

static NEVER_CANCELLED: AtomicBool = AtomicBool::new(false);

impl Job<'static> {
    pub fn silent() -> Self {
        Job { cancel: &NEVER_CANCELLED, progress: &|_| {} }
    }
}

impl Job<'_> {
    fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }
}

pub(crate) fn compress_to_bytes(
    doc: &Document,
    images: Option<ImageSettings>,
    job: &Job,
    span: (f64, f64),
) -> CmdResult<Vec<u8>> {
    if job.cancelled() {
        return Err(cancelled());
    }
    let mut doc = doc.clone();
    let page_count = doc.get_pages().len();
    let (from, to) = span;
    if let Some(settings) = images {
        let mut on_image = |done: usize, total: usize| {
            (job.progress)(from + (to - from) * 0.9 * done as f64 / total.max(1) as f64);
            !job.cancelled()
        };
        compress::compress_images(&mut doc, settings, &mut on_image).map_err(|_| cancelled())?;
    }
    if job.cancelled() {
        return Err(cancelled());
    }
    compress::compress_streams(&mut doc);
    compress::strip_metadata(&mut doc);
    compress::prune_dead_objects(&mut doc);

    let pages_after = doc.get_pages().len();
    if page_count == 0 || pages_after != page_count {
        return Err(PdfError::new(
            ErrorCode::PageCountChanged,
            format!("Compression aborted: page count changed ({page_count} → {pages_after})"),
        ));
    }
    let mut out = Vec::new();
    doc.save_to(&mut out).map_err(|e| e.to_string())?;
    (job.progress)(to);
    Ok(out)
}

pub fn compress_file(
    input_path: &GrantedFile,
    output_path: &GrantedFile,
    level: &str,
    target_bytes: Option<u64>,
    job: &Job,
) -> CmdResult<CompressResult> {
    let original_bytes = std::fs::metadata(input_path).map_err(|e| e.to_string())?.len();
    let doc = Document::load(input_path).map_err(|e| e.to_string())?;
    (job.progress)(0.0);

    let (bytes, reached_target) = match level {
        "lossless" => (compress_to_bytes(&doc, None, job, (0.0, 1.0))?, true),
        "balanced" => (compress_to_bytes(&doc, Some(BALANCED), job, (0.0, 1.0))?, true),
        "maximum" => (compress_to_bytes(&doc, Some(MAXIMUM), job, (0.0, 1.0))?, true),
        "target" => {
            let target = target_bytes.ok_or("No target size given")?;
            let steps = (LADDER.len() + 1) as f64;
            let span = |i: usize| (i as f64 / steps, (i + 1) as f64 / steps);
            let mut smallest = compress_to_bytes(&doc, None, job, span(0))?;
            let mut found = smallest.len() as u64 <= target;
            if !found {
                for (i, settings) in LADDER.into_iter().enumerate() {
                    let bytes = compress_to_bytes(&doc, Some(settings), job, span(i + 1))?;
                    let fits = bytes.len() as u64 <= target;
                    if fits || bytes.len() < smallest.len() {
                        smallest = bytes;
                    }
                    if fits {
                        found = true;
                        break;
                    }
                }
            }
            (smallest, found)
        }
        other => return Err(PdfError::from(format!("Unknown compression level: {other}"))),
    };
    if job.cancelled() {
        return Err(cancelled());
    }
    (job.progress)(1.0);

    fsutil::write_atomic(output_path, |tmp| std::fs::write(tmp, &bytes).map_err(|e| e.to_string()))?;
    Ok(CompressResult { original_bytes, compressed_bytes: bytes.len() as u64, reached_target })
}

pub fn estimate_file(input_path: &GrantedFile) -> CmdResult<CompressEstimate> {
    let original_bytes = std::fs::metadata(input_path).map_err(|e| e.to_string())?.len();
    let doc = Document::load(input_path).map_err(|e| e.to_string())?;
    let job = Job::silent();
    let all = (0.0, 1.0);
    Ok(CompressEstimate {
        original_bytes,
        lossless_bytes: compress_to_bytes(&doc, None, &job, all)?.len() as u64,
        balanced_bytes: compress_to_bytes(&doc, Some(BALANCED), &job, all)?.len() as u64,
        maximum_bytes: compress_to_bytes(&doc, Some(MAXIMUM), &job, all)?.len() as u64,
    })
}

#[derive(Default)]
pub struct CompressCancel(pub Arc<AtomicBool>);

pub const PROGRESS_EVENT: &str = "compress-progress";

async fn compress_in_background(
    cancel: Arc<AtomicBool>,
    notify: impl Fn(f64) + Send + 'static,
    (input_path, output_path): (RequestedPath, RequestedPath),
    level: String,
    target_bytes: Option<u64>,
) -> CmdResult<CompressResult> {
    let (input, output) = (input_path.file()?, output_path.file()?);
    cancel.store(false, Ordering::Relaxed);
    tauri::async_runtime::spawn_blocking(move || {
        let last = std::sync::Mutex::new(-1i64);
        let progress = |share: f64| {
            let pct = (share.clamp(0.0, 1.0) * 100.0).floor() as i64;
            let mut last = last.lock().unwrap_or_else(|e| e.into_inner());
            if pct != *last {
                *last = pct;
                notify(share);
            }
        };
        let job = Job { cancel: &cancel, progress: &progress };
        compress_file(&input, &output, &level, target_bytes, &job)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn compress_pdf(
    app: tauri::AppHandle,
    cancel: tauri::State<'_, CompressCancel>,
    input_path: RequestedPath,
    output_path: RequestedPath,
    level: String,
    target_bytes: Option<u64>,
) -> CmdResult<CompressResult> {
    let notify = move |share: f64| {
        let _ = app.emit(PROGRESS_EVENT, share);
    };
    compress_in_background(cancel.0.clone(), notify, (input_path, output_path), level, target_bytes).await
}

#[tauri::command]
pub fn cancel_compression(cancel: tauri::State<'_, CompressCancel>) {
    cancel.0.store(true, Ordering::Relaxed);
}

#[tauri::command]
pub async fn estimate_compression(input_path: RequestedPath) -> CmdResult<CompressEstimate> {
    let input = input_path.file()?;
    tauri::async_runtime::spawn_blocking(move || estimate_file(&input)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    use crate::test_util::{
        assert_lengths_consistent, assert_refused, granted_fixture as fixture, granted_tmp as tmp, not_granted,
        requested,
    };

    #[test]
    fn compress_keeps_pages_and_stream_lengths_on_object_stream_pdf() {
        for level in ["lossless", "balanced", "maximum"] {
            let out = tmp(&format!("compressed-{level}.pdf"));
            compress_file(&fixture("objstm-indirect-length.pdf"), &out, level, None, &Job::silent()).unwrap();
            assert_lengths_consistent(&out);

            let doc = Document::load(&out).unwrap();
            assert_eq!(doc.get_pages().len(), 2);
            let text = doc.extract_text(&[1]).unwrap();
            assert!(text.contains("Page 1"), "got {text:?}");
            std::fs::remove_file(&out).ok();
        }
    }

    #[test]
    fn pictures_are_scaled_down_and_target_size_is_met() {
        use lopdf::{dictionary, Object, Stream};
        let mut doc = Document::with_version("1.7");
        let (w, h) = (1200u32, 1650u32);
        let mut px = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                px.extend_from_slice(&[(x % 256) as u8, (y % 256) as u8, ((x * y) % 251) as u8]);
            }
        }
        let mut img = Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "Width" => w as i64, "Height" => h as i64,
                "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8,
            },
            px,
        );
        img.compress().unwrap();
        let img_id = doc.add_object(img);
        let content = doc.add_object(Stream::new(dictionary! {}, b"q 595 0 0 842 0 0 cm /Im0 Do Q".to_vec()));
        let pages_id = doc.new_object_id();
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => content, "Resources" => dictionary! { "XObject" => dictionary! { "Im0" => img_id } },
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let input = tmp("big-picture.pdf");
        doc.save(&input).unwrap();

        let est = estimate_file(&input).unwrap();
        assert!(
            est.maximum_bytes < est.balanced_bytes && est.balanced_bytes < est.lossless_bytes,
            "{} {} {}",
            est.lossless_bytes,
            est.balanced_bytes,
            est.maximum_bytes
        );

        let out = tmp("big-picture-max.pdf");
        compress_file(&input, &out, "maximum", None, &Job::silent()).unwrap();
        let small = Document::load(&out).unwrap();
        let pic = small
            .objects
            .values()
            .find_map(|o| match o {
                Object::Stream(s)
                    if s.dict.get(b"Subtype").ok().and_then(|n| n.as_name().ok()) == Some(b"Image".as_slice()) =>
                {
                    Some(s.clone())
                }
                _ => None,
            })
            .unwrap();
        assert_eq!(pic.dict.get(b"Height").unwrap().as_i64().unwrap(), 1123);
        assert_eq!(pic.dict.get(b"Filter").unwrap().as_name().unwrap(), b"DCTDecode");

        let target = tmp("big-picture-target.pdf");
        let r = compress_file(&input, &target, "target", Some(est.balanced_bytes + 1), &Job::silent()).unwrap();
        assert!(r.reached_target && r.compressed_bytes <= est.balanced_bytes + 1);

        let seen = std::sync::Mutex::new(Vec::new());
        let record = |p: f64| seen.lock().unwrap().push(p);
        let flag = AtomicBool::new(false);
        let watched = tmp("big-picture-watched.pdf");
        compress_file(&input, &watched, "balanced", None, &Job { cancel: &flag, progress: &record }).unwrap();
        let seen = seen.into_inner().unwrap();
        assert!(seen.windows(2).all(|w| w[0] <= w[1]), "progress goes up: {seen:?}");
        assert_eq!(seen.last(), Some(&1.0));

        flag.store(true, Ordering::Relaxed);
        let stopped = tmp("big-picture-cancelled.pdf");
        let err =
            compress_file(&input, &stopped, "target", Some(1), &Job { cancel: &flag, progress: &|_| {} }).unwrap_err();
        assert_eq!(err.code, ErrorCode::Cancelled);
        assert!(!stopped.exists());

        for p in [input, out, target, watched] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn form_fields_survive_every_level() {
        use lopdf::{dictionary, Object, Stream};
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let page_id = doc.new_object_id();
        let ap = doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 100.into(), 20.into()] }, b"0 0 100 20 re S".to_vec()));
        let field = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx", "T" => Object::string_literal("name"),
            "Rect" => vec![50.into(), 700.into(), 150.into(), 720.into()], "P" => page_id,
            "AP" => dictionary! { "N" => ap },
        });
        let content = doc.add_object(Stream::new(dictionary! {}, b"BT /F1 12 Tf 50 750 Td (Name) Tj ET".to_vec()));
        doc.objects.insert(
            page_id,
            Object::Dictionary(dictionary! {
                "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
                "Contents" => content, "Annots" => vec![field.into()],
            }),
        );
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1 }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id, "AcroForm" => dictionary! { "Fields" => vec![field.into()] } });
        doc.trailer.set("Root", catalog);
        let input = tmp("form.pdf");
        doc.save(&input).unwrap();

        for level in ["lossless", "balanced", "maximum"] {
            let out = tmp(&format!("form-{level}.pdf"));
            compress_file(&input, &out, level, None, &Job::silent()).unwrap();
            let doc = Document::load(&out).unwrap();
            let catalog = doc.catalog().unwrap();
            let fields = catalog
                .get(b"AcroForm")
                .and_then(|a| doc.dereference(a))
                .unwrap()
                .1
                .as_dict()
                .unwrap()
                .get(b"Fields")
                .unwrap()
                .as_array()
                .unwrap();
            assert_eq!(fields.len(), 1, "{level}: the field is still listed");
            let page = doc.get_dictionary(doc.get_pages()[&1]).unwrap();
            assert_eq!(
                page.get(b"Annots").unwrap().as_array().unwrap().len(),
                1,
                "{level}: the widget is still on the page"
            );
            std::fs::remove_file(out).ok();
        }
        std::fs::remove_file(input).ok();
    }

    #[test]
    fn estimate_command_matches_the_estimate() {
        let input = fixture("objstm-indirect-length.pdf");
        crate::grants::allow_file(&input.to_string_lossy());
        let direct = estimate_file(&input).unwrap();
        let via_command = tauri::async_runtime::block_on(estimate_compression(requested(&input))).unwrap();
        assert_eq!(serde_json::to_value(direct).unwrap(), serde_json::to_value(via_command).unwrap());
    }

    #[test]
    fn compression_refuses_each_path_that_was_not_granted() {
        let estimate = estimate_compression(requested(not_granted("secret.pdf")));
        assert_refused("estimate", tauri::async_runtime::block_on(estimate));

        let (granted, other) = (tmp("compress-refusal.pdf"), not_granted("other.pdf"));
        for (input, output) in [(&*granted, &*other), (&*other, &*granted)] {
            let cancel = Arc::new(AtomicBool::new(true));
            let paths = (requested(input), requested(output));
            let job = compress_in_background(cancel.clone(), |_| {}, paths, "lossless".into(), None);
            assert_refused("compress", tauri::async_runtime::block_on(job));
            assert!(cancel.load(Ordering::Relaxed), "a refused job does not restart one that is stopping");
        }
    }
}
