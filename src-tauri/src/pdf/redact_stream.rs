use std::collections::{BTreeMap, HashSet};
use std::io::Cursor;

use lopdf::content::{Content, Operation};
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream, StringFormat};
use serde::Deserialize;

use crate::pdf::{page, undrawn, writer};

const MAX_CONTENT: usize = 64 * 1024 * 1024;
const MAX_IMAGE_PIXELS: u64 = 40_000_000;
const MAX_BACKGROUND_PATH_OPS: usize = 16;
const REPLACEMENT_TEXT: [&[u8]; 3] = [b"ActualText", b"Alt", b"E"];

type Matrix = [f64; 6];
const IDENTITY: Matrix = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RedactMark {
    pub page: u32,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub shape: Option<String>,
    #[serde(default)]
    pub points: Option<Vec<[f64; 2]>>,
    #[serde(default)]
    pub text: Option<String>,
}

impl RedactMark {
    pub fn bbox(&self) -> [f64; 4] {
        let x0 = self.x.min(self.x + self.width);
        let y0 = self.y.min(self.y + self.height);
        let x1 = self.x.max(self.x + self.width);
        let y1 = self.y.max(self.y + self.height);
        [x0, y0, x1, y1]
    }

    pub fn shape_kind(&self) -> &str {
        self.shape.as_deref().unwrap_or("rect")
    }

    fn polygon(&self) -> Option<Vec<[f64; 2]>> {
        let pts = self.points.as_ref()?;
        if pts.len() < 3 {
            return None;
        }
        Some(pts.iter().map(|&[u, v]| [self.x + u * self.width, self.y + v * self.height]).collect())
    }

    pub fn contains_point(&self, px: f64, py: f64) -> bool {
        let [x0, y0, x1, y1] = self.bbox();
        if px < x0 || px > x1 || py < y0 || py > y1 {
            return false;
        }
        match self.shape_kind() {
            "ellipse" => {
                let rx = (x1 - x0) / 2.0;
                let ry = (y1 - y0) / 2.0;
                if rx <= 1e-6 || ry <= 1e-6 {
                    return false;
                }
                let nx = (px - (x0 + rx)) / rx;
                let ny = (py - (y0 + ry)) / ry;
                nx * nx + ny * ny <= 1.0
            }
            "lasso" | "poly" => match self.polygon() {
                Some(poly) => point_in_polygon(px, py, &poly),
                None => true,
            },
            _ => true,
        }
    }

    pub fn intersects_rect(&self, rx0: f64, ry0: f64, rx1: f64, ry1: f64) -> bool {
        let [x0, y0, x1, y1] = self.bbox();
        let (ax0, ax1) = (rx0.min(rx1), rx0.max(rx1));
        let (ay0, ay1) = (ry0.min(ry1), ry0.max(ry1));
        if ax1 < x0 || ax0 > x1 || ay1 < y0 || ay0 > y1 {
            return false;
        }
        match self.shape_kind() {
            "rect" => true,
            "ellipse" => {
                let cx = (x0 + x1) / 2.0;
                let cy = (y0 + y1) / 2.0;
                let nearest_x = cx.clamp(ax0, ax1);
                let nearest_y = cy.clamp(ay0, ay1);
                self.contains_point(nearest_x, nearest_y)
            }
            "lasso" | "poly" => {
                let Some(poly) = self.polygon() else { return true };
                let cx = (ax0 + ax1) / 2.0;
                let cy = (ay0 + ay1) / 2.0;
                if point_in_polygon(cx, cy, &poly)
                    || point_in_polygon(ax0, ay0, &poly)
                    || point_in_polygon(ax1, ay0, &poly)
                    || point_in_polygon(ax0, ay1, &poly)
                    || point_in_polygon(ax1, ay1, &poly)
                {
                    return true;
                }
                poly.iter().any(|&[px, py]| px >= ax0 && px <= ax1 && py >= ay0 && py <= ay1)
            }
            _ => true,
        }
    }

    pub fn fill_ops(&self) -> String {
        let [x0, y0, x1, y1] = self.bbox();
        let w = x1 - x0;
        let h = y1 - y0;
        if w <= 0.0 || h <= 0.0 {
            return String::new();
        }
        match self.shape_kind() {
            "ellipse" => {
                const K: f64 = 0.5522847498;
                let cx = (x0 + x1) / 2.0;
                let cy = (y0 + y1) / 2.0;
                let rx = w / 2.0;
                let ry = h / 2.0;
                let kx = rx * K;
                let ky = ry * K;
                format!(
                    "q\n0 0 0 rg\n{:.4} {:.4} m\n{:.4} {:.4} {:.4} {:.4} {:.4} {:.4} c\n{:.4} {:.4} {:.4} {:.4} {:.4} {:.4} c\n{:.4} {:.4} {:.4} {:.4} {:.4} {:.4} c\n{:.4} {:.4} {:.4} {:.4} {:.4} {:.4} c\nf\nQ\n",
                    cx, y1,
                    cx + kx, y1, x1, cy + ky, x1, cy,
                    x1, cy - ky, cx + kx, y0, cx, y0,
                    cx - kx, y0, x0, cy - ky, x0, cy,
                    x0, cy + ky, cx - kx, y1, cx, y1,
                )
            }
            "lasso" | "poly" => {
                if let Some(poly) = self.polygon() {
                    let mut s = String::from("q\n0 0 0 rg\n");
                    for (i, &[px, py]) in poly.iter().enumerate() {
                        let cmd = if i == 0 { "m" } else { "l" };
                        s.push_str(&format!("{px:.4} {py:.4} {cmd}\n"));
                    }
                    s.push_str("h\nf\nQ\n");
                    return s;
                }
                format!("q\n0 0 0 rg\n{x0:.4} {y0:.4} {w:.4} {h:.4} re\nf\nQ\n")
            }
            _ => format!("q\n0 0 0 rg\n{x0:.4} {y0:.4} {w:.4} {h:.4} re\nf\nQ\n"),
        }
    }
}

fn point_in_polygon(px: f64, py: f64, poly: &[[f64; 2]]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n.saturating_sub(1);
    for i in 0..n {
        let [xi, yi] = poly[i];
        let [xj, yj] = poly[j];
        let crosses = (yi > py) != (yj > py);
        if crosses {
            let x_int = (xj - xi) * (py - yi) / (yj - yi) + xi;
            if px < x_int {
                inside = !inside;
            }
        }
        j = i;
    }
    inside
}

fn mul(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn apply(m: &Matrix, x: f64, y: f64) -> (f64, f64) {
    (x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5])
}

fn num(o: &Object) -> Option<f64> {
    match o {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(r) => Some(*r),
        _ => None,
    }
}

fn nums<const N: usize>(ops: &[Object]) -> Option<[f64; N]> {
    if ops.len() < N {
        return None;
    }
    let mut out = [0.0; N];
    for (i, o) in ops[ops.len() - N..].iter().enumerate() {
        out[i] = num(o)?;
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
    fn of(doc: &Document, font: &Dictionary) -> Self {
        let deref = |o: &Object| -> Option<Object> {
            match o {
                Object::Reference(id) => doc.get_object(*id).ok().cloned(),
                other => Some(other.clone()),
            }
        };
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
                if let Some(dw) = d.get(b"DW").ok().and_then(num) {
                    m.default = dw;
                }
                if let Some(Object::Array(arr)) = d.get(b"W").ok().and_then(deref) {
                    let mut i = 0;
                    while i < arr.len() {
                        let Some(first) = num(&arr[i]) else { break };
                        match arr.get(i + 1).and_then(deref) {
                            Some(Object::Array(list)) => {
                                for (k, v) in list.iter().enumerate() {
                                    if let Some(v) = num(v) {
                                        let c = first as u32 + k as u32;
                                        m.cid.push((c, c, v));
                                    }
                                }
                                i += 2;
                            }
                            Some(last) => {
                                if let (Some(last), Some(v)) = (num(&last), arr.get(i + 2).and_then(num)) {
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
        let first = font.get(b"FirstChar").ok().and_then(num).unwrap_or(0.0) as u32;
        if let Some(Object::Array(arr)) = font.get(b"Widths").ok().and_then(deref) {
            for (k, v) in arr.iter().enumerate() {
                if let Some(v) = deref(v).as_ref().and_then(num) {
                    m.simple.insert(first + k as u32, v);
                }
            }
        }
        if let Some(mw) = font
            .get(b"FontDescriptor")
            .ok()
            .and_then(deref)
            .and_then(|d| d.as_dict().ok().and_then(|d| d.get(b"MissingWidth").ok().and_then(num)))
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

struct ImageEdit {
    xobject_id: ObjectId,
    ctm: Matrix,
}

struct MarkedContent {
    op_index: usize,
    lost_content: bool,
}

struct PageWalker<'a> {
    doc: &'a Document,
    fonts: BTreeMap<Vec<u8>, &'a Dictionary>,
    xobjects: BTreeMap<Vec<u8>, ObjectId>,
    metrics: BTreeMap<Vec<u8>, FontMetrics>,
    marks: &'a [RedactMark],
    page_area: f64,
    ctm: Matrix,
    stack: Vec<(Matrix, TextState)>,
    ts: TextState,
    tm: Matrix,
    tlm: Matrix,
    path_ops: Vec<Operation>,
    path_bounds: Option<[f64; 4]>,
    image_edits: Vec<(usize, ImageEdit)>,
    stale_properties: Vec<Vec<u8>>,
    needs_fallback: bool,
    open_marked_content: Vec<MarkedContent>,
}

impl<'a> PageWalker<'a> {
    fn metrics(&mut self) -> &FontMetrics {
        let key = self.ts.font.clone().unwrap_or_default();
        if !self.metrics.contains_key(&key) {
            let m = match self.fonts.get(&key) {
                Some(f) => FontMetrics::of(self.doc, f),
                None => FontMetrics {
                    positions_known: false,
                    two_byte: false,
                    simple: BTreeMap::new(),
                    cid: Vec::new(),
                    default: 500.0,
                },
            };
            self.metrics.insert(key.clone(), m);
        }
        &self.metrics[&key]
    }

    fn shift(&mut self, tx: f64) {
        self.tm = mul(&[1.0, 0.0, 0.0, 1.0, tx * self.ts.scale, 0.0], &self.tm);
    }

    fn next_line(&mut self) {
        self.tlm = mul(&[1.0, 0.0, 0.0, 1.0, 0.0, -self.ts.leading], &self.tlm);
        self.tm = self.tlm;
    }

    fn glyph_hits(&self, adv: f64) -> bool {
        let m = mul(&self.tm, &self.ctm);
        let size = self.ts.size.abs().max(1.0);
        let ascent = size * 0.85;
        let descent = size * 0.25;
        let rise = self.ts.rise;
        let dx = adv * self.ts.scale;
        let corners = [
            apply(&m, 0.0, rise - descent),
            apply(&m, dx, rise - descent),
            apply(&m, dx, rise + ascent),
            apply(&m, 0.0, rise + ascent),
        ];
        let x0 = corners.iter().map(|c| c.0).fold(f64::INFINITY, f64::min);
        let x1 = corners.iter().map(|c| c.0).fold(f64::NEG_INFINITY, f64::max);
        let y0 = corners.iter().map(|c| c.1).fold(f64::INFINITY, f64::min);
        let y1 = corners.iter().map(|c| c.1).fold(f64::NEG_INFINITY, f64::max);
        let cx = (x0 + x1) / 2.0;
        let cy = (y0 + y1) / 2.0;
        self.marks.iter().any(|mk| mk.contains_point(cx, cy) || mk.intersects_rect(x0, y0, x1, y1))
    }

    fn split_string(&mut self, bytes: &[u8], format: StringFormat) -> (Vec<Object>, bool) {
        if !self.metrics().positions_known {
            self.needs_fallback = true;
            return (Vec::new(), false);
        }
        let (size, cs, ws) = (self.ts.size, self.ts.char_space, self.ts.word_space);
        let (two_byte, glyphs): (bool, Vec<(Vec<u8>, f64)>) = {
            let m = self.metrics();
            let two = m.two_byte;
            let list = if two {
                bytes
                    .chunks(2)
                    .map(|c| {
                        let code = if c.len() == 2 { u32::from(c[0]) << 8 | u32::from(c[1]) } else { u32::from(c[0]) };
                        let adv = m.width(code) / 1000.0 * size + cs;
                        (c.to_vec(), adv)
                    })
                    .collect()
            } else {
                bytes
                    .iter()
                    .map(|&b| {
                        let code = u32::from(b);
                        let adv = m.width(code) / 1000.0 * size + cs + if b == 32 { ws } else { 0.0 };
                        (vec![b], adv)
                    })
                    .collect()
            };
            (two, list)
        };
        let _ = two_byte;

        let mut parts: Vec<Object> = Vec::new();
        let mut kept_buf: Vec<u8> = Vec::new();
        let mut skipped_adv = 0.0;
        let mut any_removed = false;

        for (raw, adv) in glyphs {
            let hit = self.glyph_hits(adv);
            self.shift(adv);
            if hit && size.abs() > f64::EPSILON {
                any_removed = true;
                if !kept_buf.is_empty() {
                    parts.push(Object::String(std::mem::take(&mut kept_buf), format));
                }
                skipped_adv += adv;
            } else {
                if skipped_adv.abs() > 1e-6 && size.abs() > f64::EPSILON {
                    parts.push(Object::Real(-(skipped_adv * 1000.0 / size)));
                    skipped_adv = 0.0;
                }
                kept_buf.extend_from_slice(&raw);
            }
        }
        if !kept_buf.is_empty() {
            parts.push(Object::String(kept_buf, format));
        }
        if skipped_adv.abs() > 1e-6 && size.abs() > f64::EPSILON {
            parts.push(Object::Real(-(skipped_adv * 1000.0 / size)));
        }
        (parts, any_removed)
    }

    fn extend_path_bounds(&mut self, x: f64, y: f64) {
        let (px, py) = apply(&self.ctm, x, y);
        self.path_bounds = Some(match self.path_bounds {
            Some([x0, y0, x1, y1]) => [x0.min(px), y0.min(py), x1.max(px), y1.max(py)],
            None => [px, py, px, py],
        });
    }

    fn flush_path(&mut self, out: &mut Vec<Operation>, op: Operation, keep_always: bool) {
        let drop_path = if keep_always {
            false
        } else if let Some([x0, y0, x1, y1]) = self.path_bounds {
            let area = (x1 - x0).abs() * (y1 - y0).abs();
            let background = self.page_area > 0.0 && area > self.page_area * 0.5;
            let marked = self.marks.iter().any(|m| m.intersects_rect(x0, y0, x1, y1));
            if marked && background && self.path_ops.len() > MAX_BACKGROUND_PATH_OPS {
                self.needs_fallback = true;
            }
            marked && !background
        } else {
            false
        };
        if drop_path {
            self.path_ops.clear();
            self.path_bounds = None;
            self.mark_removal();
            return;
        }
        out.append(&mut self.path_ops);
        out.push(op);
        self.path_bounds = None;
    }

    fn mark_removal(&mut self) {
        for open in &mut self.open_marked_content {
            open.lost_content = true;
        }
    }

    fn close_marked_content(&mut self, out: &mut [Operation]) {
        let Some(open) = self.open_marked_content.pop() else { return };
        if !open.lost_content {
            return;
        }
        match out.get_mut(open.op_index).and_then(|op| op.operands.get_mut(1)) {
            Some(Object::Dictionary(dict)) => drop_replacement_text(dict),
            Some(Object::Name(name)) => self.stale_properties.push(name.clone()),
            _ => {}
        }
    }

    fn xobject_box(&self, id: ObjectId) -> Option<[f64; 4]> {
        let dict = &self.doc.get_object(id).ok()?.as_stream().ok()?.dict;
        let (matrix, [x0, y0, x1, y1]) = if dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|s| s == b"Image")
        {
            (self.ctm, [0.0, 0.0, 1.0, 1.0])
        } else {
            let own = match dict.get(b"Matrix") {
                Ok(value) => page::numbers::<6>(self.doc, value)?,
                Err(_) => IDENTITY,
            };
            (mul(&own, &self.ctm), page::rect(self.doc, dict.get(b"BBox").ok()?)?)
        };
        let corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)].map(|(x, y)| apply(&matrix, x, y));
        Some([
            corners.iter().map(|c| c.0).fold(f64::INFINITY, f64::min),
            corners.iter().map(|c| c.1).fold(f64::INFINITY, f64::min),
            corners.iter().map(|c| c.0).fold(f64::NEG_INFINITY, f64::max),
            corners.iter().map(|c| c.1).fold(f64::NEG_INFINITY, f64::max),
        ])
    }

    fn step(&mut self, op: Operation, out: &mut Vec<Operation>) {
        let o = &op.operands;
        match op.operator.as_str() {
            "BI" => {
                self.needs_fallback = true;
                out.push(op);
                return;
            }
            "m" | "l" => {
                if let Some([x, y]) = nums::<2>(o) {
                    self.extend_path_bounds(x, y);
                }
                self.path_ops.push(op);
                return;
            }
            "c" => {
                if let Some([x1, y1, x2, y2, x3, y3]) = nums::<6>(o) {
                    self.extend_path_bounds(x1, y1);
                    self.extend_path_bounds(x2, y2);
                    self.extend_path_bounds(x3, y3);
                }
                self.path_ops.push(op);
                return;
            }
            "v" | "y" => {
                if let Some([x1, y1, x2, y2]) = nums::<4>(o) {
                    self.extend_path_bounds(x1, y1);
                    self.extend_path_bounds(x2, y2);
                }
                self.path_ops.push(op);
                return;
            }
            "re" => {
                if let Some([x, y, w, h]) = nums::<4>(o) {
                    self.extend_path_bounds(x, y);
                    self.extend_path_bounds(x + w, y);
                    self.extend_path_bounds(x, y + h);
                    self.extend_path_bounds(x + w, y + h);
                }
                self.path_ops.push(op);
                return;
            }
            "h" => {
                self.path_ops.push(op);
                return;
            }
            "W" | "W*" => {
                self.path_ops.push(op);
                return;
            }
            "n" => {
                self.flush_path(out, op, true);
                return;
            }
            "S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" => {
                let has_clip = self.path_ops.iter().any(|p| p.operator == "W" || p.operator == "W*");
                self.flush_path(out, op, has_clip);
                return;
            }
            _ => {
                if !self.path_ops.is_empty() {
                    out.append(&mut self.path_ops);
                    self.path_bounds = None;
                }
            }
        }

        match op.operator.as_str() {
            "q" => self.stack.push((self.ctm, self.ts.clone())),
            "Q" => {
                if let Some((m, ts)) = self.stack.pop() {
                    self.ctm = m;
                    self.ts = ts;
                }
            }
            "cm" => {
                if let Some(m) = nums::<6>(o) {
                    self.ctm = mul(&m, &self.ctm);
                }
            }
            "BT" => {
                self.tm = IDENTITY;
                self.tlm = IDENTITY;
            }
            "Tf" => {
                if let (Some(Object::Name(n)), Some(s)) = (o.first(), o.get(1).and_then(num)) {
                    self.ts.font = Some(n.clone());
                    self.ts.size = s;
                }
            }
            "Tc" => self.ts.char_space = nums::<1>(o).map_or(0.0, |v| v[0]),
            "Tw" => self.ts.word_space = nums::<1>(o).map_or(0.0, |v| v[0]),
            "Tz" => self.ts.scale = nums::<1>(o).map_or(100.0, |v| v[0]) / 100.0,
            "TL" => self.ts.leading = nums::<1>(o).map_or(0.0, |v| v[0]),
            "Ts" => self.ts.rise = nums::<1>(o).map_or(0.0, |v| v[0]),
            "Td" | "TD" => {
                if let Some([tx, ty]) = nums::<2>(o) {
                    if op.operator == "TD" {
                        self.ts.leading = -ty;
                    }
                    self.tlm = mul(&[1.0, 0.0, 0.0, 1.0, tx, ty], &self.tlm);
                    self.tm = self.tlm;
                }
            }
            "Tm" => {
                if let Some(m) = nums::<6>(o) {
                    self.tm = m;
                    self.tlm = m;
                }
            }
            "T*" => self.next_line(),
            "Tj" | "'" | "\"" => {
                let mut pre = Vec::new();
                if op.operator == "\"" {
                    if let Some([aw, ac]) = o.get(..2).and_then(nums::<2>) {
                        self.ts.word_space = aw;
                        self.ts.char_space = ac;
                    }
                }
                if op.operator != "Tj" {
                    self.next_line();
                }
                let Some(Object::String(bytes, fmt)) = o.last() else {
                    out.push(op);
                    return;
                };
                let (parts, removed) = self.split_string(&bytes.clone(), *fmt);
                if !removed {
                    out.push(op);
                    return;
                }
                self.mark_removal();
                if op.operator == "\"" {
                    pre.push(Operation::new("Tw", vec![o[0].clone()]));
                    pre.push(Operation::new("Tc", vec![o[1].clone()]));
                }
                if op.operator != "Tj" {
                    pre.push(Operation::new("T*", vec![]));
                }
                if !parts.is_empty() {
                    pre.push(Operation::new("TJ", vec![Object::Array(parts)]));
                }
                out.extend(pre);
                return;
            }
            "TJ" => {
                let Some(Object::Array(items)) = o.first() else {
                    out.push(op);
                    return;
                };
                let mut rebuilt = Vec::with_capacity(items.len());
                let mut any = false;
                for item in items {
                    match item {
                        Object::String(bytes, fmt) => {
                            let (parts, removed) = self.split_string(bytes, *fmt);
                            if removed {
                                any = true;
                                rebuilt.extend(parts);
                            } else {
                                rebuilt.push(item.clone());
                            }
                        }
                        other => {
                            if let Some(n) = num(other) {
                                self.shift(-n / 1000.0 * self.ts.size);
                            }
                            rebuilt.push(other.clone());
                        }
                    }
                }
                if !any {
                    out.push(op);
                    return;
                }
                self.mark_removal();
                if !rebuilt.is_empty() {
                    out.push(Operation::new("TJ", vec![Object::Array(rebuilt)]));
                }
                return;
            }
            "BMC" | "BDC" => {
                self.open_marked_content.push(MarkedContent { op_index: out.len(), lost_content: false });
            }
            "EMC" => self.close_marked_content(out),
            "Do" => {
                let found = o.first().and_then(|n| n.as_name().ok()).and_then(|n| self.xobjects.get(n)).copied();
                let bounds = found.and_then(|id| Some((id, self.xobject_box(id)?)));
                match bounds {
                    None => self.needs_fallback = true,
                    Some((id, [x0, y0, x1, y1])) => {
                        if self.marks.iter().any(|m| m.intersects_rect(x0, y0, x1, y1)) {
                            let subtype = self.doc.get_object(id).and_then(Object::as_stream).ok();
                            let is_image = subtype.is_some_and(|s| {
                                s.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|n| n == b"Image")
                            });
                            if is_image {
                                self.image_edits.push((out.len(), ImageEdit { xobject_id: id, ctm: self.ctm }));
                                self.mark_removal();
                            } else {
                                self.needs_fallback = true;
                            }
                        }
                    }
                }
            }
            _ => {}
        }
        out.push(op);
    }
}

fn page_media_area(doc: &Document, page_id: ObjectId) -> f64 {
    page::attribute(doc, page_id, b"MediaBox")
        .and_then(|value| page::rect(doc, value))
        .map_or(0.0, |[x0, y0, x1, y1]| (x1 - x0) * (y1 - y0))
}

fn drop_replacement_text(dict: &mut Dictionary) {
    for key in REPLACEMENT_TEXT {
        dict.remove(key);
    }
}

fn clean_properties(doc: &mut Document, page_id: ObjectId, names: &[Vec<u8>]) -> bool {
    let resources = page::resources(doc, page_id);
    let mut ids = Vec::new();
    for name in names {
        match page::dictionary(doc, &resources, b"Properties").and_then(|p| p.get(name).ok()) {
            Some(Object::Reference(id)) => ids.push(*id),
            Some(Object::Dictionary(d)) if REPLACEMENT_TEXT.iter().any(|k| d.has(k)) => return false,
            _ => {}
        }
    }
    for id in ids {
        if let Ok(dict) = doc.get_object_mut(id).and_then(Object::as_dict_mut) {
            drop_replacement_text(dict);
        }
    }
    true
}

fn mask_image_xobject(doc: &mut Document, xobj_id: ObjectId, ctm: &Matrix, marks: &[RedactMark]) -> Option<ObjectId> {
    let stream = doc.get_object(xobj_id).ok()?.as_stream().ok()?.clone();
    let dict = &stream.dict;
    if dict.get(b"ImageMask").and_then(Object::as_bool).unwrap_or(false)
        || dict.has(b"Decode")
        || dict.has(b"Mask")
        || dict.has(b"SMask")
    {
        return None;
    }
    let width = dict.get(b"Width").and_then(Object::as_i64).ok()? as u32;
    let height = dict.get(b"Height").and_then(Object::as_i64).ok()? as u32;
    if width == 0 || height == 0 || u64::from(width) * u64::from(height) > MAX_IMAGE_PIXELS {
        return None;
    }
    let bpc = dict.get(b"BitsPerComponent").and_then(Object::as_i64).ok().unwrap_or(8);
    if bpc != 8 {
        return None;
    }

    let filter = match dict.get(b"Filter").ok() {
        None => None,
        Some(Object::Name(n)) => Some(n.as_slice()),
        Some(Object::Array(a)) if a.len() == 1 => a[0].as_name().ok(),
        _ => return None,
    };

    let cs = dict.get(b"ColorSpace").ok().and_then(|o| o.as_name().ok());
    let is_jpeg = filter == Some(b"DCTDecode");

    if is_jpeg {
        if matches!(cs, Some(b"DeviceCMYK")) {
            return None;
        }
        let dyn_img = image::load_from_memory_with_format(&stream.content, image::ImageFormat::Jpeg).ok()?;
        let mut rgb = dyn_img.to_rgb8();
        let (w, h) = rgb.dimensions();
        if w != width || h != height {
            return None;
        }
        let mut masked_any = false;
        for py in 0..h {
            let v = 1.0 - (f64::from(py) + 0.5) / f64::from(h);
            for px in 0..w {
                let u = (f64::from(px) + 0.5) / f64::from(w);
                let (pdf_x, pdf_y) = apply(ctm, u, v);
                if marks.iter().any(|m| m.contains_point(pdf_x, pdf_y)) {
                    rgb.put_pixel(px, py, image::Rgb([0, 0, 0]));
                    masked_any = true;
                }
            }
        }
        if !masked_any {
            return Some(xobj_id);
        }
        let mut encoded = Vec::new();
        image::DynamicImage::ImageRgb8(rgb).write_to(&mut Cursor::new(&mut encoded), image::ImageFormat::Jpeg).ok()?;
        let mut new_stream = Stream::new(
            dictionary! {
                "Type" => "XObject",
                "Subtype" => "Image",
                "Width" => i64::from(w),
                "Height" => i64::from(h),
                "ColorSpace" => "DeviceRGB",
                "BitsPerComponent" => 8,
                "Filter" => "DCTDecode",
            },
            encoded,
        );
        new_stream.allows_compression = false;
        return Some(doc.add_object(new_stream));
    }

    if filter.is_some() && filter != Some(b"FlateDecode") {
        return None;
    }
    let channels: usize = match cs {
        Some(b"DeviceRGB") => 3,
        Some(b"DeviceGray") => 1,
        _ => return None,
    };
    let expected = (width as usize).checked_mul(height as usize)?.checked_mul(channels)?;
    let mut raw = if filter == Some(b"FlateDecode") {
        stream.decompressed_content_with_limit(expected.saturating_add(1024)).ok()?
    } else {
        stream.content.clone()
    };
    if raw.len() < expected {
        return None;
    }
    let mut masked_any = false;
    for py in 0..height {
        let v = 1.0 - (f64::from(py) + 0.5) / f64::from(height);
        for px in 0..width {
            let u = (f64::from(px) + 0.5) / f64::from(width);
            let (pdf_x, pdf_y) = apply(ctm, u, v);
            if marks.iter().any(|m| m.contains_point(pdf_x, pdf_y)) {
                let offset = ((py as usize) * (width as usize) + (px as usize)) * channels;
                for c in 0..channels {
                    raw[offset + c] = 0;
                }
                masked_any = true;
            }
        }
    }
    if !masked_any {
        return Some(xobj_id);
    }
    let cs_name = if channels == 3 { "DeviceRGB" } else { "DeviceGray" };
    let mut new_stream = Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => i64::from(width),
            "Height" => i64::from(height),
            "ColorSpace" => cs_name,
            "BitsPerComponent" => 8,
        },
        raw,
    );
    let _ = new_stream.compress();
    Some(doc.add_object(new_stream))
}

fn swap_masked_images(
    doc: &mut Document,
    page_id: ObjectId,
    additions: &[(Vec<u8>, ObjectId)],
    ops: &[Operation],
    replaced: &HashSet<ObjectId>,
) -> Result<(), String> {
    if additions.is_empty() {
        return Ok(());
    }
    let mut res = page::resources(doc, page_id);
    let mut xobj_dict = page::dictionary(doc, &res, b"XObject").cloned().unwrap_or_default();
    let drawn: HashSet<&[u8]> = ops
        .iter()
        .filter(|op| op.operator == "Do")
        .filter_map(|op| op.operands.first().and_then(|o| o.as_name().ok()))
        .collect();
    let gone: Vec<Vec<u8>> = page::xobjects(doc, &res)
        .into_iter()
        .filter(|(name, id)| replaced.contains(id) && !drawn.contains(name.as_slice()))
        .map(|(name, _)| name)
        .collect();
    for name in gone {
        xobj_dict.remove(&name);
    }
    for (name, id) in additions {
        xobj_dict.set(name.clone(), Object::Reference(*id));
    }
    res.set("XObject", Object::Dictionary(xobj_dict));
    let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
    page.set("Resources", Object::Dictionary(res));
    Ok(())
}

fn rect_of(dict: &Dictionary) -> Option<[f64; 4]> {
    let arr = dict.get(b"Rect").ok()?.as_array().ok()?;
    if arr.len() < 4 {
        return None;
    }
    let v: Vec<f64> = arr.iter().filter_map(num).collect();
    if v.len() < 4 {
        return None;
    }
    Some([v[0].min(v[2]), v[1].min(v[3]), v[0].max(v[2]), v[1].max(v[3])])
}

fn prune_page_annotations(doc: &mut Document, page_id: ObjectId, marks: &[RedactMark]) -> HashSet<ObjectId> {
    let mut dead_widgets = HashSet::new();
    let annots_obj = match doc.get_dictionary(page_id).ok().and_then(|d| d.get(b"Annots").ok().cloned()) {
        Some(o) => o,
        None => return dead_widgets,
    };
    let arr = match annots_obj {
        Object::Array(a) => a,
        Object::Reference(id) => match doc.get_object(id) {
            Ok(Object::Array(a)) => a.clone(),
            _ => return dead_widgets,
        },
        _ => return dead_widgets,
    };

    let mut kept = Vec::with_capacity(arr.len());
    for item in arr {
        let remove = match item {
            Object::Reference(id) => {
                if let Ok(dict) = doc.get_dictionary(id) {
                    let hit = rect_of(dict)
                        .is_some_and(|[x0, y0, x1, y1]| marks.iter().any(|m| m.intersects_rect(x0, y0, x1, y1)));
                    if hit {
                        let is_widget =
                            dict.get(b"Subtype").ok().and_then(|s| s.as_name().ok()) == Some(b"Widget".as_slice());
                        if is_widget {
                            dead_widgets.insert(id);
                        }
                        true
                    } else {
                        false
                    }
                } else {
                    false
                }
            }
            Object::Dictionary(ref dict) => {
                rect_of(dict).is_some_and(|[x0, y0, x1, y1]| marks.iter().any(|m| m.intersects_rect(x0, y0, x1, y1)))
            }
            _ => false,
        };
        if !remove {
            kept.push(item);
        }
    }

    if let Ok(page) = doc.get_object_mut(page_id).and_then(Object::as_dict_mut) {
        if kept.is_empty() {
            page.remove(b"Annots");
        } else {
            page.set("Annots", Object::Array(kept));
        }
    }
    dead_widgets
}

fn pdf_string_to_rust(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let u16s: Vec<u16> = bytes[2..].as_chunks::<2>().0.iter().map(|&c| u16::from_be_bytes(c)).collect();
        String::from_utf16_lossy(&u16s)
    } else if let Ok(s) = std::str::from_utf8(bytes) {
        s.to_string()
    } else {
        bytes.iter().map(|&b| b as char).collect()
    }
}

fn scrub_string(value: &str, needles: &[String]) -> Option<String> {
    let lower = value.to_lowercase();
    if !needles.iter().any(|n| lower.contains(n.as_str())) {
        return None;
    }
    let mut out = value.to_string();
    for needle in needles {
        let mut rebuilt = String::with_capacity(out.len());
        let out_lower = out.to_lowercase();
        let mut cursor = 0;
        let mut out_chars: Vec<(usize, char)> = out.char_indices().collect();
        let _ = &mut out_chars;
        if out_lower.len() == out.len() {
            while let Some(rel) = out_lower[cursor..].find(needle.as_str()) {
                let start = cursor + rel;
                rebuilt.push_str(&out[cursor..start]);
                cursor = start + needle.len();
            }
            rebuilt.push_str(&out[cursor..]);
            out = rebuilt;
        } else {
            return Some(String::new());
        }
    }
    Some(out)
}

fn encode_pdf_string(s: &str) -> Object {
    if s.is_ascii() {
        Object::string_literal(s)
    } else {
        let mut bytes = vec![0xFE, 0xFF];
        for unit in s.encode_utf16() {
            bytes.extend_from_slice(&unit.to_be_bytes());
        }
        Object::String(bytes, StringFormat::Hexadecimal)
    }
}

pub fn scrub_container_metadata(doc: &mut Document, terms: &[String]) {
    let needles: Vec<String> =
        terms.iter().map(|t| t.trim().to_lowercase()).filter(|t| t.chars().count() >= 2).collect();

    if let Ok(cat_id) = doc.trailer.get(b"Root").and_then(Object::as_reference) {
        if let Ok(cat) = doc.get_object_mut(cat_id).and_then(Object::as_dict_mut) {
            cat.remove(b"StructTreeRoot");
            cat.remove(b"MarkInfo");
            cat.remove(b"Metadata");
        }
    }

    if needles.is_empty() {
        return;
    }

    if let Ok(info_id) = doc.trailer.get(b"Info").and_then(Object::as_reference) {
        if let Ok(info) = doc.get_object_mut(info_id).and_then(Object::as_dict_mut) {
            let keys: Vec<Vec<u8>> = info.iter().map(|(k, _)| k.clone()).collect();
            for key in keys {
                if let Ok(Object::String(bytes, _)) = info.get(&key) {
                    let decoded = pdf_string_to_rust(bytes);
                    if let Some(cleaned) = scrub_string(&decoded, &needles) {
                        if cleaned.trim().is_empty() {
                            info.remove(&key);
                        } else {
                            info.set(key, encode_pdf_string(&cleaned));
                        }
                    }
                }
            }
        }
    }

    let outline_ids: Vec<ObjectId> = doc
        .objects
        .iter()
        .filter_map(|(&id, obj)| {
            let dict = obj.as_dict().ok()?;
            if dict.has(b"Title") && (dict.has(b"Parent") || dict.has(b"Dest") || dict.has(b"A")) {
                Some(id)
            } else {
                None
            }
        })
        .collect();
    for id in outline_ids {
        if let Ok(dict) = doc.get_object_mut(id).and_then(Object::as_dict_mut) {
            if let Ok(Object::String(bytes, _)) = dict.get(b"Title") {
                let decoded = pdf_string_to_rust(bytes);
                if let Some(cleaned) = scrub_string(&decoded, &needles) {
                    dict.set("Title", encode_pdf_string(&cleaned));
                }
            }
        }
    }

    let mut meta = writer::load_meta(doc);
    if !meta.annotations.is_empty() {
        let mut modified = false;
        for ann in &mut meta.annotations {
            match ann {
                crate::pdf::models::Annotation::Text(t) => {
                    if let Some(cleaned) = scrub_string(&t.content, &needles) {
                        t.content = cleaned;
                        modified = true;
                    }
                }
                crate::pdf::models::Annotation::Note(n) => {
                    if let Some(cleaned) = scrub_string(&n.content, &needles) {
                        n.content = cleaned;
                        modified = true;
                    }
                }
                _ => {}
            }
        }
        if modified {
            let _ = writer::save_meta(doc, &meta);
        }
    }
}

pub fn verify_scrubbed_metadata(doc: &Document, terms: &[String]) -> Result<(), String> {
    let needles: Vec<String> =
        terms.iter().map(|t| t.trim().to_lowercase()).filter(|t| t.chars().count() >= 3).collect();
    if needles.is_empty() {
        return Ok(());
    }
    if let Ok(info_id) = doc.trailer.get(b"Info").and_then(Object::as_reference) {
        if let Ok(info) = doc.get_dictionary(info_id) {
            for (_, v) in info.iter() {
                if let Object::String(bytes, _) = v {
                    let lower = pdf_string_to_rust(bytes).to_lowercase();
                    if needles.iter().any(|n| lower.contains(n.as_str())) {
                        return Err("redacted term survived in document info".into());
                    }
                }
            }
        }
    }
    for obj in doc.objects.values() {
        let Ok(dict) = obj.as_dict() else { continue };
        if !dict.has(b"Title") || !(dict.has(b"Parent") || dict.has(b"Dest") || dict.has(b"A")) {
            continue;
        }
        if let Ok(Object::String(bytes, _)) = dict.get(b"Title") {
            let lower = pdf_string_to_rust(bytes).to_lowercase();
            if needles.iter().any(|n| lower.contains(n.as_str())) {
                return Err("redacted term survived in bookmarks".into());
            }
        }
    }
    Ok(())
}

pub fn redact_vector(doc: &mut Document, marks: &[RedactMark], terms: &[String]) -> Result<Vec<u32>, String> {
    if marks.is_empty() {
        return Ok(Vec::new());
    }
    let page_ids = doc.get_pages();
    let meta = writer::load_meta(doc);
    let mut by_page: BTreeMap<u32, Vec<RedactMark>> = BTreeMap::new();
    for mark in marks {
        if !page_ids.contains_key(&mark.page) {
            return Err(format!("page {} not found in document", mark.page));
        }
        by_page.entry(mark.page).or_default().push(mark.clone());
    }

    let listed = undrawn::listed_by(doc, by_page.keys().map(|n| page_ids[n]));
    let mut fallback_pages = Vec::new();
    let mut dead_widgets: HashSet<ObjectId> = HashSet::new();

    for (&page_num, page_marks) in &by_page {
        let page_id = page_ids[&page_num];
        let keep_layer: HashSet<ObjectId> = meta.layer(page_num).into_iter().collect();
        let streams = doc.get_page_contents(page_id);
        let (ours, theirs): (Vec<ObjectId>, Vec<ObjectId>) = streams.iter().partition(|id| keep_layer.contains(id));

        let mut data = Vec::new();
        let mut unreadable = false;
        for id in &theirs {
            let Ok(stream) = doc.get_object(*id).and_then(Object::as_stream) else {
                unreadable = true;
                break;
            };
            let bytes = if stream.dict.has(b"Filter") {
                match stream.decompressed_content_with_limit(MAX_CONTENT.saturating_sub(data.len())) {
                    Ok(b) => b,
                    Err(_) => {
                        unreadable = true;
                        break;
                    }
                }
            } else {
                stream.content.clone()
            };
            data.extend_from_slice(&bytes);
            data.push(b'\n');
            if data.len() > MAX_CONTENT {
                unreadable = true;
                break;
            }
        }

        if unreadable {
            fallback_pages.push(page_num);
            continue;
        }
        let Ok(content) = Content::decode(&data) else {
            fallback_pages.push(page_num);
            continue;
        };

        let page_area = page_media_area(doc, page_id);
        let (mut ops, image_edits, stale_properties, needs_fallback) = {
            let fonts = doc.get_page_fonts(page_id).unwrap_or_default();
            let xobjects = page::xobjects(doc, &page::resources(doc, page_id));
            let mut walker = PageWalker {
                doc,
                fonts,
                xobjects,
                metrics: BTreeMap::new(),
                marks: page_marks,
                page_area,
                ctm: IDENTITY,
                stack: Vec::new(),
                ts: TextState::default(),
                tm: IDENTITY,
                tlm: IDENTITY,
                path_ops: Vec::new(),
                path_bounds: None,
                image_edits: Vec::new(),
                stale_properties: Vec::new(),
                needs_fallback: false,
                open_marked_content: Vec::new(),
            };
            let mut out = Vec::with_capacity(content.operations.len());
            for op in content.operations {
                walker.step(op, &mut out);
            }
            if !walker.path_ops.is_empty() {
                out.append(&mut walker.path_ops);
            }
            (out, walker.image_edits, walker.stale_properties, walker.needs_fallback)
        };

        if needs_fallback || !clean_properties(doc, page_id, &stale_properties) {
            fallback_pages.push(page_num);
            continue;
        }

        let mut added_xobjects: Vec<(Vec<u8>, ObjectId)> = Vec::new();
        let mut replaced: HashSet<ObjectId> = HashSet::new();
        let mut image_failed = false;
        let mut next_img_idx = 1usize;
        let mut used_names: HashSet<Vec<u8>> =
            page::xobjects(doc, &page::resources(doc, page_id)).into_keys().collect();
        for (op_idx, edit) in image_edits {
            let Some(new_id) = mask_image_xobject(doc, edit.xobject_id, &edit.ctm, page_marks) else {
                image_failed = true;
                break;
            };
            if new_id != edit.xobject_id {
                replaced.insert(edit.xobject_id);
                let mut candidate = format!("EzRedImg{next_img_idx}").into_bytes();
                while used_names.contains(&candidate) {
                    next_img_idx += 1;
                    candidate = format!("EzRedImg{next_img_idx}").into_bytes();
                }
                next_img_idx += 1;
                used_names.insert(candidate.clone());
                added_xobjects.push((candidate.clone(), new_id));
                if let Some(op) = ops.get_mut(op_idx) {
                    op.operands = vec![Object::Name(candidate)];
                }
            }
        }
        if image_failed {
            fallback_pages.push(page_num);
            continue;
        }

        swap_masked_images(doc, page_id, &added_xobjects, &ops, &replaced)?;

        let mut encoded = Content { operations: ops }.encode().map_err(|e| e.to_string())?;
        encoded.push(b'\n');
        for mark in page_marks {
            encoded.extend_from_slice(mark.fill_ops().as_bytes());
        }
        let mut stream = Stream::new(Dictionary::new(), encoded);
        let _ = stream.compress();
        let new_content_id = doc.add_object(Object::Stream(stream));
        let mut refs = vec![Object::Reference(new_content_id)];
        refs.extend(ours.into_iter().map(Object::Reference));

        let page_dead = prune_page_annotations(doc, page_id, page_marks);
        dead_widgets.extend(page_dead);

        let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
        for key in [b"Thumb".as_slice(), b"PieceInfo", b"StructParents", b"Metadata"] {
            page.remove(key);
        }
        page.set("Contents", Object::Array(refs));
    }

    if !fallback_pages.is_empty() {
        return Ok(fallback_pages);
    }

    crate::pdf::redact::remove_form_fields(doc, dead_widgets);
    let mut all_terms: Vec<String> = terms.to_vec();
    for m in marks {
        if let Some(t) = &m.text {
            if !t.trim().is_empty() {
                all_terms.push(t.clone());
            }
        }
    }
    scrub_container_metadata(doc, &all_terms);
    undrawn::remove_undrawn(doc, &listed);
    doc.prune_objects();
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect_mark(page: u32, x: f64, y: f64, width: f64, height: f64) -> RedactMark {
        RedactMark { page, x, y, width, height, shape: Some("rect".into()), points: None, text: None }
    }

    fn doc_with_page(content: &str) -> (Document, ObjectId) {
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

    #[test]
    fn splits_single_text_run_removing_only_marked_word_and_preserving_neighbors() {
        let (mut doc, _) = doc_with_page("BT /F1 10 Tf 100 500 Td (Keep Secret Stay) Tj ET");
        let mark = RedactMark {
            page: 1,
            x: 124.0,
            y: 496.0,
            width: 31.0,
            height: 14.0,
            shape: Some("rect".into()),
            points: None,
            text: Some("Secret".into()),
        };
        let fallback = redact_vector(&mut doc, &[mark], &[]).unwrap();
        assert!(fallback.is_empty());

        let out = crate::test_util::tmp("vector-redact-split.pdf");
        crate::fsutil::save_document(&mut doc, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(6).any(|w| w == b"Secret"), "redacted word survived in raw bytes");

        let reloaded = Document::load(&out).unwrap();
        let text = reloaded.extract_text(&[1]).unwrap();
        assert!(text.contains("Keep"), "left neighbor lost: {text}");
        assert!(text.contains("Stay"), "right neighbor lost: {text}");
        assert!(!text.contains("Secret"), "redacted word still extracted: {text}");
        let raw_content = String::from_utf8_lossy(&reloaded.get_page_content(reloaded.get_pages()[&1])).into_owned();
        assert!(raw_content.contains("0 0 0 rg"), "black redaction box missing: {raw_content}");
        let _ = std::fs::remove_file(&out);
    }

    #[test]
    fn removes_only_widgets_under_marks_and_scrubs_info_and_outlines() {
        let (mut doc, page_id) = doc_with_page("BT /F1 10 Tf 100 500 Td (Alice Smith) Tj ET");
        let kept_widget = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx",
            "T" => Object::string_literal("city"), "V" => Object::string_literal("Paris"),
            "Rect" => vec![100.into(), 200.into(), 220.into(), 220.into()],
        });
        let hit_widget = doc.add_object(dictionary! {
            "Type" => "Annot", "Subtype" => "Widget", "FT" => "Tx",
            "T" => Object::string_literal("secret"), "V" => Object::string_literal("Alice Smith"),
            "Rect" => vec![100.into(), 495.into(), 220.into(), 515.into()],
        });
        doc.get_object_mut(page_id)
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Annots", vec![kept_widget.into(), hit_widget.into()]);

        let info_id = doc.add_object(dictionary! {
            "Title" => Object::string_literal("Contract for Alice Smith"),
            "Author" => Object::string_literal("EzReader"),
        });
        doc.trailer.set("Info", info_id);

        let outline_root = doc.new_object_id();
        let outline_item = doc.add_object(dictionary! {
            "Title" => Object::string_literal("Section Alice Smith"),
            "Parent" => outline_root,
        });
        doc.objects.insert(
            outline_root,
            Object::Dictionary(dictionary! { "Type" => "Outlines", "First" => outline_item, "Last" => outline_item }),
        );
        let cat_id = doc.trailer.get(b"Root").unwrap().as_reference().unwrap();
        let cat = doc.get_object_mut(cat_id).unwrap().as_dict_mut().unwrap();
        cat.set("AcroForm", dictionary! { "Fields" => vec![kept_widget.into(), hit_widget.into()] });
        cat.set("Outlines", outline_root);

        let fallback =
            redact_vector(&mut doc, &[rect_mark(1, 98.0, 494.0, 130.0, 22.0)], &["Alice Smith".into()]).unwrap();
        assert!(fallback.is_empty());
        assert!(verify_scrubbed_metadata(&doc, &["Alice Smith".into()]).is_ok());

        let out = crate::test_util::tmp("vector-redact-meta.pdf");
        crate::fsutil::save_document(&mut doc, &out).unwrap();
        let bytes = std::fs::read(&out).unwrap();
        assert!(!bytes.windows(11).any(|w| w == b"Alice Smith"));
        let reloaded = Document::load(&out).unwrap();
        let pid = reloaded.get_pages()[&1];
        let annots = reloaded.get_dictionary(pid).unwrap().get(b"Annots").unwrap().as_array().unwrap();
        assert_eq!(annots.len(), 1, "unaffected widget stays");
        let _ = std::fs::remove_file(&out);
    }

    #[test]
    fn masks_only_covered_pixels_inside_an_image_xobject() {
        let img = image::RgbImage::from_pixel(40, 40, image::Rgb([240, 240, 240]));
        let mut jpeg = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut jpeg), image::ImageFormat::Jpeg).unwrap();

        let (mut doc, page_id) = doc_with_page("q 200 0 0 200 100 100 cm /Im1 Do Q");
        let mut img_stream = Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image",
                "Width" => 40, "Height" => 40,
                "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8, "Filter" => "DCTDecode",
            },
            jpeg,
        );
        img_stream.allows_compression = false;
        let img_id = doc.add_object(img_stream);
        doc.get_object_mut(page_id)
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Resources", dictionary! { "XObject" => dictionary! { "Im1" => img_id } });

        let fallback = redact_vector(&mut doc, &[rect_mark(1, 100.0, 200.0, 100.0, 100.0)], &[]).unwrap();
        assert!(fallback.is_empty());

        let xobjs = page::xobjects(&doc, &page::resources(&doc, page_id));
        let new_id = *xobjs.get(b"EzRedImg1".as_slice()).expect("masked image XObject added");
        let stream = doc.get_object(new_id).unwrap().as_stream().unwrap();
        let decoded = image::load_from_memory_with_format(&stream.content, image::ImageFormat::Jpeg).unwrap().to_rgb8();
        let top_left = decoded.get_pixel(5, 5).0;
        let bottom_right = decoded.get_pixel(35, 35).0;
        assert!(
            top_left[0] < 30 && top_left[1] < 30 && top_left[2] < 30,
            "marked quadrant should be black: {top_left:?}"
        );
        assert!(bottom_right[0] > 200, "unmarked quadrant should stay bright: {bottom_right:?}");
    }

    #[test]
    fn flags_pages_with_inline_images_or_form_xobjects_for_raster_fallback() {
        let (mut doc, _) = doc_with_page("BI /W 1 /H 1 /CS /G /BPC 8 ID \x00 EI");
        let fallback = redact_vector(&mut doc, &[rect_mark(1, 0.0, 0.0, 100.0, 100.0)], &[]).unwrap();
        assert_eq!(fallback, vec![1]);

        let (mut doc2, page_id) = doc_with_page("q 100 0 0 100 50 50 cm /Fm1 Do Q");
        let form_id = doc2.add_object(Stream::new(
            dictionary! { "Type" => "XObject", "Subtype" => "Form", "BBox" => vec![0.into(), 0.into(), 1.into(), 1.into()] },
            b"0 0 1 1 re f".to_vec(),
        ));
        doc2.get_object_mut(page_id)
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Resources", dictionary! { "XObject" => dictionary! { "Fm1" => form_id } });
        let fallback2 = redact_vector(&mut doc2, &[rect_mark(1, 60.0, 60.0, 50.0, 50.0)], &[]).unwrap();
        assert_eq!(fallback2, vec![1]);
    }

    fn redact_and_save(doc: &mut Document, name: &str, marks: &[RedactMark]) -> (Vec<u32>, Document) {
        let input = crate::test_util::tmp(&format!("{name}-in.pdf"));
        let output = crate::test_util::tmp(&format!("{name}-out.pdf"));
        crate::fsutil::save_document(doc, &input).unwrap();
        let fallback =
            crate::pdf::document::redact_pages(&input, &output, &[], marks, &[]).map_err(|_| "redact").unwrap();
        let saved = if fallback.is_empty() { Document::load(&output).unwrap() } else { Document::new() };
        let _ = std::fs::remove_file(&input);
        let _ = std::fs::remove_file(&output);
        (fallback, saved)
    }

    fn jpeg_40() -> Vec<u8> {
        let img = image::RgbImage::from_pixel(40, 40, image::Rgb([240, 240, 240]));
        let mut jpeg = Vec::new();
        image::DynamicImage::ImageRgb8(img).write_to(&mut Cursor::new(&mut jpeg), image::ImageFormat::Jpeg).unwrap();
        jpeg
    }

    fn add_jpeg(doc: &mut Document) -> ObjectId {
        let mut stream = Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Image", "Width" => 40, "Height" => 40,
                "ColorSpace" => "DeviceRGB", "BitsPerComponent" => 8, "Filter" => "DCTDecode",
            },
            jpeg_40(),
        );
        stream.allows_compression = false;
        doc.add_object(stream)
    }

    fn page_dict(doc: &mut Document, page_id: ObjectId) -> &mut Dictionary {
        doc.get_object_mut(page_id).unwrap().as_dict_mut().unwrap()
    }

    fn holds_original_image(doc: &Document) -> bool {
        let jpeg = jpeg_40();
        doc.objects.values().any(|o| o.as_stream().is_ok_and(|s| s.content == jpeg))
    }

    const DRAW_IMAGE: &str = "q 200 0 0 200 100 100 cm /Im1 Do Q";

    fn add_second_page(doc: &mut Document, first: ObjectId, content: &str, resources: Object) {
        let content_id = doc.add_object(Stream::new(dictionary! {}, content.as_bytes().to_vec()));
        let parent = doc.get_dictionary(first).unwrap().get(b"Parent").unwrap().as_reference().unwrap();
        let second = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => parent,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => resources, "Contents" => content_id,
        });
        let pages = doc.get_object_mut(parent).unwrap().as_dict_mut().unwrap();
        pages.set("Kids", vec![first.into(), second.into()]);
        pages.set("Count", 2);
    }

    #[test]
    fn drops_the_original_image_wherever_the_page_keeps_its_resources() {
        for place in ["page", "reference", "parent", "parent reference"] {
            let (mut doc, page_id) = doc_with_page(DRAW_IMAGE);
            let img = add_jpeg(&mut doc);
            let resources = dictionary! { "XObject" => dictionary! { "Im1" => img } };
            let value = if place.ends_with("reference") {
                Object::Reference(doc.add_object(resources))
            } else {
                Object::Dictionary(resources)
            };
            if place.starts_with("parent") {
                let parent = page_dict(&mut doc, page_id).get(b"Parent").unwrap().as_reference().unwrap();
                page_dict(&mut doc, page_id).remove(b"Resources");
                page_dict(&mut doc, parent).set("Resources", value);
            } else {
                page_dict(&mut doc, page_id).set("Resources", value);
            }
            let (fallback, saved) = redact_and_save(&mut doc, "img-place", &[rect_mark(1, 100.0, 100.0, 90.0, 90.0)]);
            assert!(fallback.is_empty(), "{place}: masking should not need the picture fallback");
            assert!(!holds_original_image(&saved), "{place}: the unredacted image is still in the file");
        }
    }

    #[test]
    fn drops_the_original_image_from_resources_shared_with_another_page() {
        let (mut doc, page_id) = doc_with_page(DRAW_IMAGE);
        let img = add_jpeg(&mut doc);
        let shared = doc.add_object(dictionary! { "XObject" => dictionary! { "Im1" => img } });
        page_dict(&mut doc, page_id).set("Resources", shared);
        add_second_page(&mut doc, page_id, "0 0 10 10 re f", shared.into());
        let (fallback, saved) = redact_and_save(&mut doc, "img-shared", &[rect_mark(1, 100.0, 100.0, 90.0, 90.0)]);
        assert!(fallback.is_empty());
        assert!(!holds_original_image(&saved), "the unredacted image is reachable from page 2's resources");
    }

    #[test]
    fn keeps_an_image_that_another_page_still_draws() {
        let (mut doc, page_id) = doc_with_page(DRAW_IMAGE);
        let img = add_jpeg(&mut doc);
        let shared = doc.add_object(dictionary! { "XObject" => dictionary! { "Im1" => img } });
        page_dict(&mut doc, page_id).set("Resources", shared);
        add_second_page(&mut doc, page_id, DRAW_IMAGE, shared.into());
        let (_, saved) = redact_and_save(&mut doc, "img-kept", &[rect_mark(1, 100.0, 100.0, 90.0, 90.0)]);
        let pages = saved.get_pages();
        let kept = crate::pdf::page::xobjects(&saved, &crate::pdf::page::resources(&saved, pages[&2]));
        let id = kept.get(b"Im1".as_slice()).expect("page 2 lost its image");
        assert_eq!(saved.get_object(*id).unwrap().as_stream().unwrap().content, jpeg_40());
        let first = crate::pdf::page::xobjects(&saved, &crate::pdf::page::resources(&saved, pages[&1]));
        assert!(!first.values().any(|v| v == id), "page 1 still lists the unredacted image");
    }

    #[test]
    fn picture_fallback_also_drops_images_from_shared_resources() {
        let (mut doc, page_id) = doc_with_page(DRAW_IMAGE);
        let img = add_jpeg(&mut doc);
        let shared = doc.add_object(dictionary! { "XObject" => dictionary! { "Im1" => img } });
        page_dict(&mut doc, page_id).set("Resources", shared);
        add_second_page(&mut doc, page_id, "0 0 10 10 re f", shared.into());
        let black = image::RgbImage::from_pixel(10, 10, image::Rgb([0, 0, 0]));
        let mut jpeg = Vec::new();
        image::DynamicImage::ImageRgb8(black).write_to(&mut Cursor::new(&mut jpeg), image::ImageFormat::Jpeg).unwrap();
        let picture = crate::pdf::redact::RedactedPage {
            page: 1,
            jpeg_base64: base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &jpeg),
            width_px: 10,
            height_px: 10,
            view: [0.0, 0.0, 600.0, 800.0],
        };
        crate::pdf::redact::redact_pages(&mut doc, &[picture]).unwrap();
        assert!(!holds_original_image(&doc));
    }

    #[test]
    fn asks_for_a_picture_when_a_form_drawn_at_its_own_size_is_marked() {
        let (mut doc, page_id) = doc_with_page("/Fm1 Do");
        let form = doc.add_object(Stream::new(
            dictionary! {
                "Type" => "XObject", "Subtype" => "Form",
                "BBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            },
            b"BT /F1 10 Tf 100 500 Td (Secret) Tj ET".to_vec(),
        ));
        page_dict(&mut doc, page_id).set("Resources", dictionary! { "XObject" => dictionary! { "Fm1" => form } });
        let (fallback, _) = redact_and_save(&mut doc, "form", &[rect_mark(1, 95.0, 495.0, 60.0, 20.0)]);
        assert_eq!(fallback, vec![1]);
    }

    #[test]
    fn asks_for_a_picture_when_an_xobject_cannot_be_found() {
        let (mut doc, _) = doc_with_page("/Missing Do");
        let (fallback, _) = redact_and_save(&mut doc, "missing", &[rect_mark(1, 95.0, 495.0, 60.0, 20.0)]);
        assert_eq!(fallback, vec![1]);
    }

    #[test]
    fn asks_for_a_picture_when_glyph_positions_are_unknown() {
        let fonts = [
            dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" },
            dictionary! {
                "Type" => "Font", "Subtype" => "Type3", "FirstChar" => 65,
                "Widths" => vec![1.into()], "FontMatrix" => vec![1.into(), 0.into(), 0.into(), 1.into(), 0.into(), 0.into()],
            },
            dictionary! { "Type" => "Font", "Subtype" => "Type0", "Encoding" => "Identity-V" },
        ];
        for font in fonts {
            let (mut doc, page_id) = doc_with_page("BT /F1 10 Tf 100 500 Td (Secret) Tj ET");
            let id = doc.add_object(font);
            page_dict(&mut doc, page_id).set("Resources", dictionary! { "Font" => dictionary! { "F1" => id } });
            let (fallback, _) = redact_and_save(&mut doc, "font", &[rect_mark(1, 95.0, 495.0, 60.0, 20.0)]);
            assert_eq!(fallback, vec![1]);
        }
    }

    #[test]
    fn removes_replacement_text_from_marked_content() {
        let (mut doc, page_id) = doc_with_page(
            "/Span <</ActualText (Secret)>> BDC BT /F1 10 Tf 100 500 Td (Secret) Tj ET EMC /Span /P1 BDC BT /F1 10 Tf 100 500 Td (Secret) Tj ET EMC",
        );
        let props = doc.add_object(dictionary! { "ActualText" => Object::string_literal("Secret") });
        page_dict(&mut doc, page_id)
            .get_mut(b"Resources")
            .unwrap()
            .as_dict_mut()
            .unwrap()
            .set("Properties", dictionary! { "P1" => props });
        let (fallback, saved) = redact_and_save(&mut doc, "actual", &[rect_mark(1, 95.0, 495.0, 60.0, 20.0)]);
        assert!(fallback.is_empty());
        let content = saved.get_page_content(saved.get_pages()[&1]);
        assert!(!String::from_utf8_lossy(&content).contains("Secret"));
        assert!(!saved.objects.values().any(|o| o.as_dict().is_ok_and(|d| d.has(b"ActualText"))));
    }
}
