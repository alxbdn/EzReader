use std::path::{Path, PathBuf};
use std::time::Instant;

use lopdf::{dictionary, Document, Object, Stream};

use crate::commands::security::decrypt_pdf;
use crate::grants::GrantedFile;
use crate::pdf::document::{page_count, read_annotations, save_annotated, strip_annotation_streams};
use crate::pdf::forms::{FlatPlace, PlaceKind};
use crate::pdf::models::Annotation;
use crate::pdf::writer::FormFieldValue;
use crate::test_util::{assert_lengths_consistent, requested};

fn password() -> String {
    std::fs::read_to_string(corpus_dir().join("password.txt")).unwrap().trim().to_string()
}

const CORPUS: &[(&str, u32)] = &[
    ("damaged-xref-offsets.pdf", 4),
    ("encrypted-aes-128.pdf", 2),
    ("encrypted-aes-256.pdf", 2),
    ("encrypted-owner-only.pdf", 2),
    ("encrypted-rc4-128.pdf", 2),
    ("encrypted-rc4-40.pdf", 2),
    ("flat-form.pdf", 3),
    ("foreign-annotations.pdf", 1),
    ("form-acroform.pdf", 1),
    ("incremental-updates.pdf", 2),
    ("linearized.pdf", 4),
    ("pdf13-ghostscript.pdf", 4),
    ("pdf14-mixed-sizes-rotated.pdf", 4),
    ("pdf15-object-streams.pdf", 4),
    ("pdf20.pdf", 4),
    ("scanned-ccitt-g4.pdf", 1),
    ("scanned-form.pdf", 1),
    ("scanned-jpeg.pdf", 2),
    ("unicode-links-outlines.pdf", 3),
];

const HUGE_PAGES: u32 = 2000;

fn corpus_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests").join("corpus")
}

fn out_dir(test: &str) -> PathBuf {
    let dir = match std::env::var_os("EZREADER_CORPUS_OUT") {
        Some(d) => PathBuf::from(d),
        None => std::env::temp_dir().join(format!("ezreader-corpus-{}", std::process::id())),
    }
    .join(test);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn granted(path: &Path) -> GrantedFile {
    GrantedFile::for_tests(path)
}

fn annotations(page: u32) -> Vec<Annotation> {
    let json = serde_json::json!([
        { "kind": "rect", "page": page, "x": 60, "y": 80, "width": 120, "height": 60,
          "color": { "r": 229, "g": 57, "b": 53 }, "strokeWidth": 2 },
        { "kind": "ink", "page": page, "x": 200, "y": 80, "width": 80, "height": 40,
          "points": [[200, 80], [240, 120], [280, 90]], "color": { "r": 30, "g": 30, "b": 200 }, "strokeWidth": 3 },
        { "kind": "highlight", "page": page, "x": 60, "y": 200, "width": 200, "height": 14,
          "rects": [{ "x": 60, "y": 200, "width": 200, "height": 14 }], "color": { "r": 255, "g": 235, "b": 59 }, "opacity": 0.4 },
        { "kind": "text", "page": page, "x": 60, "y": 260, "width": 220, "content": "Corpus annoté ✓",
          "color": { "r": 0, "g": 0, "b": 0 }, "fontSize": 14, "bold": false, "italic": false,
          "underline": false, "alignment": "left" },
    ]);
    serde_json::from_value(json).unwrap()
}

fn working_copy(src: &Path, out: &Path, name: &str) -> PathBuf {
    let raw = std::fs::read(src).unwrap();
    let needs_password = name.starts_with("encrypted-") && name != "encrypted-owner-only.pdf";
    if !needs_password {
        return src.to_path_buf();
    }
    assert!(raw.windows(8).any(|w| w == b"/Encrypt"), "{name} should be encrypted");
    let plain = out.join(format!("unlocked-{name}"));
    crate::grants::allow_file(&src.to_string_lossy());
    crate::grants::allow_file(&plain.to_string_lossy());
    decrypt_pdf(requested(src), requested(&plain), password())
        .unwrap_or_else(|e| panic!("{name}: cannot unlock: {e:?}"));
    plain
}

fn round_trip(name: &str, src: &Path, pages: u32, out: &Path) {
    let stem = name.trim_end_matches(".pdf");
    let input = working_copy(src, out, name);

    assert_eq!(
        page_count(&granted(&input)).unwrap_or_else(|e| panic!("{name}: cannot open: {e:?}")),
        pages,
        "{name}: page count"
    );
    if name == "foreign-annotations.pdf" {
        assert!(!read_annotations(&granted(&input)).unwrap().is_empty(), "{name}: imports foreign ISO annotations");
    } else {
        assert!(read_annotations(&granted(&input)).unwrap().is_empty(), "{name}: no EzReader annotations yet");
    }
    let display = out.join(format!("{stem}.display.pdf"));
    strip_annotation_streams(&granted(&input), &granted(&display)).unwrap();

    let mut anns = annotations(1);
    if pages > 1 {
        anns.extend(annotations(pages));
    }
    let fields = if name.starts_with("form-") {
        vec![
            FormFieldValue { name: "nom".into(), value: "Martin".into(), place: None },
            FormFieldValue { name: "accepte".into(), value: "true".into(), place: None },
            FormFieldValue { name: "pays".into(), value: "Suisse".into(), place: None },
        ]
    } else {
        vec![]
    };
    let saved = out.join(format!("{stem}.saved.pdf"));
    save_annotated(&granted(&input), &granted(&saved), anns.clone(), fields)
        .unwrap_or_else(|e| panic!("{name}: save failed: {e:?}"));
    check_saved(name, &input, &saved, pages, anns.len());

    let resaved = out.join(format!("{stem}.resaved.pdf"));
    let fewer = annotations(1);
    save_annotated(&granted(&saved), &granted(&resaved), fewer.clone(), vec![])
        .unwrap_or_else(|e| panic!("{name}: second save failed: {e:?}"));
    check_saved(name, &saved, &resaved, pages, fewer.len());
    std::fs::remove_file(display).ok();
}

fn check_saved(name: &str, before: &Path, after: &Path, pages: u32, annotation_count: usize) {
    let old = Document::load(before).unwrap();
    let new = Document::load(after).unwrap_or_else(|e| panic!("{name}: saved file does not open: {e}"));
    assert_eq!(new.get_pages().len() as u32, pages, "{name}: saved page count");
    assert_eq!(new.xref_recovery, None, "{name}: the saved file's cross-reference table needed repair");
    assert_eq!(read_annotations(&granted(after)).unwrap().len(), annotation_count, "{name}: annotations read back");
    assert_lengths_consistent(after);
    for ((n, a), (_, b)) in old.get_pages().into_iter().zip(new.get_pages()) {
        let size = |d: &Document, id| d.get_dictionary(id).ok().and_then(|p| p.get(b"MediaBox").ok().cloned());
        assert_eq!(format!("{:?}", size(&old, a)), format!("{:?}", size(&new, b)), "{name}: page {n} size");
        let preserved_annots = |d: &Document, id| {
            let list = match d.get_dictionary(id).ok().and_then(|p| p.get(b"Annots").ok()) {
                Some(Object::Array(a)) => a.as_slice(),
                Some(Object::Reference(r)) => {
                    d.get_object(*r).and_then(Object::as_array).map_or(&[][..], Vec::as_slice)
                }
                _ => &[],
            };
            list.iter()
                .filter(|entry| {
                    let dict = match entry {
                        Object::Reference(r) => d.get_dictionary(*r).ok(),
                        Object::Dictionary(dict) => Some(dict),
                        _ => None,
                    };
                    let Some(dict) = dict else { return true };
                    if dict.get(b"NM").ok().and_then(|o| o.as_str().ok()).is_some_and(|s| s.starts_with(b"EzAnnot-")) {
                        return false;
                    }
                    let subtype = dict.get(b"Subtype").and_then(Object::as_name).unwrap_or(b"");
                    !matches!(
                        subtype,
                        b"Highlight"
                            | b"Underline"
                            | b"StrikeOut"
                            | b"Square"
                            | b"Circle"
                            | b"Ink"
                            | b"Line"
                            | b"Text"
                            | b"FreeText"
                    )
                })
                .count()
        };
        assert!(preserved_annots(&new, b) >= preserved_annots(&old, a), "{name}: page {n} lost its links or widgets");
    }
    if name.starts_with("encrypted-") && name != "encrypted-owner-only.pdf" {
        assert!(new.trailer.get(b"Encrypt").is_err(), "{name}: still marked encrypted after unlocking");
    }
}

#[test]
fn every_corpus_file_opens_and_saves_without_damage() {
    let dir = corpus_dir();
    let out = out_dir("files");
    let mut on_disk: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok()?.file_name().into_string().ok())
        .filter(|n| n.ends_with(".pdf"))
        .collect();
    on_disk.sort();
    let listed: Vec<&str> = CORPUS.iter().map(|(n, _)| *n).collect();
    assert_eq!(on_disk, listed, "every corpus file needs its page count in CORPUS");

    let mut failures = Vec::new();
    for (name, pages) in CORPUS {
        let result = std::panic::catch_unwind(|| round_trip(name, &dir.join(name), *pages, &out));
        if let Err(e) = result {
            let why = e
                .downcast_ref::<String>()
                .cloned()
                .or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string()))
                .unwrap_or_default();
            failures.push(format!("{name}: {why}"));
        }
    }
    round_trip(
        "objstm-indirect-length.pdf",
        Path::new(&crate::test_util::fixture("objstm-indirect-length.pdf")),
        2,
        &out,
    );
    assert!(failures.is_empty(), "{} corpus file(s) failed:\n{}", failures.len(), failures.join("\n"));
    if std::env::var_os("EZREADER_CORPUS_OUT").is_none() {
        std::fs::remove_dir_all(&out).ok();
    }
}

fn huge_document(path: &Path) {
    let mut doc = Document::with_version("1.7");
    let pages_id = doc.new_object_id();
    let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
    let w = 600u32;
    let h = 800u32;
    let pixels: Vec<u8> = (0..w * h).map(|i| ((i % w) ^ (i / w)) as u8).collect();
    let mut image = Stream::new(
        dictionary! {
            "Type" => "XObject", "Subtype" => "Image", "Width" => w as i64, "Height" => h as i64,
            "ColorSpace" => "DeviceGray", "BitsPerComponent" => 8,
        },
        pixels,
    );
    image.compress().unwrap();
    let image = doc.add_object(image);
    let resources = doc.add_object(dictionary! {
        "Font" => dictionary! { "F1" => font }, "XObject" => dictionary! { "Im1" => image },
    });
    let mut kids = Vec::new();
    for n in 1..=HUGE_PAGES {
        let ops = format!("q 300 0 0 400 150 300 cm /Im1 Do Q BT /F1 24 Tf 72 760 Td (Page {n}) Tj ET");
        let mut content = Stream::new(dictionary! {}, ops.into_bytes());
        content.compress().unwrap();
        let content = doc.add_object(content);
        kids.push(Object::Reference(doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id, "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => content, "Resources" => resources,
        })));
    }
    doc.objects.insert(
        pages_id,
        Object::Dictionary(dictionary! {
            "Type" => "Pages", "Kids" => kids, "Count" => HUGE_PAGES as i64,
        }),
    );
    let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
    doc.trailer.set("Root", catalog);
    doc.save(path).unwrap();
}

#[test]
fn a_huge_document_opens_and_saves_in_reasonable_time() {
    let out = out_dir("huge");
    let src = out.join("huge-2000-pages.pdf");
    huge_document(&src);
    let started = Instant::now();
    round_trip("huge-2000-pages.pdf", &src, HUGE_PAGES, &out);
    let took = started.elapsed();
    assert!(took.as_secs() < 120, "huge document round trip took {took:?}");
    if std::env::var_os("EZREADER_CORPUS_OUT").is_none() {
        std::fs::remove_dir_all(&out).ok();
    }
}

fn flat(page: u32, kind: PlaceKind, rect: [f64; 4], cells: u32, value: &str) -> FormFieldValue {
    let place = FlatPlace { page, kind, rect, cells, size: 9.6, label: "Prénom".into() };
    FormFieldValue { name: String::new(), value: value.into(), place: Some(place) }
}

fn widgets(doc: &Document) -> Vec<(String, lopdf::Dictionary)> {
    let form = doc.dereference(doc.catalog().unwrap().get(b"AcroForm").unwrap()).unwrap().1.as_dict().unwrap();
    let mut found = Vec::new();
    for field in form.get(b"Fields").unwrap().as_array().unwrap() {
        let field = doc.dereference(field).unwrap().1.as_dict().unwrap().clone();
        let name = String::from_utf8_lossy(field.get(b"T").unwrap().as_str().unwrap()).into_owned();
        found.push((name, field));
    }
    found
}

fn drawn(doc: &Document, widget: &lopdf::Dictionary) -> lopdf::Stream {
    let picture = widget.get(b"AP").unwrap().as_dict().unwrap().get(b"N").unwrap();
    let picture = match picture {
        Object::Dictionary(states) => states.get(widget.get(b"AS").unwrap().as_name().unwrap()).unwrap(),
        single => single,
    };
    let mut stream = doc.dereference(picture).unwrap().1.as_stream().unwrap().clone();
    stream.decompress().ok();
    stream
}

#[test]
fn a_flat_form_gets_real_fields_once() {
    let out = out_dir("flat-form");
    let input = corpus_dir().join("flat-form.pdf");
    let first = out.join("first.pdf");
    let again = out.join("again.pdf");
    let fields = |surname: &str, eight: &str| {
        vec![
            flat(1, PlaceKind::Comb, [72.0, 728.0, 312.5, 744.0], 20, surname),
            flat(1, PlaceKind::Check, [88.8, 603.2, 96.7, 611.1], 0, eight),
            flat(1, PlaceKind::Text, [110.0, 536.5, 300.0, 552.5], 0, ""),
            flat(2, PlaceKind::Comb, [83.3, 120.0, 99.3, 168.5], 4, "A12"),
        ]
    };
    save_annotated(&granted(&input), &granted(&first), annotations(1), fields("LEFÈVRE", "Yes")).unwrap();
    assert_lengths_consistent(&first);

    let doc = Document::load(&first).unwrap();
    let saved = widgets(&doc);
    let names: Vec<&str> = saved.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["EzReader-1-1", "EzReader-1-2", "EzReader-1-3", "EzReader-2-1"]);
    let text = |i: usize| String::from_utf8_lossy(&drawn(&doc, &saved[i].1).content).into_owned();
    assert!(text(0).contains("(L) Tj") && text(0).contains("(\\310) Tj"), "one letter in each box: {}", text(0));
    assert_eq!(saved[0].1.get(b"MaxLen").unwrap().as_i64().unwrap(), 20);
    assert_eq!(saved[1].1.get(b"AS").unwrap().as_name().unwrap(), b"Yes");
    assert!(text(1).contains(" l\n"), "the cross is drawn");
    assert!(!text(2).contains("(A"), "an empty line stays empty");
    let turned = drawn(&doc, &saved[3].1);
    let numbers = |key: &[u8]| -> Vec<f32> {
        turned.dict.get(key).unwrap().as_array().unwrap().iter().map(|n| n.as_float().unwrap()).collect()
    };
    assert_eq!(numbers(b"Matrix"), [0.0, 1.0, -1.0, 0.0, 0.0, 0.0], "upright on a turned page");
    assert_eq!(numbers(b"BBox"), [0.0, 0.0, 48.5, 16.0]);
    let pages = doc.get_pages();
    let on_page = |n: u32| doc.get_dictionary(pages[&n]).unwrap().get(b"Annots").unwrap().as_array().unwrap().len();
    assert!(on_page(1) >= 3 && on_page(2) == 1);

    save_annotated(&granted(&first), &granted(&again), annotations(1), fields("MARTIN", "false")).unwrap();
    let doc = Document::load(&again).unwrap();
    let saved = widgets(&doc);
    assert_eq!(saved.len(), 4, "a second save changes the same fields");
    assert_eq!(saved[0].1.get(b"V").unwrap().as_str().unwrap(), b"MARTIN");
    assert_eq!(saved[1].1.get(b"AS").unwrap().as_name().unwrap(), b"Off");
    std::fs::remove_dir_all(&out).ok();
}

#[test]
fn new_fields_join_the_form_a_document_already_has() {
    let out = out_dir("joined-form");
    let saved = out.join("joined.pdf");
    let filled = FormFieldValue { name: "nom".into(), value: "Martin".into(), place: None };
    let added = flat(1, PlaceKind::Text, [72.0, 400.0, 200.0, 416.0], 0, "Liège");
    let input = granted(&corpus_dir().join("form-acroform.pdf"));
    save_annotated(&input, &granted(&saved), vec![], vec![filled, added]).unwrap();
    let doc = Document::load(&saved).unwrap();
    let all = widgets(&doc);
    let value =
        |name: &str| all.iter().find(|(n, _)| n == name).unwrap().1.get(b"V").unwrap().as_str().unwrap().to_vec();
    assert_eq!(value("nom"), b"Martin");
    assert_eq!(&value("EzReader-1-1")[..2], &[0xFE, 0xFF]);
    assert!(all.iter().any(|(name, _)| name == "pays"), "the other fields stay");
    std::fs::remove_dir_all(&out).ok();
}

#[test]
fn a_field_on_a_missing_page_is_refused() {
    let out = out_dir("missing-page");
    let target = out.join("never.pdf");
    let field = flat(9, PlaceKind::Text, [0.0, 0.0, 10.0, 10.0], 0, "x");
    let input = granted(&corpus_dir().join("flat-form.pdf"));
    assert!(save_annotated(&input, &granted(&target), vec![], vec![field]).is_err());
    assert!(!target.exists());
    std::fs::remove_dir_all(&out).ok();
}

#[test]
fn filled_form_reads_back_with_its_appearances() {
    let out = out_dir("filled-form");
    let input = corpus_dir().join("form-acroform.pdf");
    let saved = out.join("form-acroform.filled.pdf");
    let fields = vec![
        FormFieldValue { name: "nom".into(), value: "Lefèvre (Élodie)".into(), place: None },
        FormFieldValue { name: "accepte".into(), value: "true".into(), place: None },
        FormFieldValue { name: "civilite".into(), value: "mme".into(), place: None },
        FormFieldValue { name: "pays".into(), value: "Belgique".into(), place: None },
    ];
    save_annotated(&granted(&input), &granted(&saved), vec![], fields).unwrap();
    assert_lengths_consistent(&saved);

    let doc = Document::load(&saved).unwrap();
    let cat = doc.catalog().unwrap();
    let form = doc.dereference(cat.get(b"AcroForm").unwrap()).unwrap().1.as_dict().unwrap();
    let mut seen = 0;
    for f in form.get(b"Fields").unwrap().as_array().unwrap() {
        let field = doc.dereference(f).unwrap().1.as_dict().unwrap();
        let name = match field.get(b"T").unwrap() {
            Object::String(b, _) => String::from_utf8_lossy(b).into_owned(),
            _ => continue,
        };
        let widgets: Vec<&lopdf::Dictionary> = match field.get(b"Kids") {
            Ok(Object::Array(k)) => k.iter().map(|k| doc.dereference(k).unwrap().1.as_dict().unwrap()).collect(),
            _ => vec![field],
        };
        let ap_text = |w: &lopdf::Dictionary| {
            let n = w.get(b"AP").unwrap().as_dict().unwrap().get(b"N").unwrap();
            let mut stream = doc.dereference(n).unwrap().1.as_stream().unwrap().clone();
            stream.decompress().ok();
            String::from_utf8_lossy(&stream.content).into_owned()
        };
        match name.as_str() {
            "nom" => {
                let Object::String(v, _) = field.get(b"V").unwrap() else { panic!() };
                assert_eq!(&v[..2], &[0xFE, 0xFF], "accented value stored as UTF-16");
                assert!(ap_text(widgets[0]).contains("Lef\\350vre \\(\\311lodie\\)"));
                seen += 1;
            }
            "accepte" => {
                assert_ne!(widgets[0].get(b"AS").unwrap().as_name().unwrap(), b"Off");
                seen += 1;
            }
            "civilite" => {
                assert_eq!(field.get(b"V").unwrap().as_name().unwrap(), b"mme");
                let states: Vec<&[u8]> = widgets.iter().map(|w| w.get(b"AS").unwrap().as_name().unwrap()).collect();
                assert_eq!(states, vec![&b"Off"[..], &b"mme"[..]]);
                seen += 1;
            }
            "pays" => {
                assert!(ap_text(widgets[0]).contains("(Belgique) Tj"));
                seen += 1;
            }
            _ => {}
        }
    }
    assert_eq!(seen, 4, "every filled field found");
}

#[test]
fn redacting_a_whole_page_leaves_nothing_behind_or_asks_for_a_picture() {
    use crate::pdf::document::redact_pages;
    use crate::pdf::redact_stream::RedactMark;
    let out = out_dir("redact");
    let mut done_in_place = 0;
    for (name, _) in CORPUS {
        let input = working_copy(&corpus_dir().join(name), &out, name);
        let before = Document::load(&input).unwrap();
        let first = before.get_pages()[&1];
        let images: Vec<Vec<u8>> = crate::pdf::undrawn::listed_by(&before, [first])
            .into_iter()
            .filter_map(|id| Some(before.get_object(id).ok()?.as_stream().ok()?.content.clone()))
            .collect();
        let mark = RedactMark {
            page: 1,
            x: -2000.0,
            y: -2000.0,
            width: 8000.0,
            height: 8000.0,
            shape: None,
            points: None,
            text: None,
        };
        let saved = out.join(format!("redacted-{name}"));
        let fallback = redact_pages(&granted(&input), &granted(&saved), &[], &[mark], &[])
            .unwrap_or_else(|e| panic!("{name}: redaction failed: {e:?}"));
        if !fallback.is_empty() {
            assert_eq!(fallback, vec![1], "{name}");
            assert!(!saved.exists(), "{name}: a file was written before the picture was ready");
            continue;
        }
        done_in_place += 1;
        let after = Document::load(&saved).unwrap();
        let text = after.extract_text(&[1]).unwrap_or_default();
        assert_eq!(text.trim(), "", "{name}: text survived");
        for stream in after.objects.values().filter_map(|o| o.as_stream().ok()) {
            assert!(!images.contains(&stream.content), "{name}: an original image survived");
        }
    }
    assert!(done_in_place > 0, "no file of the corpus was redacted in place");
    std::fs::remove_dir_all(&out).ok();
}
