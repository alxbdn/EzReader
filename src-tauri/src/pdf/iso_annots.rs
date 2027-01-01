use std::collections::HashSet;

use lopdf::{dictionary, Dictionary, Document, IncrementalDocument, Object, ObjectId, Stream, StringFormat};

use super::models::{
    Annotation, CircleAnnotation, DrawnPart, FontFamily, HighlightAnnotation, HighlightStyle, InkAnnotation,
    NoteAnnotation, PdfRect, RectAnnotation, RgbColor, TextAlignment, TextAnnotation,
};
use super::{page, writer};

const EZ_ANNOT_PREFIX: &[u8] = b"EzAnnot-";
const FLAG_HIDDEN: i64 = 1 << 1;
const FLAG_PRINT: i64 = 1 << 2;
const FLAG_NO_VIEW: i64 = 1 << 5;

const EDITABLE_SUBTYPES: &[&[u8]] =
    &[b"Highlight", b"Underline", b"StrikeOut", b"Square", b"Circle", b"Ink", b"Line", b"Text", b"FreeText"];

pub fn may_hold_iso_annots(bytes: &[u8]) -> bool {
    memchr::memmem::find(bytes, b"/Annots").is_some()
}

pub fn is_iso_annotation(ann: &Annotation) -> bool {
    match ann {
        Annotation::Highlight(_)
        | Annotation::Rect(_)
        | Annotation::Circle(_)
        | Annotation::Ink(_)
        | Annotation::Note(_) => true,
        Annotation::Text(t) => t.cover.is_none(),
        Annotation::Signature(_) | Annotation::Image(_) | Annotation::Stamp(_) => false,
    }
}

fn page_annots(doc: &Document, page_id: ObjectId) -> Vec<Object> {
    let Ok(page) = doc.get_dictionary(page_id) else { return Vec::new() };
    match page.get(b"Annots") {
        Ok(Object::Array(a)) => a.clone(),
        Ok(Object::Reference(id)) => doc.get_object(*id).and_then(Object::as_array).cloned().unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn is_ez_owned(dict: &Dictionary) -> bool {
    dict.get(b"NM").ok().and_then(|o| o.as_str().ok()).is_some_and(|s| s.starts_with(EZ_ANNOT_PREFIX))
}

fn is_editable_entry(doc: &Document, entry: &Object) -> bool {
    let Some(dict) = page::as_dict(doc, entry) else { return false };
    if is_ez_owned(dict) {
        return true;
    }
    let subtype = dict.get(b"Subtype").and_then(Object::as_name).unwrap_or(b"");
    EDITABLE_SUBTYPES.contains(&subtype)
}

pub fn has_editable_iso_annots(doc: &Document) -> bool {
    for &page_id in doc.get_pages().values() {
        if page_annots(doc, page_id).iter().any(|e| is_editable_entry(doc, e)) {
            return true;
        }
    }
    false
}

pub fn pages_with_editable_iso_annots(doc: &Document) -> HashSet<u32> {
    let mut out = HashSet::new();
    for (page_num, page_id) in doc.get_pages() {
        if page_annots(doc, page_id).iter().any(|e| is_editable_entry(doc, e)) {
            out.insert(page_num);
        }
    }
    out
}

pub fn strip_editable_iso_annots(inc: &mut IncrementalDocument) -> Result<bool, String> {
    let pages = inc.get_prev_documents().get_pages();
    let mut changed = false;
    for page_id in pages.into_values() {
        let entries = page_annots(inc.get_prev_documents(), page_id);
        if entries.is_empty() {
            continue;
        }
        let kept: Vec<Object> =
            entries.iter().filter(|e| !is_editable_entry(inc.get_prev_documents(), e)).cloned().collect();
        if kept.len() == entries.len() {
            continue;
        }
        changed = true;
        inc.opt_clone_object_to_new_document(page_id).map_err(|e| e.to_string())?;
        let page = inc.new_document.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
        if kept.is_empty() {
            page.remove(b"Annots");
        } else {
            page.set("Annots", Object::Array(kept));
        }
    }
    Ok(changed)
}

fn numbers(doc: &Document, o: &Object) -> Option<Vec<f64>> {
    page::resolve(doc, o)?.as_array().ok()?.iter().map(page::number).collect()
}

fn color_of(doc: &Document, dict: &Dictionary, key: &[u8]) -> Option<RgbColor> {
    let v = numbers(doc, dict.get(key).ok()?)?;
    let clamp = |x: f64| (x.clamp(0.0, 1.0) * 255.0).round() as u8;
    match v.as_slice() {
        [g] => {
            let b = clamp(*g);
            Some(RgbColor { r: b, g: b, b })
        }
        [r, g, b] => Some(RgbColor { r: clamp(*r), g: clamp(*g), b: clamp(*b) }),
        [c, m, y, k] => Some(RgbColor {
            r: clamp((1.0 - c) * (1.0 - k)),
            g: clamp((1.0 - m) * (1.0 - k)),
            b: clamp((1.0 - y) * (1.0 - k)),
        }),
        _ => None,
    }
}

fn stroke_width_of(doc: &Document, dict: &Dictionary) -> f64 {
    if let Ok(bs) = dict.get(b"BS") {
        if let Some(d) = page::as_dict(doc, bs) {
            if let Some(w) = d.get(b"W").ok().and_then(page::number) {
                return w.max(0.0);
            }
        }
    }
    if let Ok(border) = dict.get(b"Border") {
        if let Some(v) = numbers(doc, border) {
            if v.len() >= 3 {
                return v[2].max(0.0);
            }
        }
    }
    1.5
}

fn opacity_of(dict: &Dictionary) -> Option<f64> {
    dict.get(b"CA").ok().and_then(page::number).filter(|v| v.is_finite()).map(|v| v.clamp(0.05, 1.0))
}

fn decode_pdf_text(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let u16s: Vec<u16> = bytes[2..].as_chunks::<2>().0.iter().map(|&c| u16::from_be_bytes(c)).collect();
        String::from_utf16_lossy(&u16s)
    } else if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        String::from_utf8_lossy(&bytes[3..]).into_owned()
    } else if let Ok(s) = std::str::from_utf8(bytes) {
        s.to_string()
    } else {
        bytes.iter().map(|&b| char::from(b)).collect()
    }
}

fn encode_pdf_text(s: &str) -> Object {
    if s.is_ascii() {
        return Object::String(s.as_bytes().to_vec(), StringFormat::Literal);
    }
    let mut bytes = vec![0xFE, 0xFF];
    for unit in s.encode_utf16() {
        bytes.extend_from_slice(&unit.to_be_bytes());
    }
    Object::String(bytes, StringFormat::Hexadecimal)
}

fn parse_da(da: &str) -> (FontFamily, f64, RgbColor) {
    let mut family = FontFamily::Helvetica;
    let mut size = 12.0;
    let mut color = RgbColor { r: 0, g: 0, b: 0 };
    let tokens: Vec<&str> = da.split_whitespace().collect();
    for i in 0..tokens.len() {
        match tokens[i] {
            "Tf" if i >= 2 => {
                let font = tokens[i - 2].to_ascii_lowercase();
                if font.contains("tim") || font.contains("ser") {
                    family = FontFamily::Times;
                } else if font.contains("cour") || font.contains("mono") {
                    family = FontFamily::Courier;
                }
                if let Ok(s) = tokens[i - 1].parse::<f64>() {
                    if s.is_finite() && (4.0..=144.0).contains(&s) {
                        size = s;
                    }
                }
            }
            "rg" if i >= 3 => {
                if let (Ok(r), Ok(g), Ok(b)) =
                    (tokens[i - 3].parse::<f64>(), tokens[i - 2].parse::<f64>(), tokens[i - 1].parse::<f64>())
                {
                    color = RgbColor {
                        r: (r.clamp(0.0, 1.0) * 255.0).round() as u8,
                        g: (g.clamp(0.0, 1.0) * 255.0).round() as u8,
                        b: (b.clamp(0.0, 1.0) * 255.0).round() as u8,
                    };
                }
            }
            "g" if i >= 1 => {
                if let Ok(g) = tokens[i - 1].parse::<f64>() {
                    let v = (g.clamp(0.0, 1.0) * 255.0).round() as u8;
                    color = RgbColor { r: v, g: v, b: v };
                }
            }
            _ => {}
        }
    }
    (family, size, color)
}

fn parse_quad_rects(doc: &Document, dict: &Dictionary, fallback: [f64; 4]) -> Vec<PdfRect> {
    if let Ok(qp) = dict.get(b"QuadPoints") {
        if let Some(vals) = numbers(doc, qp) {
            let mut rects = Vec::new();
            for chunk in vals.as_chunks::<8>().0 {
                let xs = [chunk[0], chunk[2], chunk[4], chunk[6]];
                let ys = [chunk[1], chunk[3], chunk[5], chunk[7]];
                let x0 = xs.into_iter().fold(f64::INFINITY, f64::min);
                let x1 = xs.into_iter().fold(f64::NEG_INFINITY, f64::max);
                let y0 = ys.into_iter().fold(f64::INFINITY, f64::min);
                let y1 = ys.into_iter().fold(f64::NEG_INFINITY, f64::max);
                if x1 > x0 && y1 > y0 {
                    rects.push(PdfRect { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
                }
            }
            if !rects.is_empty() {
                return rects;
            }
        }
    }
    vec![PdfRect {
        x: fallback[0],
        y: fallback[1],
        width: (fallback[2] - fallback[0]).max(1.0),
        height: (fallback[3] - fallback[1]).max(1.0),
    }]
}

fn parse_annot(doc: &Document, page: u32, dict: &Dictionary) -> Option<Annotation> {
    let flags = dict.get(b"F").and_then(Object::as_i64).unwrap_or(0);
    if flags & (FLAG_HIDDEN | FLAG_NO_VIEW) != 0 {
        return None;
    }
    let subtype = dict.get(b"Subtype").and_then(Object::as_name).ok()?;
    let rect = page::rect(doc, dict.get(b"Rect").ok()?).filter(|r| r.iter().all(|n| n.is_finite()))?;
    let (x, y, w, h) = (rect[0], rect[1], (rect[2] - rect[0]).max(1.0), (rect[3] - rect[1]).max(1.0));

    match subtype {
        b"Highlight" | b"Underline" | b"StrikeOut" => {
            let style = match subtype {
                b"Underline" => HighlightStyle::Underline,
                b"StrikeOut" => HighlightStyle::Strikeout,
                _ => HighlightStyle::Highlight,
            };
            let rects = parse_quad_rects(doc, dict, rect);
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 254, g: 240, b: 138 });
            let opacity = opacity_of(dict).unwrap_or(if style == HighlightStyle::Highlight { 0.55 } else { 1.0 });
            Some(Annotation::Highlight(HighlightAnnotation {
                page,
                x,
                y,
                width: w,
                height: h,
                rects,
                color,
                opacity,
                style,
            }))
        }
        b"Square" => {
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 229, g: 57, b: 53 });
            let fill_color = color_of(doc, dict, b"IC");
            let stroke_width = stroke_width_of(doc, dict);
            let opacity = opacity_of(dict);
            Some(Annotation::Rect(RectAnnotation {
                page,
                x,
                y,
                width: w,
                height: h,
                color,
                stroke_width,
                fill_color,
                opacity,
                look: None,
                drawing: None,
            }))
        }
        b"Circle" => {
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 229, g: 57, b: 53 });
            let fill_color = color_of(doc, dict, b"IC");
            let stroke_width = stroke_width_of(doc, dict);
            let opacity = opacity_of(dict);
            Some(Annotation::Circle(CircleAnnotation {
                page,
                x,
                y,
                width: w,
                height: h,
                color,
                stroke_width,
                fill_color,
                opacity,
                look: None,
                drawing: None,
            }))
        }
        b"Line" => {
            let line = numbers(doc, dict.get(b"L").ok()?)?;
            if line.len() != 4 {
                return None;
            }
            let (x0, y0, x1, y1) = (line[0], line[1], line[2], line[3]);
            let min_x = x0.min(x1);
            let min_y = y0.min(y1);
            let lw = (x0.max(x1) - min_x).max(1.0);
            let lh = (y0.max(y1) - min_y).max(1.0);
            let arrow = dict
                .get(b"LE")
                .ok()
                .and_then(|o| match o {
                    Object::Array(a) => Some(a),
                    Object::Reference(id) => doc.get_object(*id).ok()?.as_array().ok(),
                    _ => None,
                })
                .is_some_and(|arr| {
                    arr.iter().any(|item| {
                        item.as_name().ok().is_some_and(|n| {
                            matches!(n, b"OpenArrow" | b"ClosedArrow" | b"ROpenArrow" | b"RClosedArrow")
                        })
                    })
                });
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 229, g: 57, b: 53 });
            Some(Annotation::Ink(InkAnnotation {
                page,
                x: min_x,
                y: min_y,
                width: lw,
                height: lh,
                points: vec![[(x0 - min_x) / lw, (y0 - min_y) / lh], [(x1 - min_x) / lw, (y1 - min_y) / lh]],
                color,
                stroke_width: stroke_width_of(doc, dict).max(1.0),
                fill_color: None,
                opacity: opacity_of(dict),
                arrow,
                pressures: None,
                calligraphy: false,
                brush: None,
                look: None,
                drawing: None,
            }))
        }
        b"Ink" => {
            let list_obj = dict.get(b"InkList").ok()?;
            let strokes = match list_obj {
                Object::Array(a) => a,
                Object::Reference(id) => doc.get_object(*id).ok()?.as_array().ok()?,
                _ => return None,
            };
            let mut raw_pts: Vec<(f64, f64)> = Vec::new();
            for stroke in strokes {
                if let Some(coords) = numbers(doc, stroke) {
                    for pair in coords.as_chunks::<2>().0 {
                        if pair[0].is_finite() && pair[1].is_finite() {
                            raw_pts.push((pair[0], pair[1]));
                        }
                    }
                }
            }
            if raw_pts.len() < 2 {
                return None;
            }
            let min_x = raw_pts.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
            let max_x = raw_pts.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max);
            let min_y = raw_pts.iter().map(|p| p.1).fold(f64::INFINITY, f64::min);
            let max_y = raw_pts.iter().map(|p| p.1).fold(f64::NEG_INFINITY, f64::max);
            let iw = (max_x - min_x).max(1.0);
            let ih = (max_y - min_y).max(1.0);
            let points = raw_pts.into_iter().map(|(px, py)| [(px - min_x) / iw, (py - min_y) / ih]).collect();
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 0, g: 0, b: 0 });
            Some(Annotation::Ink(InkAnnotation {
                page,
                x: min_x,
                y: min_y,
                width: iw,
                height: ih,
                points,
                color,
                stroke_width: stroke_width_of(doc, dict).max(1.0),
                fill_color: None,
                opacity: opacity_of(dict),
                arrow: false,
                pressures: None,
                calligraphy: false,
                brush: None,
                look: None,
                drawing: None,
            }))
        }
        b"Text" => {
            let content =
                dict.get(b"Contents").ok().and_then(|o| o.as_str().ok()).map(decode_pdf_text).unwrap_or_default();
            let color = color_of(doc, dict, b"C").unwrap_or(RgbColor { r: 253, g: 224, b: 71 });
            let nw = w.max(120.0);
            let nh = h.max(80.0);
            let rect = PdfRect { x, y, width: nw, height: nh };
            Some(Annotation::Note(NoteAnnotation::plain(page, rect, content, color)))
        }
        b"FreeText" => {
            let content =
                dict.get(b"Contents").ok().and_then(|o| o.as_str().ok()).map(decode_pdf_text).unwrap_or_default();
            if content.is_empty() {
                return None;
            }
            let da = dict.get(b"DA").ok().and_then(|o| o.as_str().ok()).map(decode_pdf_text).unwrap_or_default();
            let (font_family, font_size, color) = parse_da(&da);
            let alignment = match dict.get(b"Q").and_then(Object::as_i64).unwrap_or(0) {
                1 => TextAlignment::Center,
                2 => TextAlignment::Right,
                _ => TextAlignment::Left,
            };
            let background_color = color_of(doc, dict, b"C");
            Some(Annotation::Text(TextAnnotation {
                page,
                x,
                y: rect[3] - font_size,
                width: w.max(20.0),
                content,
                color,
                font_size,
                bold: false,
                italic: false,
                underline: false,
                strikethrough: false,
                alignment,
                font_family,
                font_name: None,
                background_color,
                cover: None,
            }))
        }
        _ => None,
    }
}

pub fn read_iso_annotations(doc: &Document, skip_ez_owned: bool) -> Vec<Annotation> {
    let mut out = Vec::new();
    for (page_num, page_id) in doc.get_pages() {
        for entry in page_annots(doc, page_id) {
            let Some(dict) = page::resolve(doc, &entry).and_then(|o| o.as_dict().ok()) else { continue };
            if skip_ez_owned && is_ez_owned(dict) {
                continue;
            }
            if let Some(ann) = parse_annot(doc, page_num, dict) {
                out.push(ann);
            }
        }
    }
    out
}

fn color_array(c: &RgbColor) -> Object {
    Object::Array(vec![Object::Real(c.r_f()), Object::Real(c.g_f()), Object::Real(c.b_f())])
}

fn rect_array(r: [f64; 4]) -> Object {
    Object::Array(r.into_iter().map(Object::Real).collect())
}

fn add_form(doc: &mut Document, bbox: [f64; 4], ops: Vec<u8>, resources: Dictionary, group: bool) -> ObjectId {
    let mut dict = dictionary! {
        "Type" => Object::Name(b"XObject".to_vec()),
        "Subtype" => Object::Name(b"Form".to_vec()),
        "FormType" => Object::Integer(1),
        "BBox" => rect_array(bbox),
        "Matrix" => Object::Array(vec![
            Object::Real(1.0), Object::Real(0.0), Object::Real(0.0),
            Object::Real(1.0), Object::Real(0.0), Object::Real(0.0),
        ]),
        "Resources" => Object::Dictionary(resources),
    };
    if group {
        dict.set("Group", dictionary! { "Type" => "Group", "S" => "Transparency" });
    }
    let mut stream = Stream::new(dict, ops);
    let _ = stream.compress();
    doc.add_object(Object::Stream(stream))
}

fn alpha_states(doc: &mut Document, alphas: &[writer::Alpha]) -> Dictionary {
    let mut states = Dictionary::new();
    for a in alphas {
        let id = doc.add_object(Object::Dictionary(a.extgstate_dict()));
        states.set(a.name().into_bytes(), Object::Reference(id));
    }
    states
}

fn build_appearance(
    doc: &mut Document,
    bbox: [f64; 4],
    ops: Vec<u8>,
    alpha: Option<writer::Alpha>,
    fonts: Vec<(String, ObjectId)>,
) -> ObjectId {
    let mut resources = Dictionary::new();
    if let Some(a) = alpha {
        resources.set("ExtGState", alpha_states(doc, &[a]));
    }
    if !fonts.is_empty() {
        let mut named = Dictionary::new();
        for (fkey, font_id) in fonts {
            named.set(fkey, Object::Reference(font_id));
        }
        resources.set("Font", Object::Dictionary(named));
    }
    add_form(doc, bbox, ops, resources, false)
}

fn build_drawn_appearance(
    doc: &mut Document,
    parts: &[DrawnPart],
    opacity: Option<f64>,
) -> Option<([f64; 4], ObjectId)> {
    let bbox = drawn_box(parts)?;
    let (ops, alphas) = writer::write_drawing(parts);
    let mut resources = Dictionary::new();
    if !alphas.is_empty() {
        resources.set("ExtGState", alpha_states(doc, &alphas));
    }
    let Some(shared) = writer::alpha(opacity, false) else {
        return Some((bbox, add_form(doc, bbox, ops, resources, false)));
    };
    let drawing = add_form(doc, bbox, ops, resources, true);
    let states = alpha_states(doc, &[shared]);
    let resources = dictionary! { "ExtGState" => states, "XObject" => dictionary! { "EzDrawing" => drawing } };
    let ops = format!("q\n/{} gs\n/EzDrawing Do\nQ\n", shared.name());
    Some((bbox, add_form(doc, bbox, ops.into_bytes(), resources, false)))
}

fn drawn_box(parts: &[DrawnPart]) -> Option<[f64; 4]> {
    let mut bbox: Option<[f64; 4]> = None;
    for part in parts {
        let pad = part.width.unwrap_or(0.0).max(0.0) / 2.0 + 1.0;
        for [x, y] in part.lines.iter().flatten().copied().filter(|[x, y]| x.is_finite() && y.is_finite()) {
            let b = bbox.get_or_insert([x - pad, y - pad, x + pad, y + pad]);
            *b = [b[0].min(x - pad), b[1].min(y - pad), b[2].max(x + pad), b[3].max(y + pad)];
        }
    }
    bbox
}

fn build_iso_annot(
    doc: &mut Document,
    page_id: ObjectId,
    page_num: u32,
    idx: usize,
    ann: &Annotation,
) -> Result<Option<ObjectId>, String> {
    let nm = format!("EzAnnot-{page_num}-{idx}");
    let mut ops = Vec::new();
    let mut dict = Dictionary::new();
    dict.set("Type", Object::Name(b"Annot".to_vec()));
    dict.set("P", Object::Reference(page_id));
    dict.set("F", Object::Integer(FLAG_PRINT));
    dict.set("NM", Object::String(nm.into_bytes(), StringFormat::Literal));

    let (bbox, alpha, fonts): ([f64; 4], Option<writer::Alpha>, Vec<(String, ObjectId)>) = match ann {
        Annotation::Highlight(h) => {
            if h.rects.is_empty() {
                return Ok(None);
            }
            let subtype = match h.style {
                HighlightStyle::Highlight => b"Highlight".as_slice(),
                HighlightStyle::Underline => b"Underline".as_slice(),
                HighlightStyle::Strikeout => b"StrikeOut".as_slice(),
            };
            dict.set("Subtype", Object::Name(subtype.to_vec()));
            dict.set("C", color_array(&h.color));
            dict.set("CA", Object::Real(h.opacity.clamp(0.0, 1.0)));
            let mut quads = Vec::with_capacity(h.rects.len() * 8);
            let mut min_x = f64::INFINITY;
            let mut min_y = f64::INFINITY;
            let mut max_x = f64::NEG_INFINITY;
            let mut max_y = f64::NEG_INFINITY;
            for r in &h.rects {
                let (x0, y0, x1, y1) = (r.x, r.y, r.x + r.width, r.y + r.height);
                min_x = min_x.min(x0);
                min_y = min_y.min(y0);
                max_x = max_x.max(x1);
                max_y = max_y.max(y1);
                for v in [x0, y1, x1, y1, x0, y0, x1, y0] {
                    quads.push(Object::Real(v));
                }
            }
            let bbox = [min_x - 2.0, min_y - 2.0, max_x + 2.0, max_y + 2.0];
            dict.set("Rect", rect_array(bbox));
            dict.set("QuadPoints", Object::Array(quads));
            let a = writer::write_highlight(&mut ops, h);
            (bbox, a, Vec::new())
        }
        Annotation::Rect(r) => {
            dict.set("Subtype", Object::Name(b"Square".to_vec()));
            dict.set("C", color_array(&r.color));
            if let Some(fill) = &r.fill_color {
                dict.set("IC", color_array(fill));
            }
            if let Some(op) = r.opacity {
                dict.set("CA", Object::Real(op.clamp(0.0, 1.0)));
            }
            dict.set("BS", dictionary! { "W" => Object::Real(r.stroke_width), "S" => Object::Name(b"S".to_vec()) });
            let pad = r.stroke_width.max(1.0);
            let bbox = [r.x - pad, r.y - pad, r.x + r.width + pad, r.y + r.height + pad];
            let a = writer::write_rect(&mut ops, r);
            (bbox, a, Vec::new())
        }
        Annotation::Circle(c) => {
            dict.set("Subtype", Object::Name(b"Circle".to_vec()));
            dict.set("C", color_array(&c.color));
            if let Some(fill) = &c.fill_color {
                dict.set("IC", color_array(fill));
            }
            if let Some(op) = c.opacity {
                dict.set("CA", Object::Real(op.clamp(0.0, 1.0)));
            }
            dict.set("BS", dictionary! { "W" => Object::Real(c.stroke_width), "S" => Object::Name(b"S".to_vec()) });
            let pad = c.stroke_width.max(1.0);
            let bbox = [c.x - pad, c.y - pad, c.x + c.width + pad, c.y + c.height + pad];
            let a = writer::write_circle(&mut ops, c);
            (bbox, a, Vec::new())
        }
        Annotation::Ink(ink) => {
            if ink.points.len() < 2 {
                return Ok(None);
            }
            let pts: Vec<(f64, f64)> = ink
                .points
                .iter()
                .filter(|p| p[0].is_finite() && p[1].is_finite())
                .map(|p| (ink.x + p[0] * ink.width, ink.y + p[1] * ink.height))
                .collect();
            if pts.len() < 2 {
                return Ok(None);
            }
            dict.set("C", color_array(&ink.color));
            if let Some(op) = ink.opacity {
                dict.set("CA", Object::Real(op.clamp(0.0, 1.0)));
            }
            dict.set("BS", dictionary! { "W" => Object::Real(ink.stroke_width), "S" => Object::Name(b"S".to_vec()) });
            let pad = (ink.stroke_width * 4.0).max(6.0);
            let min_x = pts.iter().map(|p| p.0).fold(f64::INFINITY, f64::min);
            let max_x = pts.iter().map(|p| p.0).fold(f64::NEG_INFINITY, f64::max);
            let min_y = pts.iter().map(|p| p.1).fold(f64::INFINITY, f64::min);
            let max_y = pts.iter().map(|p| p.1).fold(f64::NEG_INFINITY, f64::max);
            let bbox = [min_x - pad, min_y - pad, max_x + pad, max_y + pad];
            if ink.arrow && pts.len() == 2 {
                dict.set("Subtype", Object::Name(b"Line".to_vec()));
                dict.set(
                    "L",
                    Object::Array(vec![
                        Object::Real(pts[0].0),
                        Object::Real(pts[0].1),
                        Object::Real(pts[1].0),
                        Object::Real(pts[1].1),
                    ]),
                );
                dict.set(
                    "LE",
                    Object::Array(vec![Object::Name(b"None".to_vec()), Object::Name(b"ClosedArrow".to_vec())]),
                );
            } else {
                dict.set("Subtype", Object::Name(b"Ink".to_vec()));
                let mut coords = Vec::with_capacity(pts.len() * 2);
                for (px, py) in &pts {
                    coords.push(Object::Real(*px));
                    coords.push(Object::Real(*py));
                }
                dict.set("InkList", Object::Array(vec![Object::Array(coords)]));
            }
            let a = writer::write_ink(&mut ops, ink);
            (bbox, a, Vec::new())
        }
        Annotation::Note(n) => {
            dict.set("Subtype", Object::Name(b"Text".to_vec()));
            dict.set("Name", Object::Name(b"Note".to_vec()));
            dict.set("C", color_array(&n.color));
            dict.set("Contents", encode_pdf_text(&n.content));
            dict.set("Open", Object::Boolean(!n.folded));
            if let Some(title) = &n.title {
                dict.set("Subj", encode_pdf_text(title));
            }
            let r = n.shown();
            let bbox = [r.x - 1.0, r.y - 1.0, r.x + r.width + 1.0, r.y + r.height + 1.0];
            dict.set("Rect", rect_array([r.x, r.y, r.x + r.width, r.y + r.height]));
            let fonts = writer::write_note(doc, &mut ops, n, "EzF")?
                .into_iter()
                .map(|font| match font {
                    writer::NoteFont::Standard(key, name) => (key.to_string(), writer::standard_font(doc, name)),
                    writer::NoteFont::Embedded(key, id) => (key, id),
                })
                .collect();
            (bbox, None, fonts)
        }
        Annotation::Text(t) if t.cover.is_none() => {
            dict.set("Subtype", Object::Name(b"FreeText".to_vec()));
            dict.set("Contents", encode_pdf_text(&t.content));
            if let Some(bg) = &t.background_color {
                dict.set("C", color_array(bg));
            }
            let q = match t.alignment {
                TextAlignment::Left => 0,
                TextAlignment::Center => 1,
                TextAlignment::Right => 2,
            };
            dict.set("Q", Object::Integer(q));
            let font = match writer::write_text_in_its_font(doc, &mut ops, t, "EzF")? {
                Some(font_id) => ("EzF".to_string(), font_id),
                None => {
                    let (fkey, fname) = writer::write_text(&mut ops, t);
                    (fkey.to_string(), writer::standard_font(doc, fname))
                }
            };
            let da = format!(
                "/{} {:.2} Tf {:.3} {:.3} {:.3} rg",
                writer::font_key(t.font_family, t.bold, t.italic),
                t.font_size,
                t.color.r_f(),
                t.color.g_f(),
                t.color.b_f()
            );
            dict.set("DA", Object::String(da.into_bytes(), StringFormat::Literal));
            let lines = t.content.lines().count().max(1) as f64;
            let total_h = (lines * t.font_size * 1.35).max(t.font_size * 1.4);
            let bbox = [t.x - 4.0, t.y - total_h - 4.0, t.x + t.width + 4.0, t.y + t.font_size + 4.0];
            dict.set("Rect", rect_array(bbox));
            (bbox, None, vec![font])
        }
        _ => return Ok(None),
    };

    if ops.is_empty() {
        return Ok(None);
    }
    let drawing = match ann {
        Annotation::Rect(r) => r.drawing.as_deref().map(|parts| (parts, r.opacity)),
        Annotation::Circle(c) => c.drawing.as_deref().map(|parts| (parts, c.opacity)),
        Annotation::Ink(i) => i.drawing.as_deref().map(|parts| (parts, i.opacity)),
        _ => None,
    };
    let drawn = drawing.and_then(|(parts, opacity)| build_drawn_appearance(doc, parts, opacity));
    let (bbox, form_id) = drawn.unwrap_or_else(|| (bbox, build_appearance(doc, bbox, ops, alpha, fonts)));
    if let Some([x, y, width, height]) = match ann {
        Annotation::Rect(r) => Some([r.x, r.y, r.width, r.height]),
        Annotation::Circle(c) => Some([c.x, c.y, c.width, c.height]),
        _ => None,
    } {
        let margins = [x - bbox[0], y - bbox[1], bbox[2] - x - width, bbox[3] - y - height];
        dict.set("RD", rect_array(margins.map(|m| m.max(0.0))));
        dict.set("Rect", rect_array(bbox));
    } else if matches!(ann, Annotation::Ink(_)) {
        dict.set("Rect", rect_array(bbox));
    }
    dict.set("AP", dictionary! { "N" => Object::Reference(form_id) });
    Ok(Some(doc.add_object(Object::Dictionary(dict))))
}

pub fn preserved_annots_for_page(doc: &Document, page_id: ObjectId) -> Vec<Object> {
    page_annots(doc, page_id).into_iter().filter(|e| !is_editable_entry(doc, e)).collect()
}

pub fn write_iso_annotations_for_page(
    doc: &mut Document,
    page_id: ObjectId,
    page_num: u32,
    mut kept: Vec<Object>,
    annotations: &[Annotation],
) -> Result<(), String> {
    for (idx, ann) in annotations.iter().enumerate() {
        if let Some(id) = build_iso_annot(doc, page_id, page_num, idx, ann)? {
            kept.push(Object::Reference(id));
        }
    }

    let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
    if kept.is_empty() {
        page.remove(b"Annots");
    } else {
        page.set("Annots", Object::Array(kept));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pdf::sysfont;

    fn blank_doc() -> (Document, ObjectId) {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages", "Kids" => vec![page_id.into()], "Count" => 1,
            }),
        );
        let cat = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", cat);
        (doc, page_id)
    }

    #[test]
    fn writes_iso_annots_with_appearance_streams_and_preserves_links() {
        let (mut doc, page_id) = blank_doc();
        let link_id = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Link",
            "Rect" => vec![10.into(), 10.into(), 100.into(), 30.into()],
        });
        doc.get_object_mut(page_id).unwrap().as_dict_mut().unwrap().set("Annots", vec![Object::Reference(link_id)]);

        let anns = vec![
            Annotation::Highlight(HighlightAnnotation {
                page: 1,
                x: 50.0,
                y: 700.0,
                width: 120.0,
                height: 14.0,
                rects: vec![PdfRect { x: 50.0, y: 700.0, width: 120.0, height: 14.0 }],
                color: RgbColor { r: 254, g: 240, b: 138 },
                opacity: 0.55,
                style: HighlightStyle::Underline,
            }),
            Annotation::Rect(RectAnnotation {
                page: 1,
                x: 80.0,
                y: 500.0,
                width: 100.0,
                height: 60.0,
                color: RgbColor { r: 229, g: 57, b: 53 },
                stroke_width: 2.0,
                fill_color: None,
                opacity: Some(0.9),
                look: None,
                drawing: None,
            }),
            Annotation::Ink(InkAnnotation {
                page: 1,
                x: 100.0,
                y: 300.0,
                width: 80.0,
                height: 40.0,
                points: vec![[0.0, 0.0], [0.5, 0.8], [1.0, 1.0]],
                color: RgbColor { r: 0, g: 0, b: 0 },
                stroke_width: 3.0,
                fill_color: None,
                opacity: Some(1.0),
                arrow: false,
                pressures: Some(vec![0.3, 0.9, 0.4]),
                calligraphy: true,
                brush: None,
                look: None,
                drawing: None,
            }),
            Annotation::Note(NoteAnnotation::plain(
                1,
                PdfRect { x: 200.0, y: 400.0, width: 150.0, height: 100.0 },
                "Review café".into(),
                RgbColor { r: 253, g: 224, b: 71 },
            )),
        ];

        let kept = preserved_annots_for_page(&doc, page_id);
        write_iso_annotations_for_page(&mut doc, page_id, 1, kept, &anns).unwrap();

        let entries = page_annots(&doc, page_id);
        assert_eq!(entries.len(), 5, "1 preserved link + 4 ISO annots");

        let subtypes: Vec<String> = entries
            .iter()
            .filter_map(|e| page::as_dict(&doc, e))
            .filter_map(|d| d.get(b"Subtype").ok()?.as_name().ok())
            .map(|n| String::from_utf8_lossy(n).into_owned())
            .collect();
        assert_eq!(subtypes, vec!["Link", "Underline", "Square", "Ink", "Text"]);

        for entry in &entries[1..] {
            let dict = page::as_dict(&doc, entry).unwrap();
            assert_eq!(dict.get(b"F").unwrap().as_i64().unwrap(), FLAG_PRINT);
            let ap = dict.get(b"AP").unwrap().as_dict().unwrap();
            let form_id = ap.get(b"N").unwrap().as_reference().unwrap();
            let form = doc.get_object(form_id).unwrap().as_stream().unwrap();
            assert!(!form.content.is_empty());
        }

        let imported = read_iso_annotations(&doc, false);
        assert_eq!(imported.len(), 4);
        assert!(matches!(&imported[0], Annotation::Highlight(h) if h.style == HighlightStyle::Underline));
        assert!(matches!(&imported[3], Annotation::Note(n) if n.content == "Review café"));
    }

    #[test]
    fn imports_foreign_acrobat_annotations_and_skips_ez_owned_when_requested() {
        let (mut doc, page_id) = blank_doc();
        let foreign_strike = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "StrikeOut",
            "Rect" => vec![10.into(), 20.into(), 110.into(), 32.into()],
            "QuadPoints" => vec![10.into(), 32.into(), 110.into(), 32.into(), 10.into(), 20.into(), 110.into(), 20.into()],
            "C" => vec![Object::Real(1.0), Object::Real(0.0), Object::Real(0.0)],
            "CA" => Object::Real(0.8),
        });
        let foreign_freetext = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "FreeText",
            "Rect" => vec![50.into(), 100.into(), 250.into(), 140.into()],
            "Contents" => Object::string_literal("Acrobat note"),
            "DA" => Object::string_literal("/Times 16 Tf 0 0 1 rg"),
            "Q" => 1,
        });
        let ez_square = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Square",
            "NM" => Object::string_literal("EzAnnot-1-0"),
            "Rect" => vec![10.into(), 10.into(), 50.into(), 50.into()],
        });
        doc.get_object_mut(page_id).unwrap().as_dict_mut().unwrap().set(
            "Annots",
            vec![Object::Reference(foreign_strike), Object::Reference(foreign_freetext), Object::Reference(ez_square)],
        );

        let foreign_only = read_iso_annotations(&doc, true);
        assert_eq!(foreign_only.len(), 2);
        assert!(matches!(&foreign_only[0], Annotation::Highlight(h) if h.style == HighlightStyle::Strikeout));
        assert!(matches!(
            &foreign_only[1],
            Annotation::Text(t) if t.content == "Acrobat note" && t.font_family == FontFamily::Times && (t.font_size - 16.0).abs() < 0.01
        ));
    }

    #[test]
    fn a_folded_note_shows_its_bar_and_keeps_all_its_words() {
        let (mut doc, page_id) = blank_doc();
        let rect = PdfRect { x: 200.0, y: 400.0, width: 150.0, height: 100.0 };
        let mut note = NoteAnnotation::plain(1, rect, "Ask Paul".into(), RgbColor { r: 253, g: 224, b: 71 });
        note.title = Some("To check".into());
        note.folded = true;
        write_iso_annotations_for_page(&mut doc, page_id, 1, Vec::new(), &[Annotation::Note(note)]).unwrap();
        let entries = page_annots(&doc, page_id);
        let annot = page::as_dict(&doc, &entries[0]).unwrap();
        assert_eq!(numbers(&doc, annot.get(b"Rect").unwrap()).unwrap(), vec![200.0, 478.0, 350.0, 500.0]);
        assert_eq!(annot.get(b"Contents").unwrap().as_str().unwrap(), b"Ask Paul");
        assert_eq!(annot.get(b"Subj").unwrap().as_str().unwrap(), b"To check");
        assert!(!annot.get(b"Open").unwrap().as_bool().unwrap());
    }

    #[test]
    fn a_text_note_keeps_the_font_chosen_for_it() {
        let Some(family) = sysfont::FAMILIES.into_iter().find(|name| sysfont::find(name, false, false).is_some())
        else {
            return;
        };
        let note = |font_name: &str| {
            Annotation::Text(TextAnnotation {
                page: 1,
                x: 50.0,
                y: 500.0,
                width: 120.0,
                content: "Été".into(),
                color: RgbColor { r: 0, g: 0, b: 0 },
                font_size: 12.0,
                bold: false,
                italic: false,
                underline: false,
                strikethrough: false,
                alignment: TextAlignment::Left,
                font_family: FontFamily::Helvetica,
                font_name: Some(font_name.into()),
                background_color: None,
                cover: None,
            })
        };
        for (font_name, subtype) in [(family, b"Type0".as_slice()), ("No Such Font", b"Type1")] {
            let (mut doc, page_id) = blank_doc();
            write_iso_annotations_for_page(&mut doc, page_id, 1, Vec::new(), &[note(font_name)]).unwrap();
            let entries = page_annots(&doc, page_id);
            let annot = page::as_dict(&doc, &entries[0]).unwrap();
            assert!(annot.get(b"DA").unwrap().as_str().unwrap().starts_with(b"/Helv 12.00 Tf"));
            let look = annot.get(b"AP").unwrap().as_dict().unwrap().get(b"N").unwrap().as_reference().unwrap();
            let look = &doc.get_object(look).unwrap().as_stream().unwrap().dict;
            let resources = page::dictionary(&doc, look, b"Resources").unwrap();
            let fonts = page::dictionary(&doc, resources, b"Font").unwrap();
            let (_, font) = fonts.iter().next().unwrap();
            let font = page::as_dict(&doc, font).unwrap();
            assert_eq!(font.get(b"Subtype").unwrap().as_name().unwrap(), subtype, "{font_name}");
        }
    }

    fn shape(kind: &str, extra: serde_json::Value) -> Annotation {
        let mut v = serde_json::json!({
            "kind": kind, "page": 1, "x": 100.0, "y": 200.0, "width": 80.0, "height": 40.0,
            "color": { "r": 255, "g": 0, "b": 0 }, "strokeWidth": 4.0,
        });
        for (k, val) in extra.as_object().unwrap() {
            v[k] = val.clone();
        }
        serde_json::from_value(v).unwrap()
    }

    fn written(ann: Annotation) -> (Document, Dictionary, Stream) {
        let (mut doc, page_id) = blank_doc();
        write_iso_annotations_for_page(&mut doc, page_id, 1, Vec::new(), &[ann]).unwrap();
        let dict = page::as_dict(&doc, &page_annots(&doc, page_id)[0]).unwrap().clone();
        let form = dict.get(b"AP").unwrap().as_dict().unwrap().get(b"N").unwrap().as_reference().unwrap();
        let form = doc.get_object(form).unwrap().as_stream().unwrap().clone();
        (doc, dict, form)
    }

    fn ops_of(form: &Stream) -> String {
        String::from_utf8(form.decompressed_content().unwrap_or_else(|_| form.content.clone())).unwrap()
    }

    #[test]
    fn a_shape_keeps_its_size_in_other_programs() {
        for kind in ["rect", "circle"] {
            let (doc, dict, form) = written(shape(kind, serde_json::json!({})));
            let rect = page::rect(&doc, dict.get(b"Rect").unwrap()).unwrap();
            assert_eq!(rect, page::rect(&doc, form.dict.get(b"BBox").unwrap()).unwrap(), "{kind}");
            assert_eq!(numbers(&doc, dict.get(b"RD").unwrap()).unwrap(), vec![4.0; 4], "{kind}");
        }
    }

    #[test]
    fn a_drawing_replaces_the_plain_shape() {
        let drawing = serde_json::json!([
            { "lines": [[[100.0, 200.0], [190.0, 200.0], [190.0, 245.0]]], "closed": true, "stroke": { "r": 24, "g": 24, "b": 27 }, "width": 10.0 },
            { "lines": [[[100.0, 200.0], [150.0, 220.0]]], "stroke": { "r": 255, "g": 0, "b": 0 }, "width": 2.0, "dash": [6.0, 3.0], "opacity": 0.8 },
        ]);
        let extra = serde_json::json!({ "look": "cartoon", "drawing": drawing });
        let (doc, dict, form) = written(shape("rect", extra));
        assert_eq!(page::rect(&doc, dict.get(b"Rect").unwrap()).unwrap(), [94.0, 194.0, 196.0, 251.0]);
        let ops = ops_of(&form);
        assert!(ops.contains("100.00 200.00 m\n190.00 200.00 l\n190.00 245.00 l\nh\nS\n"), "{ops}");
        assert!(ops.contains("[6.00 3.00] 0 d"), "{ops}");
        assert!(ops.contains("/EzA80 gs"), "{ops}");
        assert!(!ops.contains(" re\n"), "{ops}");
    }

    #[test]
    fn a_see_through_drawing_is_one_group() {
        let drawing = serde_json::json!([
            { "lines": [[[100.0, 200.0], [190.0, 200.0], [190.0, 245.0]]], "closed": true, "fill": { "r": 255, "g": 0, "b": 0 } },
        ]);
        let points = serde_json::json!([[0.0, 0.0], [0.5, 1.0], [1.0, 1.0]]);
        let extra = serde_json::json!({ "points": points, "arrow": true, "opacity": 0.5, "drawing": drawing });
        let (doc, dict, form) = written(shape("ink", extra));
        assert_eq!(dict.get(b"Subtype").unwrap().as_name().unwrap(), b"Ink");
        assert_eq!(ops_of(&form), "q\n/EzA50 gs\n/EzDrawing Do\nQ\n");
        let resources = page::dictionary(&doc, &form.dict, b"Resources").unwrap();
        let inner = page::dictionary(&doc, resources, b"XObject").unwrap().get(b"EzDrawing").unwrap();
        let inner = page::resolve(&doc, inner).unwrap().as_stream().unwrap();
        assert!(inner.dict.has(b"Group"));
        assert!(ops_of(inner).contains("h\nf\n"));
    }

    #[test]
    fn a_drawing_is_not_stored_with_the_annotation() {
        let extra = serde_json::json!({ "look": "sketch", "drawing": [{ "lines": [[[1.0, 2.0], [3.0, 4.0]]] }] });
        let stored = serde_json::to_value(shape("rect", extra)).unwrap();
        assert_eq!(stored["look"], "sketch");
        assert!(stored.get("drawing").is_none());
        let unknown = serde_json::to_value(shape("circle", serde_json::json!({ "look": "neon" }))).unwrap();
        assert_eq!(unknown["look"], "clean");
    }
}
