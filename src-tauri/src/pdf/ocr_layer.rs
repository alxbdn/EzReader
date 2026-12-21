use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::Deserialize;

use crate::pdf::redact;
use crate::pdf::writer;

const FONT_NAME: &str = "EzOcr";
const GLYPH_WIDTH: f64 = 500.0;
const OCR_MARKER: &[u8] = b"/EzOcr ";

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OcrPageWord {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OcrPageLayer {
    pub page: u32,
    pub words: Vec<OcrPageWord>,
}

fn page_box_and_rotation(doc: &Document, page_id: ObjectId) -> ([f64; 4], i64) {
    let mut node = Some(page_id);
    let mut crop: Option<[f64; 4]> = None;
    let mut media: Option<[f64; 4]> = None;
    let mut rotate: Option<i64> = None;
    for _ in 0..32 {
        let Some(id) = node else { break };
        let Ok(dict) = doc.get_dictionary(id) else { break };
        let read_box = |key: &[u8]| -> Option<[f64; 4]> {
            let arr = match dict.get(key).ok()? {
                Object::Array(a) => a,
                Object::Reference(r) => doc.get_object(*r).ok()?.as_array().ok()?,
                _ => return None,
            };
            let v: Vec<f64> = arr.iter().filter_map(|o| o.as_float().ok().map(f64::from)).collect();
            (v.len() == 4).then(|| [v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
        };
        if crop.is_none() {
            crop = read_box(b"CropBox");
        }
        if media.is_none() {
            media = read_box(b"MediaBox");
        }
        if rotate.is_none() {
            rotate = dict.get(b"Rotate").and_then(Object::as_i64).ok();
        }
        node = dict.get(b"Parent").and_then(Object::as_reference).ok();
    }
    let m = media.unwrap_or([0.0, 0.0, 612.0, 792.0]);
    let b = crop
        .map(|[x0, y0, x1, y1]| [x0.max(m[0]), y0.max(m[1]), x1.min(m[2]), y1.min(m[3])])
        .filter(|b| b[2] > b[0] && b[3] > b[1])
        .unwrap_or(m);
    let rot = rotate.unwrap_or(0).rem_euclid(360);
    (b, rot)
}

fn view_to_pdf(box_pt: [f64; 4], rot: i64, u: f64, v: f64) -> (f64, f64) {
    let [x0, y0, x1, y1] = box_pt;
    let (pw, ph) = (x1 - x0, y1 - y0);
    match rot {
        90 => (x0 + v * pw, y0 + u * ph),
        180 => (x1 - u * pw, y0 + v * ph),
        270 => (x1 - v * pw, y1 - u * ph),
        _ => (x0 + u * pw, y1 - v * ph),
    }
}

fn ocr_ops(words: &[OcrPageWord], box_pt: [f64; 4], rot: i64) -> String {
    let mut ops = String::from("q\n");
    let f = redact::fmt;
    for (idx, word) in words.iter().enumerate() {
        let trimmed = word.text.trim();
        if trimmed.is_empty()
            || !word.x.is_finite()
            || !word.y.is_finite()
            || !word.w.is_finite()
            || !word.h.is_finite()
            || word.w <= 0.0
            || word.h <= 0.0
        {
            continue;
        }
        let trailing_space = idx + 1 < words.len();
        let with_sep = if trailing_space { format!("{trimmed} ") } else { trimmed.to_string() };
        let units: Vec<u16> = with_sep.encode_utf16().collect();
        if units.is_empty() {
            continue;
        }
        let (x0, y0) = view_to_pdf(box_pt, rot, word.x, word.y + word.h * 0.85);
        let (x1, y1) = view_to_pdf(box_pt, rot, word.x + word.w, word.y + word.h * 0.85);
        let (tx, ty) = view_to_pdf(box_pt, rot, word.x, word.y);
        let (dx, dy) = (x1 - x0, y1 - y0);
        let length = dx.hypot(dy);
        let height = (tx - x0).hypot(ty - y0).max(1.0);
        if length <= 0.1 {
            continue;
        }
        let (cos, sin) = (dx / length, dy / length);
        let natural = units.len() as f64 * GLYPH_WIDTH / 1000.0 * height;
        let tz = (100.0 * length / natural).clamp(1.0, 2000.0);
        let hex: String = units.iter().map(|u| format!("{u:04X}")).collect();
        ops.push_str(&format!(
            "BT 3 Tr /{FONT_NAME} 1 Tf {} {} {} {} {} {} Tm {} Tz <{hex}> Tj ET\n",
            f(cos * height),
            f(sin * height),
            f(-sin * height),
            f(cos * height),
            f(x0),
            f(y0),
            f(tz),
        ));
    }
    ops.push_str("Q\n");
    ops
}

fn add_unicode_font(doc: &mut Document) -> ObjectId {
    let mut cmap = String::from(
        "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n\
         /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n\
         /CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n\
         1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n",
    );
    for chunk in (0u16..=0xFF).collect::<Vec<_>>().chunks(100) {
        cmap.push_str(&format!("{} beginbfrange\n", chunk.len()));
        for hi in chunk {
            cmap.push_str(&format!("<{hi:02X}00> <{hi:02X}FF> <{hi:02X}00>\n"));
        }
        cmap.push_str("endbfrange\n");
    }
    cmap.push_str("endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend\n");
    let mut cmap_stream = Stream::new(dictionary! {}, cmap.into_bytes());
    let _ = cmap_stream.compress();
    let to_unicode = doc.add_object(cmap_stream);

    let descriptor = doc.add_object(dictionary! {
        "Type" => "FontDescriptor",
        "FontName" => "GlyphLessFont",
        "Flags" => 5,
        "FontBBox" => vec![0.into(), 0.into(), (GLYPH_WIDTH as i64).into(), 1000.into()],
        "ItalicAngle" => 0,
        "Ascent" => 1000,
        "Descent" => 0,
        "CapHeight" => 1000,
        "StemV" => 80,
    });
    let cid_font = doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "CIDFontType2",
        "BaseFont" => "GlyphLessFont",
        "CIDSystemInfo" => dictionary! {
            "Registry" => Object::string_literal("Adobe"),
            "Ordering" => Object::string_literal("Identity"),
            "Supplement" => 0,
        },
        "FontDescriptor" => descriptor,
        "DW" => GLYPH_WIDTH as i64,
        "CIDToGIDMap" => "Identity",
    });
    doc.add_object(dictionary! {
        "Type" => "Font",
        "Subtype" => "Type0",
        "BaseFont" => "GlyphLessFont",
        "Encoding" => "Identity-H",
        "DescendantFonts" => vec![cid_font.into()],
        "ToUnicode" => to_unicode,
    })
}

fn is_prior_ocr_stream(doc: &Document, id: ObjectId) -> bool {
    let Ok(stream) = doc.get_object(id).and_then(Object::as_stream) else { return false };
    let bytes = stream.decompressed_content().unwrap_or_else(|_| stream.content.clone());
    memchr::memmem::find(&bytes, OCR_MARKER).is_some()
}

fn attach_font_resource(doc: &mut Document, page_id: ObjectId, font_id: ObjectId) -> Result<(), String> {
    let mut res = match doc.get_dictionary(page_id).and_then(|p| p.get(b"Resources")) {
        Ok(Object::Dictionary(d)) => d.clone(),
        Ok(Object::Reference(id)) => doc.get_dictionary(*id).cloned().unwrap_or_default(),
        _ => Dictionary::new(),
    };
    let mut fonts = match res.get(b"Font") {
        Ok(Object::Dictionary(d)) => d.clone(),
        Ok(Object::Reference(id)) => doc.get_dictionary(*id).cloned().unwrap_or_default(),
        _ => Dictionary::new(),
    };
    fonts.set(FONT_NAME.as_bytes().to_vec(), Object::Reference(font_id));
    res.set("Font", Object::Dictionary(fonts));
    let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
    page.set("Resources", Object::Dictionary(res));
    Ok(())
}

pub fn add_ocr_text_layers(doc: &mut Document, layers: &[OcrPageLayer]) -> Result<(), String> {
    if layers.is_empty() {
        return Ok(());
    }
    let page_ids = doc.get_pages();
    let meta = writer::load_meta(doc);
    let font_id = add_unicode_font(doc);

    for layer in layers {
        let Some(&page_id) = page_ids.get(&layer.page) else {
            return Err(format!("page {} not found in document", layer.page));
        };
        let (box_pt, rot) = page_box_and_rotation(doc, page_id);
        let ops = ocr_ops(&layer.words, box_pt, rot);
        if !ops.contains(" Tj ") {
            continue;
        }
        let mut stream = Stream::new(dictionary! {}, ops.into_bytes());
        let _ = stream.compress();
        let ocr_stream_id = doc.add_object(stream);

        let ann_layer = meta.layer(layer.page);
        let existing = doc.get_page_contents(page_id);
        let mut refs: Vec<Object> = Vec::with_capacity(existing.len() + 1);
        let mut tail_layer: Option<ObjectId> = None;
        for id in existing {
            if Some(id) == ann_layer {
                tail_layer = Some(id);
                continue;
            }
            if is_prior_ocr_stream(doc, id) {
                continue;
            }
            refs.push(Object::Reference(id));
        }
        refs.push(Object::Reference(ocr_stream_id));
        if let Some(layer_id) = tail_layer {
            refs.push(Object::Reference(layer_id));
        }

        let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
        page.set("Contents", Object::Array(refs));
        attach_font_resource(doc, page_id, font_id)?;
    }

    doc.prune_objects();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scan_doc(rotate: i64) -> Document {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let content_id = doc.add_object(Stream::new(dictionary! {}, b"q Q\n".to_vec()));
        let mut page = dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Contents" => content_id,
        };
        if rotate != 0 {
            page.set("Rotate", rotate);
        }
        let page_id = doc.add_object(page);
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1,
            }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        doc
    }

    #[test]
    fn embeds_multilingual_unicode_invisible_text_and_recovers_every_script() {
        let mut doc = scan_doc(0);
        let words = vec![
            OcrPageWord { text: "Été".into(), x: 0.1, y: 0.1, w: 0.1, h: 0.03 },
            OcrPageWord { text: "東京".into(), x: 0.25, y: 0.1, w: 0.12, h: 0.03 },
            OcrPageWord { text: "مرحبا".into(), x: 0.4, y: 0.1, w: 0.15, h: 0.03 },
            OcrPageWord { text: "नमस्ते".into(), x: 0.1, y: 0.2, w: 0.15, h: 0.03 },
            OcrPageWord { text: "Привет".into(), x: 0.3, y: 0.2, w: 0.15, h: 0.03 },
            OcrPageWord { text: "안녕".into(), x: 0.5, y: 0.2, w: 0.1, h: 0.03 },
        ];
        add_ocr_text_layers(&mut doc, &[OcrPageLayer { page: 1, words }]).unwrap();

        let out = crate::test_util::tmp("ocr-unicode.pdf");
        crate::fsutil::save_document(&mut doc, &out).unwrap();
        let reloaded = Document::load(&out).unwrap();
        let extracted = reloaded.extract_text(&[1]).unwrap();
        for expected in ["Été", "東京", "مرحبا", "नमस्ते", "Привет", "안녕"] {
            assert!(extracted.contains(expected), "missing {expected} in {extracted:?}");
        }
        let raw = String::from_utf8_lossy(&reloaded.get_page_content(reloaded.get_pages()[&1])).into_owned();
        assert!(raw.contains("3 Tr /EzOcr 1 Tf"), "invisible rendering mode missing: {raw}");
        let _ = std::fs::remove_file(out);
    }

    #[test]
    fn replaces_prior_ocr_layer_and_maps_rotated_pages() {
        let mut doc = scan_doc(90);
        let first = vec![OcrPageWord { text: "OldScan".into(), x: 0.1, y: 0.1, w: 0.2, h: 0.04 }];
        let second = vec![OcrPageWord { text: "FreshScan".into(), x: 0.2, y: 0.2, w: 0.2, h: 0.04 }];
        add_ocr_text_layers(&mut doc, &[OcrPageLayer { page: 1, words: first }]).unwrap();
        add_ocr_text_layers(&mut doc, &[OcrPageLayer { page: 1, words: second }]).unwrap();

        let text = doc.extract_text(&[1]).unwrap();
        assert!(text.contains("FreshScan"));
        assert!(!text.contains("OldScan"), "old OCR layer should be replaced: {text}");
    }
}
