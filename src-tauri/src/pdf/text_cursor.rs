use std::collections::BTreeMap;

use lopdf::content::Operation;
use lopdf::{Dictionary, Document, Object, ObjectId, StringFormat};

use crate::pdf::page;

pub type Matrix = [f64; 6];
pub const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

pub fn mul(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

pub fn apply(m: &Matrix, x: f64, y: f64) -> (f64, f64) {
    (x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5])
}

pub fn nums<const N: usize>(ops: &[Object]) -> Option<[f64; N]> {
    if ops.len() < N {
        return None;
    }
    let mut out = [0.0; N];
    for (i, o) in ops[ops.len() - N..].iter().enumerate() {
        out[i] = page::number(o)?;
    }
    Some(out)
}

struct FontMetrics {
    positions_known: bool,
    two_byte: bool,
    simple: BTreeMap<u32, f64>,
    cid: Vec<(u32, u32, f64)>,
    default: f64,
}

impl FontMetrics {
    fn unknown() -> Self {
        FontMetrics {
            positions_known: false,
            two_byte: false,
            simple: BTreeMap::new(),
            cid: Vec::new(),
            default: 500.0,
        }
    }

    fn of(doc: &Document, font: &Dictionary) -> Self {
        let deref = |o: &Object| page::resolve(doc, o).cloned();
        let subtype = font.get(b"Subtype").and_then(Object::as_name).ok();
        if subtype == Some(b"Type0".as_slice()) {
            let positions_known = font.get(b"Encoding").and_then(Object::as_name).is_ok_and(|n| n == b"Identity-H");
            let mut m = FontMetrics {
                positions_known,
                two_byte: true,
                simple: BTreeMap::new(),
                cid: Vec::new(),
                default: 1000.0,
            };
            let descendant = font
                .get(b"DescendantFonts")
                .ok()
                .and_then(deref)
                .and_then(|a| a.as_array().ok().and_then(|a| a.first().cloned()))
                .and_then(|d| deref(&d))
                .and_then(|d| d.as_dict().ok().cloned());
            if let Some(d) = descendant {
                if let Some(dw) = d.get(b"DW").ok().and_then(page::number) {
                    m.default = dw;
                }
                if let Some(Object::Array(arr)) = d.get(b"W").ok().and_then(deref) {
                    let mut i = 0;
                    while i < arr.len() {
                        let Some(first) = page::number(&arr[i]) else { break };
                        match arr.get(i + 1).and_then(deref) {
                            Some(Object::Array(list)) => {
                                for (k, v) in list.iter().enumerate() {
                                    if let Some(v) = page::number(v) {
                                        let c = first as u32 + k as u32;
                                        m.cid.push((c, c, v));
                                    }
                                }
                                i += 2;
                            }
                            Some(last) => {
                                if let (Some(last), Some(v)) =
                                    (page::number(&last), arr.get(i + 2).and_then(page::number))
                                {
                                    m.cid.push((first as u32, last as u32, v));
                                }
                                i += 3;
                            }
                            None => break,
                        }
                    }
                }
            }
            return m;
        }
        let positions_known = subtype != Some(b"Type3".as_slice())
            && page::resolve(doc, font.get(b"Widths").unwrap_or(&Object::Null)).is_some_and(|w| w.as_array().is_ok());
        let mut m =
            FontMetrics { positions_known, two_byte: false, simple: BTreeMap::new(), cid: Vec::new(), default: 500.0 };
        let first = font.get(b"FirstChar").ok().and_then(page::number).unwrap_or(0.0) as u32;
        if let Some(Object::Array(arr)) = font.get(b"Widths").ok().and_then(deref) {
            for (k, v) in arr.iter().enumerate() {
                if let Some(v) = deref(v).as_ref().and_then(page::number) {
                    m.simple.insert(first + k as u32, v);
                }
            }
        }
        if let Some(mw) = font
            .get(b"FontDescriptor")
            .ok()
            .and_then(deref)
            .and_then(|d| d.as_dict().ok().and_then(|d| d.get(b"MissingWidth").ok().and_then(page::number)))
        {
            m.default = mw;
        }
        m
    }

    fn width(&self, code: u32) -> f64 {
        if self.two_byte {
            self.cid.iter().find(|(a, b, _)| *a <= code && code <= *b).map(|(_, _, w)| *w).unwrap_or(self.default)
        } else {
            self.simple.get(&code).copied().unwrap_or(self.default)
        }
    }
}

#[derive(Clone)]
struct TextState {
    font: Option<Vec<u8>>,
    size: f64,
    char_space: f64,
    word_space: f64,
    scale: f64,
    leading: f64,
    rise: f64,
}

impl Default for TextState {
    fn default() -> Self {
        TextState { font: None, size: 0.0, char_space: 0.0, word_space: 0.0, scale: 1.0, leading: 0.0, rise: 0.0 }
    }
}

pub struct Glyph {
    pub code: Vec<u8>,
    pub advance: f64,
}

pub struct TextCursor<'a> {
    doc: &'a Document,
    fonts: BTreeMap<Vec<u8>, &'a Dictionary>,
    metrics: BTreeMap<Vec<u8>, FontMetrics>,
    stack: Vec<(Matrix, TextState)>,
    state: TextState,
    line: Matrix,
    text: Matrix,
    pub ctm: Matrix,
}

impl<'a> TextCursor<'a> {
    pub fn new(doc: &'a Document, page_id: ObjectId) -> Self {
        TextCursor {
            doc,
            fonts: doc.get_page_fonts(page_id).unwrap_or_default(),
            metrics: BTreeMap::new(),
            stack: Vec::new(),
            state: TextState::default(),
            line: IDENTITY,
            text: IDENTITY,
            ctm: IDENTITY,
        }
    }

    pub fn size(&self) -> f64 {
        self.state.size
    }

    pub fn positions_known(&mut self) -> bool {
        self.metrics().positions_known
    }

    pub fn glyphs(&mut self, bytes: &[u8]) -> Vec<Glyph> {
        let (size, char_space, word_space) = (self.state.size, self.state.char_space, self.state.word_space);
        let metrics = self.metrics();
        let two_byte = metrics.two_byte;
        bytes
            .chunks(if two_byte { 2 } else { 1 })
            .map(|raw| {
                let code = raw.iter().fold(0, |code, &b| code << 8 | u32::from(b));
                let space = if !two_byte && code == 32 { word_space } else { 0.0 };
                Glyph { code: raw.to_vec(), advance: metrics.width(code) / 1000.0 * size + char_space + space }
            })
            .collect()
    }

    pub fn place(&self, along: f64, above: f64) -> (f64, f64) {
        apply(&mul(&self.text, &self.ctm), along * self.state.scale, above + self.state.rise)
    }

    pub fn advance(&mut self, along: f64) {
        self.text = mul(&[1.0, 0.0, 0.0, 1.0, along * self.state.scale, 0.0], &self.text);
    }

    pub fn gap(&self, along: f64) -> Object {
        Object::Real(-(along * 1000.0 / self.state.size))
    }

    pub fn follow(&mut self, op: &Operation) {
        let o = &op.operands;
        let value = |default: f64| nums::<1>(o).map_or(default, |v| v[0]);
        match op.operator.as_str() {
            "q" => self.stack.push((self.ctm, self.state.clone())),
            "Q" => {
                if let Some((ctm, state)) = self.stack.pop() {
                    self.ctm = ctm;
                    self.state = state;
                }
            }
            "cm" => {
                if let Some(m) = nums::<6>(o) {
                    self.ctm = mul(&m, &self.ctm);
                }
            }
            "BT" => self.start_line(IDENTITY),
            "Tf" => {
                if let (Some(Object::Name(name)), Some(size)) = (o.first(), o.get(1).and_then(page::number)) {
                    self.state.font = Some(name.clone());
                    self.state.size = size;
                }
            }
            "Tc" => self.state.char_space = value(0.0),
            "Tw" => self.state.word_space = value(0.0),
            "Tz" => self.state.scale = value(100.0) / 100.0,
            "TL" => self.state.leading = value(0.0),
            "Ts" => self.state.rise = value(0.0),
            "Td" | "TD" => {
                if let Some([tx, ty]) = nums::<2>(o) {
                    if op.operator == "TD" {
                        self.state.leading = -ty;
                    }
                    self.start_line(mul(&[1.0, 0.0, 0.0, 1.0, tx, ty], &self.line));
                }
            }
            "Tm" => {
                if let Some(m) = nums::<6>(o) {
                    self.start_line(m);
                }
            }
            "T*" => self.next_line(),
            _ => {}
        }
    }

    pub fn show(
        &mut self,
        op: &Operation,
        mut cut: impl FnMut(&mut Self, &[u8], StringFormat) -> Option<Vec<Object>>,
    ) -> Option<Vec<Operation>> {
        let o = &op.operands;
        let mut before = Vec::new();
        let parts = match op.operator.as_str() {
            "Tj" | "'" | "\"" => {
                if op.operator == "\"" {
                    if let Some([word_space, char_space]) = o.get(..2).and_then(nums::<2>) {
                        self.state.word_space = word_space;
                        self.state.char_space = char_space;
                        before.push(Operation::new("Tw", vec![o[0].clone()]));
                        before.push(Operation::new("Tc", vec![o[1].clone()]));
                    }
                }
                if op.operator != "Tj" {
                    self.next_line();
                    before.push(Operation::new("T*", vec![]));
                }
                let Some(Object::String(bytes, format)) = o.last() else { return None };
                cut(self, bytes, *format)?
            }
            "TJ" => {
                let Some(Object::Array(items)) = o.first() else { return None };
                let mut parts = Vec::with_capacity(items.len());
                let mut changed = false;
                for item in items {
                    if let Object::String(bytes, format) = item {
                        if let Some(left) = cut(self, bytes, *format) {
                            changed = true;
                            parts.extend(left);
                            continue;
                        }
                    } else if let Some(n) = page::number(item) {
                        self.advance(-n / 1000.0 * self.state.size);
                    }
                    parts.push(item.clone());
                }
                if !changed {
                    return None;
                }
                parts
            }
            _ => return None,
        };
        if !parts.is_empty() {
            before.push(Operation::new("TJ", vec![Object::Array(parts)]));
        }
        Some(before)
    }

    fn metrics(&mut self) -> &FontMetrics {
        let key = self.state.font.clone().unwrap_or_default();
        if !self.metrics.contains_key(&key) {
            let metrics =
                self.fonts.get(&key).map_or_else(FontMetrics::unknown, |font| FontMetrics::of(self.doc, font));
            self.metrics.insert(key.clone(), metrics);
        }
        &self.metrics[&key]
    }

    fn start_line(&mut self, at: Matrix) {
        self.line = at;
        self.text = at;
    }

    fn next_line(&mut self) {
        self.start_line(mul(&[1.0, 0.0, 0.0, 1.0, 0.0, -self.state.leading], &self.line));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::content::Content;
    use lopdf::dictionary;

    fn walk(content: &str) -> Vec<(f64, f64)> {
        let mut doc = Document::with_version("1.7");
        let font = doc.add_object(dictionary! {
            "Type" => "Font", "Subtype" => "TrueType", "FirstChar" => 65, "Widths" => vec![500.into(), 1000.into()],
        });
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page", "Resources" => dictionary! { "Font" => dictionary! { "F1" => font } },
        });
        let mut cursor = TextCursor::new(&doc, page_id);
        let mut starts = Vec::new();
        for op in Content::decode(content.as_bytes()).unwrap().operations {
            cursor.follow(&op);
            let changed = cursor.show(&op, |cursor, bytes, _| {
                starts.push(cursor.place(0.0, 0.0));
                let width: f64 = cursor.glyphs(bytes).iter().map(|g| g.advance).sum();
                cursor.advance(width);
                None
            });
            assert!(changed.is_none());
        }
        starts.push(cursor.place(0.0, 0.0));
        starts
    }

    #[test]
    fn follows_widths_spacing_scale_and_rise() {
        assert_eq!(walk("BT /F1 10 Tf 100 200 Td (AB) Tj ET"), [(100.0, 200.0), (115.0, 200.0)]);
        assert_eq!(walk("BT /F1 10 Tf 2 Tc 50 Tz 5 Ts 100 200 Td (AB) Tj ET"), [(100.0, 205.0), (109.5, 205.0)]);
        assert_eq!(walk("BT /F1 10 Tf [(A) -1000 (B)] TJ ET"), [(0.0, 0.0), (15.0, 0.0), (25.0, 0.0)]);
    }

    #[test]
    fn follows_lines_and_the_graphics_state() {
        let lines = walk("q 2 0 0 2 0 0 cm BT /F1 10 Tf 12 TL 10 50 Td (A) Tj (B) ' ET Q BT (A) Tj ET");
        assert_eq!(lines, [(20.0, 100.0), (20.0, 76.0), (0.0, 0.0), (0.0, 0.0)]);
    }

    #[test]
    fn rebuilds_a_line_operator_without_its_text() {
        let doc = Document::with_version("1.7");
        let mut cursor = TextCursor::new(&doc, (1, 0));
        let ops = Content::decode(b"3 1 (secret) \"").unwrap().operations;
        let left = cursor.show(&ops[0], |_, _, _| Some(Vec::new())).unwrap();
        let names: Vec<&str> = left.iter().map(|op| op.operator.as_str()).collect();
        assert_eq!(names, ["Tw", "Tc", "T*"]);
    }

    #[test]
    fn measures_two_byte_fonts_from_their_widths() {
        let mut doc = Document::with_version("1.7");
        let widths = doc.add_object(Object::Array(vec![
            1.into(),
            Object::Array(vec![600.into(), 700.into()]),
            10.into(),
            20.into(),
            400.into(),
        ]));
        let descendant =
            doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "CIDFontType2", "DW" => 1000, "W" => widths });
        let font = dictionary! { "Type" => "Font", "Subtype" => "Type0", "BaseFont" => "Noto", "DescendantFonts" => vec![descendant.into()] };
        let w = FontMetrics::of(&doc, &font);
        assert!(w.two_byte);
        assert_eq!(w.width(1), 600.0);
        assert_eq!(w.width(2), 700.0);
        assert_eq!(w.width(15), 400.0);
        assert_eq!(w.width(99), 1000.0);
    }

    #[test]
    fn simple_fonts_fall_back_to_the_missing_width() {
        let mut doc = Document::with_version("1.7");
        let widths = doc.add_object(Object::Array(vec![250.into(), Object::Real(333.5)]));
        let descriptor = doc.add_object(dictionary! { "MissingWidth" => 777 });
        let font = dictionary! { "Subtype" => "TrueType", "FirstChar" => 65, "Widths" => widths, "FontDescriptor" => descriptor };
        let w = FontMetrics::of(&doc, &font);
        assert!(!w.two_byte);
        assert_eq!(w.width(65), 250.0);
        assert_eq!(w.width(66), 333.5);
        assert_eq!(w.width(67), 777.0);
    }
}
