use std::collections::HashSet;

use lopdf::content::Content;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};

use crate::pdf::text_cursor::TextCursor;

#[derive(Debug, Clone, Copy)]
pub struct Area {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl Area {
    pub fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Area { x0: x.min(x + width), y0: y.min(y + height), x1: x.max(x + width), y1: y.max(y + height) }
    }
}

const MAX_CONTENT: usize = 64 * 1024 * 1024;

fn is_covered(cursor: &TextCursor, areas: &[Area], width: f64) -> bool {
    let (sx, sy) = cursor.place(0.0, 0.0);
    let (ex, ey) = cursor.place(width, 0.0);
    let len = (ex - sx).hypot(ey - sy);
    areas.iter().any(|a| {
        let my = (sy + ey) / 2.0;
        if my < a.y0 || my > a.y1 {
            return false;
        }
        if len < 0.01 {
            return sx >= a.x0 && sx <= a.x1;
        }
        let (lo, hi) = (sx.min(ex), sx.max(ex));
        let inside = (hi.min(a.x1) - lo.max(a.x0)).max(0.0);
        inside >= (hi - lo) * 0.5
    })
}

pub fn erase_text(
    doc: &mut Document,
    page_id: ObjectId,
    areas: &[Area],
    keep: &HashSet<ObjectId>,
) -> Result<usize, String> {
    if areas.is_empty() {
        return Ok(0);
    }
    let streams = doc.get_page_contents(page_id);
    let (ours, theirs): (Vec<ObjectId>, Vec<ObjectId>) = streams.iter().partition(|id| keep.contains(id));
    if theirs.is_empty() {
        return Ok(0);
    }
    let mut data = Vec::new();
    for id in &theirs {
        let Ok(stream) = doc.get_object(*id).and_then(Object::as_stream) else { return Ok(0) };
        let bytes = if stream.dict.has(b"Filter") {
            match stream.decompressed_content_with_limit(MAX_CONTENT.saturating_sub(data.len())) {
                Ok(b) => b,
                Err(_) => return Ok(0),
            }
        } else {
            stream.content.clone()
        };
        data.extend_from_slice(&bytes);
        data.push(b'\n');
        if data.len() > MAX_CONTENT {
            return Ok(0);
        }
    }
    let Ok(content) = Content::decode(&data) else { return Ok(0) };
    if content.operations.iter().any(|op| op.operator == "BI") {
        return Ok(0);
    }

    let mut cursor = TextCursor::new(doc, page_id);
    let mut erased = 0;
    let mut ops = Vec::with_capacity(content.operations.len());
    for op in content.operations {
        cursor.follow(&op);
        let left = cursor.show(&op, |cursor, bytes, _| {
            let width = cursor.glyphs(bytes).iter().map(|g| g.advance).sum();
            let covered = is_covered(cursor, areas, width) && cursor.size().abs() > f64::EPSILON;
            cursor.advance(width);
            covered.then(|| {
                erased += 1;
                vec![cursor.gap(width)]
            })
        });
        match left {
            Some(left) => ops.extend(left),
            None => ops.push(op),
        }
    }
    if erased == 0 {
        return Ok(0);
    }

    let encoded = Content { operations: ops }.encode().map_err(|e| e.to_string())?;
    let mut stream = Stream::new(Dictionary::new(), encoded);
    let _ = stream.compress();
    let new_id = doc.add_object(Object::Stream(stream));
    let mut refs = vec![Object::Reference(new_id)];
    refs.extend(ours.into_iter().map(Object::Reference));
    let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
    page.set("Contents", Object::Array(refs));
    Ok(erased)
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    fn page_with(content: &str) -> (Document, ObjectId) {
        let mut doc = Document::with_version("1.7");
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica",
            "FirstChar" => 32,
            "Widths" => (32..=126).map(|_| Object::Integer(500)).collect::<Vec<_>>(),
        });
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.as_bytes().to_vec()));
        let pages_id = doc.new_object_id();
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
            "Contents" => content_id,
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

    fn text_of(doc: &Document, page_id: ObjectId) -> String {
        String::from_utf8_lossy(&doc.get_page_content(page_id)).into_owned()
    }

    #[test]
    fn removes_the_covered_line_and_keeps_the_others() {
        let (mut doc, page) = page_with("BT /F1 10 Tf 100 500 Td (Secret) Tj 0 -20 Td (Public) Tj ET");
        let n = erase_text(&mut doc, page, &[Area::new(99.0, 497.0, 32.0, 12.0)], &HashSet::new()).unwrap();
        assert_eq!(n, 1);
        let s = text_of(&doc, page);
        assert!(!s.contains("Secret"), "{s}");
        assert!(s.contains("Public"), "{s}");
    }

    #[test]
    fn keeps_the_rest_of_a_line_in_place() {
        let (mut doc, page) = page_with("BT /F1 10 Tf 1 0 0 1 100 500 Tm [(Hello ) -200 (world)] TJ ET");
        erase_text(&mut doc, page, &[Area::new(99.0, 497.0, 31.0, 12.0)], &HashSet::new()).unwrap();
        let s = text_of(&doc, page);
        assert!(!s.contains("Hello"), "{s}");
        assert!(s.contains("world"), "{s}");
        assert!(s.contains("-300"), "the removed string becomes a 300 move: {s}");
    }

    #[test]
    fn follows_the_transform_and_leaves_other_streams() {
        let (mut doc, page) = page_with("q 1 0 0 1 50 50 cm BT /F1 10 Tf 50 450 Td (Moved) Tj ET Q");
        let layer = doc.add_object(Stream::new(dictionary! {}, b"BT /F1 10 Tf 100 500 Td (Mine) Tj ET".to_vec()));
        let original = doc.get_page_contents(page)[0];
        doc.get_object_mut(page)
            .and_then(Object::as_dict_mut)
            .unwrap()
            .set("Contents", vec![original.into(), layer.into()]);
        let keep: HashSet<ObjectId> = [layer].into_iter().collect();
        let n = erase_text(&mut doc, page, &[Area::new(99.0, 497.0, 30.0, 12.0)], &keep).unwrap();
        assert_eq!(n, 1);
        let s = text_of(&doc, page);
        assert!(!s.contains("Moved"), "{s}");
        assert!(s.contains("Mine"), "our own layer stays: {s}");
    }

    #[test]
    fn leaves_text_outside_the_areas_alone() {
        let (mut doc, page) = page_with("BT /F1 10 Tf 100 500 Td (Keep) Tj ET");
        let before = doc.get_page_contents(page);
        assert_eq!(erase_text(&mut doc, page, &[Area::new(300.0, 100.0, 20.0, 10.0)], &HashSet::new()).unwrap(), 0);
        assert_eq!(doc.get_page_contents(page), before);
    }

    fn page_with_font(content: &str, font: Dictionary) -> (Document, ObjectId) {
        let (mut doc, page) = page_with(content);
        let font_id = doc.add_object(font);
        let page_dict = doc.get_object_mut(page).unwrap().as_dict_mut().unwrap();
        page_dict.set("Resources", dictionary! { "Font" => dictionary! { "F1" => font_id } });
        (doc, page)
    }

    #[test]
    fn erases_only_the_covered_line_of_a_two_byte_font() {
        let content = "BT /F1 10 Tf 100 500 Td <00010002> Tj 0 -20 Td <000A000B> Tj ET";
        let (mut doc, page) = page_with_font(
            content,
            dictionary! { "Type" => "Font", "Subtype" => "Type0", "BaseFont" => "Noto", "DescendantFonts" => vec![Object::Dictionary(dictionary! { "DW" => 500 })] },
        );
        let mostly_outside = Area::new(96.0, 497.0, 7.0, 12.0);
        assert_eq!(erase_text(&mut doc, page, &[mostly_outside], &HashSet::new()).unwrap(), 0);
        let n = erase_text(&mut doc, page, &[Area::new(99.0, 497.0, 12.0, 12.0)], &HashSet::new()).unwrap();
        assert_eq!(n, 1);
        let content = Content::decode(&doc.get_page_content(page)).unwrap();
        let strings: Vec<Vec<u8>> = content
            .operations
            .iter()
            .flat_map(|op| op.operands.iter())
            .flat_map(|o| match o {
                Object::Array(a) => a.clone(),
                other => vec![other.clone()],
            })
            .filter_map(|o| if let Object::String(b, _) = o { Some(b) } else { None })
            .collect();
        assert_eq!(strings, vec![vec![0, 10, 0, 11]]);
    }

    #[test]
    fn finds_raised_text_where_it_is_drawn() {
        let content = "BT /F1 10 Tf 100 500 Td (Base) Tj 6 Ts (Note) Tj ET";
        let (mut doc, page) = page_with(content);
        let raised = Area::new(119.0, 503.0, 24.0, 8.0);
        assert_eq!(erase_text(&mut doc, page, &[raised], &HashSet::new()).unwrap(), 1);
        let s = text_of(&doc, page);
        assert!(s.contains("Base") && !s.contains("Note"), "{s}");
    }

    #[test]
    fn follows_line_operators_to_find_each_line() {
        let content = "BT /F1 10 Tf 14 TL 100 500 Td (Keep) Tj T* (Lose) Tj (Gone) ' 2 1 (Also) \" 0 -14 TD (Stay) Tj T* (Last) Tj ET";
        let (mut doc, page) = page_with(content);
        let n = erase_text(
            &mut doc,
            page,
            &[
                Area::new(99.0, 483.0, 30.0, 12.0),
                Area::new(99.0, 469.0, 30.0, 12.0),
                Area::new(99.0, 455.0, 30.0, 12.0),
            ],
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(n, 3);
        let s = text_of(&doc, page);
        for kept in ["Keep", "Stay", "Last"] {
            assert!(s.contains(kept), "{kept} missing: {s}");
        }
        for gone in ["Lose", "Gone", "Also"] {
            assert!(!s.contains(gone), "{gone} still there: {s}");
        }
        assert!(s.contains("Tw") && s.contains("Tc"), "the \\\" spacing is kept: {s}");
    }

    #[test]
    fn leaves_pages_it_cannot_safely_rewrite() {
        let (mut doc, page) = page_with("BT /F1 10 Tf 100 500 Td (Secret) Tj ET");
        assert_eq!(erase_text(&mut doc, page, &[], &HashSet::new()).unwrap(), 0);
        let contents = doc.get_page_contents(page);
        let keep: HashSet<ObjectId> = contents.iter().copied().collect();
        assert_eq!(erase_text(&mut doc, page, &[Area::new(0.0, 0.0, 600.0, 800.0)], &keep).unwrap(), 0);

        let (mut doc, page) = page_with("BT /F1 10 Tf 100 500 Td (Secret) Tj ET BI /W 1 /H 1 /CS /G /BPC 8 ID \x00 EI");
        assert_eq!(erase_text(&mut doc, page, &[Area::new(0.0, 0.0, 600.0, 800.0)], &HashSet::new()).unwrap(), 0);
        assert!(text_of(&doc, page).contains("Secret"));
    }
}
