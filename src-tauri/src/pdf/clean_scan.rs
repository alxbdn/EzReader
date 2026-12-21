use std::io::{Cursor, Write};

use base64::Engine;
use flate2::write::ZlibEncoder;
use flate2::Compression;
use image::{DynamicImage, ExtendedColorType, GrayImage, ImageEncoder, ImageFormat, Rgb, RgbImage};
use lopdf::{dictionary, Document, Object, ObjectId, Stream};
use serde::{Deserialize, Serialize};

use crate::pdf::redact;
use crate::pdf::writer;

const MAX_ENCODED_BYTES: usize = 32 * 1024 * 1024;
const MAX_IMAGE_SIDE: u32 = 8000;
const MAX_MRC_BG_SIDE: u32 = 1800;
const BG_NAME: &str = "EzBg";
const FG_NAME: &str = "EzFg";

const STALE_PAGE_KEYS: [&[u8]; 7] =
    [b"Thumb", b"PieceInfo", b"CropBox", b"BleedBox", b"TrimBox", b"ArtBox", b"Metadata"];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum CleanScanMode {
    Color,
    Gray,
    Bw,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanScanOptions {
    pub mode: CleanScanMode,
    pub deskew: bool,
    pub whiten: bool,
    pub remove_borders: bool,
    pub despeckle: bool,
    #[serde(default = "default_quality")]
    pub quality: u8,
}

fn default_quality() -> u8 {
    85
}

impl Default for CleanScanOptions {
    fn default() -> Self {
        Self {
            mode: CleanScanMode::Color,
            deskew: true,
            whiten: true,
            remove_borders: true,
            despeckle: true,
            quality: default_quality(),
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanScanPageInput {
    pub page: u32,
    pub image_base64: String,
    pub width_pt: f64,
    pub height_pt: f64,
}

enum EncodedLayer {
    Mrc { bg_jpeg: Vec<u8>, bg_w: u32, bg_h: u32, fg_flate: Vec<u8>, fg_w: u32, fg_h: u32, ink_rgb: [f64; 3] },
    GrayJpeg { jpeg: Vec<u8>, w: u32, h: u32 },
    BwFlate { flate: Vec<u8>, w: u32, h: u32 },
}

struct PreparedPage {
    page: u32,
    width_pt: f64,
    height_pt: f64,
    layer: EncodedLayer,
}

pub fn preview_clean_scan(image_base64: &str, options: &CleanScanOptions) -> Result<String, String> {
    let img = decode_base64_image(image_base64)?;
    let cleaned = process_rgb(img.to_rgb8(), options);
    let preview = match options.mode {
        CleanScanMode::Color => render_mrc_preview(&cleaned, options),
        CleanScanMode::Gray => {
            let gray = rgb_to_gray(&cleaned);
            DynamicImage::ImageLuma8(gray)
        }
        CleanScanMode::Bw => {
            let mask = compute_text_mask(&cleaned, false, options.despeckle);
            let mut out = GrayImage::new(cleaned.width(), cleaned.height());
            for (dst, &ink) in out.as_mut().iter_mut().zip(mask.iter()) {
                *dst = if ink != 0 { 0 } else { 255 };
            }
            DynamicImage::ImageLuma8(out)
        }
    };
    let mut buf = Cursor::new(Vec::new());
    preview.write_to(&mut buf, ImageFormat::Png).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(buf.into_inner()))
}

pub fn clean_scan_pages(
    doc: &mut Document,
    pages: &[CleanScanPageInput],
    options: &CleanScanOptions,
) -> Result<(), String> {
    if pages.is_empty() {
        return Ok(());
    }
    let page_ids = doc.get_pages();
    for p in pages {
        if !page_ids.contains_key(&p.page) {
            return Err(format!("page {} not found in document", p.page));
        }
    }

    let prepared = prepare_pages_parallel(pages, options)?;
    let meta = writer::load_meta(doc);

    for item in prepared {
        let page_id = page_ids[&item.page];
        let (xobjects, ops) = embed_layer(doc, item.layer, item.width_pt, item.height_pt);
        let content_id = doc.add_object(Stream::new(dictionary! {}, ops.into_bytes()));
        let contents = redact::with_annotation_layer(doc, &meta, item.page, content_id);

        let page = doc.get_object_mut(page_id).and_then(Object::as_dict_mut).map_err(|e| e.to_string())?;
        for key in STALE_PAGE_KEYS {
            page.remove(key);
        }
        page.set("Contents", Object::Array(contents));
        page.set("Resources", dictionary! { "XObject" => xobjects });
        page.set("MediaBox", vec![0.0.into(), 0.0.into(), item.width_pt.into(), item.height_pt.into()]);
    }

    doc.prune_objects();
    Ok(())
}

fn prepare_pages_parallel(
    pages: &[CleanScanPageInput],
    options: &CleanScanOptions,
) -> Result<Vec<PreparedPage>, String> {
    let workers = std::thread::available_parallelism().map(usize::from).unwrap_or(2).min(8).min(pages.len());
    if workers <= 1 {
        return pages.iter().map(|p| prepare_single_page(p, options)).collect();
    }
    let chunk_size = pages.len().div_ceil(workers);
    std::thread::scope(|scope| {
        let mut handles = Vec::new();
        for chunk in pages.chunks(chunk_size) {
            handles.push(scope.spawn(move || {
                chunk.iter().map(|p| prepare_single_page(p, options)).collect::<Result<Vec<_>, String>>()
            }));
        }
        let mut out = Vec::with_capacity(pages.len());
        for h in handles {
            let part = h.join().map_err(|_| String::from("clean scan worker failed"))??;
            out.extend(part);
        }
        Ok(out)
    })
}

fn prepare_single_page(input: &CleanScanPageInput, options: &CleanScanOptions) -> Result<PreparedPage, String> {
    if !input.width_pt.is_finite() || !input.height_pt.is_finite() || input.width_pt <= 0.0 || input.height_pt <= 0.0 {
        return Err(format!("invalid page dimensions on page {}", input.page));
    }
    let img = decode_base64_image(&input.image_base64)?;
    let cleaned = process_rgb(img.to_rgb8(), options);
    let layer = encode_layer(&cleaned, options)?;
    Ok(PreparedPage { page: input.page, width_pt: input.width_pt, height_pt: input.height_pt, layer })
}

fn decode_base64_image(encoded: &str) -> Result<DynamicImage, String> {
    let payload = encoded.split_once(',').map(|(_, b)| b).unwrap_or(encoded);
    if payload.len() > MAX_ENCODED_BYTES {
        return Err("image payload too large".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(payload).map_err(|e| e.to_string())?;
    let img = image::load_from_memory(&bytes).map_err(|e| e.to_string())?;
    if img.width() == 0 || img.height() == 0 || img.width() > MAX_IMAGE_SIDE || img.height() > MAX_IMAGE_SIDE {
        return Err("image dimensions out of bounds".into());
    }
    Ok(img)
}

fn process_rgb(mut rgb: RgbImage, options: &CleanScanOptions) -> RgbImage {
    if options.remove_borders {
        remove_dark_borders(&mut rgb);
    }
    if options.whiten {
        whiten_paper(&mut rgb);
    }
    if options.deskew {
        let angle = estimate_skew_angle(&rgb);
        if angle.abs() >= 0.25 {
            rgb = rotate_bilinear_white(&rgb, angle);
        }
    }
    rgb
}

fn mrc_bg_dims(w: u32, h: u32) -> (u32, u32) {
    let max_side = w.max(h);
    if max_side <= MAX_MRC_BG_SIDE {
        return (w, h);
    }
    let scale = f64::from(MAX_MRC_BG_SIDE) / f64::from(max_side);
    let bg_w = ((f64::from(w) * scale).round() as u32).max(1);
    let bg_h = ((f64::from(h) * scale).round() as u32).max(1);
    (bg_w, bg_h)
}

fn encode_layer(rgb: &RgbImage, options: &CleanScanOptions) -> Result<EncodedLayer, String> {
    let quality = options.quality.clamp(40, 95);
    match options.mode {
        CleanScanMode::Color => {
            let (w, h) = rgb.dimensions();
            let mask = compute_text_mask(rgb, true, options.despeckle);
            let ink_rgb = average_ink_rgb(rgb, &mask);
            let bg_full = inpaint_background(rgb, &mask);
            let (bg_w, bg_h) = mrc_bg_dims(w, h);
            let bg_jpeg = if bg_w == w && bg_h == h {
                encode_rgb_jpeg(&bg_full, quality)?
            } else {
                let bg_scaled = DynamicImage::ImageRgb8(bg_full)
                    .resize_exact(bg_w, bg_h, image::imageops::FilterType::CatmullRom)
                    .to_rgb8();
                encode_rgb_jpeg(&bg_scaled, quality)?
            };
            let packed = pack_1bit_mask(&mask, w, h, true);
            let fg_flate = flate_compress(&packed)?;
            Ok(EncodedLayer::Mrc { bg_jpeg, bg_w, bg_h, fg_flate, fg_w: w, fg_h: h, ink_rgb })
        }
        CleanScanMode::Gray => {
            let gray = rgb_to_gray(rgb);
            let jpeg = encode_gray_jpeg(&gray, quality)?;
            Ok(EncodedLayer::GrayJpeg { jpeg, w: gray.width(), h: gray.height() })
        }
        CleanScanMode::Bw => {
            let (w, h) = rgb.dimensions();
            let mask = compute_text_mask(rgb, false, options.despeckle);
            let packed = pack_1bit_mask(&mask, w, h, true);
            let flate = flate_compress(&packed)?;
            Ok(EncodedLayer::BwFlate { flate, w, h })
        }
    }
}

fn render_mrc_preview(rgb: &RgbImage, options: &CleanScanOptions) -> DynamicImage {
    let (w, h) = rgb.dimensions();
    let mask = compute_text_mask(rgb, true, options.despeckle);
    let ink = average_ink_rgb(rgb, &mask);
    let ir = (ink[0] * 255.0).round().clamp(0.0, 255.0) as u8;
    let ig = (ink[1] * 255.0).round().clamp(0.0, 255.0) as u8;
    let ib = (ink[2] * 255.0).round().clamp(0.0, 255.0) as u8;
    let (bg_w, bg_h) = mrc_bg_dims(w, h);
    let mut comp = if bg_w == w && bg_h == h {
        rgb.clone()
    } else {
        let bg_full = inpaint_background(rgb, &mask);
        let bg_scaled =
            DynamicImage::ImageRgb8(bg_full).resize_exact(bg_w, bg_h, image::imageops::FilterType::CatmullRom);
        bg_scaled.resize_exact(w, h, image::imageops::FilterType::CatmullRom).to_rgb8()
    };
    for (idx, &is_ink) in mask.iter().enumerate() {
        if is_ink != 0 {
            let x = (idx as u32) % w;
            let y = (idx as u32) / w;
            comp.put_pixel(x, y, Rgb([ir, ig, ib]));
        }
    }
    DynamicImage::ImageRgb8(comp)
}

fn embed_layer(doc: &mut Document, layer: EncodedLayer, w_pt: f64, h_pt: f64) -> (lopdf::Dictionary, String) {
    let f = redact::fmt;
    match layer {
        EncodedLayer::Mrc { bg_jpeg, bg_w, bg_h, fg_flate, fg_w, fg_h, ink_rgb } => {
            let bg_id = add_jpeg_xobject(doc, bg_jpeg, bg_w, bg_h, b"DeviceRGB");
            let mut fg_stream = Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => i64::from(fg_w),
                    "Height" => i64::from(fg_h),
                    "ImageMask" => true,
                    "BitsPerComponent" => 1,
                    "Decode" => vec![0.into(), 1.into()],
                    "Filter" => "FlateDecode",
                },
                fg_flate,
            );
            fg_stream.allows_compression = false;
            let fg_id = doc.add_object(fg_stream);
            let ops = format!(
                "q {} 0 0 {} 0 0 cm /{BG_NAME} Do Q\nq {} {} {} rg {} 0 0 {} 0 0 cm /{FG_NAME} Do Q\n",
                f(w_pt),
                f(h_pt),
                f(ink_rgb[0]),
                f(ink_rgb[1]),
                f(ink_rgb[2]),
                f(w_pt),
                f(h_pt),
            );
            (dictionary! { BG_NAME => bg_id, FG_NAME => fg_id }, ops)
        }
        EncodedLayer::GrayJpeg { jpeg, w, h } => {
            let id = add_jpeg_xobject(doc, jpeg, w, h, b"DeviceGray");
            let ops = format!("q {} 0 0 {} 0 0 cm /{BG_NAME} Do Q\n", f(w_pt), f(h_pt));
            (dictionary! { BG_NAME => id }, ops)
        }
        EncodedLayer::BwFlate { flate, w, h } => {
            let mut stream = Stream::new(
                dictionary! {
                    "Type" => "XObject",
                    "Subtype" => "Image",
                    "Width" => i64::from(w),
                    "Height" => i64::from(h),
                    "ColorSpace" => "DeviceGray",
                    "BitsPerComponent" => 1,
                    "Filter" => "FlateDecode",
                },
                flate,
            );
            stream.allows_compression = false;
            let id = doc.add_object(stream);
            let ops = format!("q {} 0 0 {} 0 0 cm /{BG_NAME} Do Q\n", f(w_pt), f(h_pt));
            (dictionary! { BG_NAME => id }, ops)
        }
    }
}

fn add_jpeg_xobject(doc: &mut Document, jpeg: Vec<u8>, w: u32, h: u32, color_space: &[u8]) -> ObjectId {
    let mut stream = Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => i64::from(w),
            "Height" => i64::from(h),
            "ColorSpace" => Object::Name(color_space.to_vec()),
            "BitsPerComponent" => 8,
            "Filter" => "DCTDecode",
        },
        jpeg,
    );
    stream.allows_compression = false;
    doc.add_object(stream)
}

fn luma_of(r: u8, g: u8, b: u8) -> u8 {
    ((77u32 * u32::from(r) + 150u32 * u32::from(g) + 29u32 * u32::from(b)) >> 8) as u8
}

fn rgb_to_gray(rgb: &RgbImage) -> GrayImage {
    let (w, h) = rgb.dimensions();
    let mut out = GrayImage::new(w, h);
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    for (dst, &[r, g, b]) in out.as_mut().iter_mut().zip(chunks.iter()) {
        *dst = luma_of(r, g, b);
    }
    out
}

pub fn remove_dark_borders(rgb: &mut RgbImage) {
    let (w, h) = rgb.dimensions();
    if w < 32 || h < 32 {
        return;
    }
    let max_y = (h / 12).max(2);
    let max_x = (w / 12).max(2);

    let row_mean = |img: &RgbImage, y: u32| -> u32 {
        let mut sum = 0u64;
        for x in 0..w {
            let p = img.get_pixel(x, y).0;
            sum += u64::from(luma_of(p[0], p[1], p[2]));
        }
        (sum / u64::from(w)) as u32
    };
    let col_mean = |img: &RgbImage, x: u32| -> u32 {
        let mut sum = 0u64;
        for y in 0..h {
            let p = img.get_pixel(x, y).0;
            sum += u64::from(luma_of(p[0], p[1], p[2]));
        }
        (sum / u64::from(h)) as u32
    };

    let mut top = 0u32;
    if row_mean(rgb, 0) < 95 {
        while top < max_y && row_mean(rgb, top) < 120 {
            top += 1;
        }
        top = (top + 2).min(max_y);
    }
    let mut bottom = 0u32;
    if row_mean(rgb, h - 1) < 95 {
        while bottom < max_y && row_mean(rgb, h - 1 - bottom) < 120 {
            bottom += 1;
        }
        bottom = (bottom + 2).min(max_y);
    }
    let mut left = 0u32;
    if col_mean(rgb, 0) < 95 {
        while left < max_x && col_mean(rgb, left) < 120 {
            left += 1;
        }
        left = (left + 2).min(max_x);
    }
    let mut right = 0u32;
    if col_mean(rgb, w - 1) < 95 {
        while right < max_x && col_mean(rgb, w - 1 - right) < 120 {
            right += 1;
        }
        right = (right + 2).min(max_x);
    }

    let white = Rgb([255, 255, 255]);
    for y in 0..top {
        for x in 0..w {
            rgb.put_pixel(x, y, white);
        }
    }
    for y in (h - bottom)..h {
        for x in 0..w {
            rgb.put_pixel(x, y, white);
        }
    }
    for y in top..(h - bottom) {
        for x in 0..left {
            rgb.put_pixel(x, y, white);
        }
        for x in (w - right)..w {
            rgb.put_pixel(x, y, white);
        }
    }
}

pub fn estimate_skew_angle(rgb: &RgbImage) -> f64 {
    let (w, h) = rgb.dimensions();
    if w < 32 || h < 32 {
        return 0.0;
    }
    let max_dim = w.max(h);
    let scale = if max_dim > 480 { 480.0 / f64::from(max_dim) } else { 1.0 };
    let sw = ((f64::from(w) * scale).round() as u32).max(16);
    let sh = ((f64::from(h) * scale).round() as u32).max(16);
    let small =
        DynamicImage::ImageRgb8(rgb.clone()).resize_exact(sw, sh, image::imageops::FilterType::Triangle).to_luma8();

    let mut sum = 0u64;
    for &p in small.as_raw() {
        sum += u64::from(p);
    }
    let mean = (sum / (u64::from(sw) * u64::from(sh)).max(1)) as u8;
    let thresh = mean.saturating_sub(28).clamp(40, 200);

    let cx = f64::from(sw) * 0.5;
    let cy = f64::from(sh) * 0.5;
    let mut points: Vec<(f64, f64)> = Vec::new();
    let margin_x = sw / 20;
    let margin_y = sh / 20;
    for y in margin_y..(sh - margin_y) {
        for x in margin_x..(sw - margin_x) {
            if small.get_pixel(x, y).0[0] < thresh {
                points.push((f64::from(x) - cx, f64::from(y) - cy));
            }
        }
    }
    if points.len() < 80 {
        return 0.0;
    }

    let diag = (f64::from(sw).hypot(f64::from(sh))).ceil() as usize;
    let mut bins = vec![0u32; diag + 4];
    let offset = (diag as f64) * 0.5;

    let mut score_angle = |deg: f64| -> f64 {
        bins.fill(0);
        let rad = deg.to_radians();
        let (sin_a, cos_a) = rad.sin_cos();
        for &(dx, dy) in &points {
            let py = dy * cos_a - dx * sin_a + offset;
            let idx = py.round() as isize;
            if idx >= 0 && (idx as usize) < bins.len() {
                bins[idx as usize] += 1;
            }
        }
        bins.iter().map(|&c| f64::from(c) * f64::from(c)).sum()
    };

    let zero_score = score_angle(0.0);
    let mut best_deg = 0.0f64;
    let mut best_score = zero_score;
    for step in -10..=10 {
        let deg = f64::from(step) * 0.5;
        let s = score_angle(deg);
        if s > best_score {
            best_score = s;
            best_deg = deg;
        }
    }
    let coarse = best_deg;
    for step in -6..=6 {
        let deg = (coarse + f64::from(step) * 0.1).clamp(-5.0, 5.0);
        let s = score_angle(deg);
        if s > best_score {
            best_score = s;
            best_deg = deg;
        }
    }
    if best_deg.abs() < 0.25 || best_score <= zero_score * 1.06 {
        return 0.0;
    }
    best_deg
}

pub fn rotate_bilinear_white(rgb: &RgbImage, angle_deg: f64) -> RgbImage {
    let (w, h) = rgb.dimensions();
    let mut out = RgbImage::from_pixel(w, h, Rgb([255, 255, 255]));
    let rad = angle_deg.to_radians();
    let (sin_a, cos_a) = rad.sin_cos();
    let cx = f64::from(w) * 0.5;
    let cy = f64::from(h) * 0.5;
    let max_x = (w - 1) as f64;
    let max_y = (h - 1) as f64;

    for y in 0..h {
        let dy = f64::from(y) - cy;
        for x in 0..w {
            let dx = f64::from(x) - cx;
            let sx = cx + dx * cos_a - dy * sin_a;
            let sy = cy + dx * sin_a + dy * cos_a;
            if sx < 0.0 || sy < 0.0 || sx >= max_x || sy >= max_y {
                continue;
            }
            let x0 = sx.floor() as u32;
            let y0 = sy.floor() as u32;
            let fx = sx - f64::from(x0);
            let fy = sy - f64::from(y0);
            let p00 = rgb.get_pixel(x0, y0).0;
            let p10 = rgb.get_pixel(x0 + 1, y0).0;
            let p01 = rgb.get_pixel(x0, y0 + 1).0;
            let p11 = rgb.get_pixel(x0 + 1, y0 + 1).0;
            let mut px = [255u8; 3];
            for c in 0..3 {
                let top = f64::from(p00[c]) * (1.0 - fx) + f64::from(p10[c]) * fx;
                let bot = f64::from(p01[c]) * (1.0 - fx) + f64::from(p11[c]) * fx;
                px[c] = (top * (1.0 - fy) + bot * fy).round().clamp(0.0, 255.0) as u8;
            }
            out.put_pixel(x, y, Rgb(px));
        }
    }
    out
}

fn build_luma_integrals(rgb: &RgbImage) -> (Vec<u64>, Vec<u64>) {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let stride = w + 1;
    let mut sum = vec![0u64; stride * (h + 1)];
    let mut sq = vec![0u64; stride * (h + 1)];
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    for y in 0..h {
        let mut row_s = 0u64;
        let mut row_q = 0u64;
        let prev = y * stride;
        let curr = (y + 1) * stride;
        for x in 0..w {
            let [r, g, b] = chunks[y * w + x];
            let l = u64::from(luma_of(r, g, b));
            row_s += l;
            row_q += l * l;
            sum[curr + x + 1] = sum[prev + x + 1] + row_s;
            sq[curr + x + 1] = sq[prev + x + 1] + row_q;
        }
    }
    (sum, sq)
}

fn window_sum(integral: &[u64], stride: usize, x0: usize, y0: usize, x1: usize, y1: usize) -> u64 {
    integral[y1 * stride + x1] + integral[y0 * stride + x0] - integral[y0 * stride + x1] - integral[y1 * stride + x0]
}

fn paper_luma_floor(rgb: &RgbImage) -> u8 {
    let mut hist = [0u32; 256];
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    if chunks.is_empty() {
        return 125;
    }
    for &[r, g, b] in chunks {
        hist[usize::from(luma_of(r, g, b))] += 1;
    }
    let target = (chunks.len() * 3) / 4;
    let mut acc = 0usize;
    let mut p75 = 255u8;
    for (v, &c) in hist.iter().enumerate() {
        acc += c as usize;
        if acc >= target {
            p75 = v as u8;
            break;
        }
    }
    (f64::from(p75) * 0.68).round().clamp(115.0, 175.0) as u8
}

fn build_paper_integrals(rgb: &RgbImage) -> ([Vec<u64>; 3], Vec<u64>) {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let stride = w + 1;
    let len = stride * (h + 1);
    let mut sum_r = vec![0u64; len];
    let mut sum_g = vec![0u64; len];
    let mut sum_b = vec![0u64; len];
    let mut count = vec![0u64; len];
    let floor = paper_luma_floor(rgb);
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    for y in 0..h {
        let (mut rr, mut rg, mut rb, mut rc) = (0u64, 0u64, 0u64, 0u64);
        let prev = y * stride;
        let curr = (y + 1) * stride;
        for x in 0..w {
            let [r, g, b] = chunks[y * w + x];
            let luma = luma_of(r, g, b);
            let sat = r.max(g).max(b) - r.min(g).min(b);
            if luma >= floor && sat < 50 {
                rr += u64::from(r);
                rg += u64::from(g);
                rb += u64::from(b);
                rc += 1;
            }
            sum_r[curr + x + 1] = sum_r[prev + x + 1] + rr;
            sum_g[curr + x + 1] = sum_g[prev + x + 1] + rg;
            sum_b[curr + x + 1] = sum_b[prev + x + 1] + rb;
            count[curr + x + 1] = count[prev + x + 1] + rc;
        }
    }
    ([sum_r, sum_g, sum_b], count)
}

fn is_scanned_paper(rgb: &RgbImage) -> bool {
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    if chunks.is_empty() {
        return false;
    }
    let mut off_white = 0usize;
    for &[r, g, b] in chunks {
        let luma = luma_of(r, g, b);
        let sat = r.max(g).max(b) - r.min(g).min(b);
        if sat < 30 && (185..=253).contains(&luma) {
            off_white += 1;
        }
    }
    off_white * 100 >= chunks.len() * 8
}

fn luma_plane(rgb: &RgbImage) -> Vec<u8> {
    let (chunks, _) = rgb.as_raw().as_chunks::<3>();
    chunks.iter().map(|&[r, g, b]| luma_of(r, g, b)).collect()
}

fn smooth_ramp(v: f32, lo: f32, hi: f32) -> f32 {
    let t = ((v - lo) / (hi - lo)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn filter_grid(
    src: &[f32],
    w: usize,
    h: usize,
    rad: usize,
    fold: impl Fn(&mut dyn Iterator<Item = f32>) -> f32,
) -> Vec<f32> {
    let mut horiz = vec![0f32; w * h];
    for y in 0..h {
        for x in 0..w {
            let (x0, x1) = (x.saturating_sub(rad), (x + rad + 1).min(w));
            horiz[y * w + x] = fold(&mut src[y * w + x0..y * w + x1].iter().copied());
        }
    }
    let mut out = vec![0f32; w * h];
    for y in 0..h {
        let (y0, y1) = (y.saturating_sub(rad), (y + rad + 1).min(h));
        for x in 0..w {
            out[y * w + x] = fold(&mut (y0..y1).map(|ny| horiz[ny * w + x]));
        }
    }
    out
}

fn flatten_local_shadows(rgb: &mut RgbImage) {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let cell = (w.min(h) / 600).clamp(1, 6);
    let (gw, gh) = (w.div_ceil(cell), h.div_ceil(cell));
    let (chunks, _) = rgb.as_mut().as_chunks_mut::<3>();
    let mut grid = vec![0f32; gw * gh];
    let mut filled = vec![0f32; gw * gh];
    for (idx, &[r, g, b]) in chunks.iter().enumerate() {
        let sat = r.max(g).max(b) - r.min(g).min(b);
        let v = if sat >= 50 { 255.0 } else { f32::from(luma_of(r, g, b)) };
        let slot = (idx / w / cell) * gw + (idx % w) / cell;
        grid[slot] += v;
        filled[slot] += 1.0;
    }
    for (sum, n) in grid.iter_mut().zip(&filled) {
        *sum /= n;
    }
    let dilated = filter_grid(&grid, gw, gh, 8, |it| it.fold(0.0, f32::max));
    let mut paper = filter_grid(&dilated, gw, gh, 8, |it| it.fold(255.0, f32::min));
    for v in &mut paper {
        if *v < 135.0 {
            *v = 255.0;
        }
    }
    let paper = filter_grid(&paper, gw, gh, 2, |it| {
        let (sum, n) = it.fold((0.0, 0.0), |(s, n), v| (s + v, n + 1.0));
        sum / n
    });

    let coord = |v: usize, max: usize| {
        let c = ((v as f32 + 0.5) / cell as f32 - 0.5).clamp(0.0, (max - 1) as f32);
        let i = c as usize;
        (i, (i + 1).min(max - 1), c - i as f32)
    };
    for y in 0..h {
        let (y0, y1, fy) = coord(y, gh);
        for x in 0..w {
            let (x0, x1, fx) = coord(x, gw);
            let top = paper[y0 * gw + x0] * (1.0 - fx) + paper[y0 * gw + x1] * fx;
            let bottom = paper[y1 * gw + x0] * (1.0 - fx) + paper[y1 * gw + x1] * fx;
            let gain = 255.0 / (top * (1.0 - fy) + bottom * fy).max(1.0);
            for c in &mut chunks[y * w + x] {
                *c = (f32::from(*c) * gain).round().min(255.0) as u8;
            }
        }
    }
}

fn box_blur(src: &[u8], w: usize, h: usize, rad: usize) -> Vec<u8> {
    if rad == 0 {
        return src.to_vec();
    }
    let mut horiz = vec![0u8; w * h];
    for (row, out) in src.chunks_exact(w).zip(horiz.chunks_exact_mut(w)) {
        let mut sum: u32 = row[..rad.min(w)].iter().map(|&v| u32::from(v)).sum();
        for x in 0..w {
            if x + rad < w {
                sum += u32::from(row[x + rad]);
            }
            if x > rad {
                sum -= u32::from(row[x - rad - 1]);
            }
            let n = (x + rad + 1).min(w) - x.saturating_sub(rad);
            out[x] = ((sum + n as u32 / 2) / n as u32) as u8;
        }
    }
    let mut out = vec![0u8; w * h];
    let mut sums = vec![0u32; w];
    for row in horiz.chunks_exact(w).take(rad) {
        for (sum, &v) in sums.iter_mut().zip(row) {
            *sum += u32::from(v);
        }
    }
    for y in 0..h {
        let entering = (y + rad < h).then(|| &horiz[(y + rad) * w..(y + rad + 1) * w]);
        let leaving = (y > rad).then(|| &horiz[(y - rad - 1) * w..(y - rad) * w]);
        let n = ((y + rad + 1).min(h) - y.saturating_sub(rad)) as u32;
        for x in 0..w {
            sums[x] += entering.map_or(0, |r| u32::from(r[x]));
            sums[x] -= leaving.map_or(0, |r| u32::from(r[x]));
            out[y * w + x] = ((sums[x] + n / 2) / n) as u8;
        }
    }
    out
}

fn stroke_relief(luma: &[u8], w: usize, h: usize, scale: usize) -> Vec<i16> {
    let soft = box_blur(luma, w, h, scale);
    let mut out = vec![0i16; w * h];
    let reaches = [2 * scale, 4 * scale];
    let margin = reaches[1];
    for y in margin..h.saturating_sub(margin) {
        for x in margin..w.saturating_sub(margin) {
            let i = y * w + x;
            let center = soft[i];
            if center >= 251 {
                continue;
            }
            let (mut valley, mut ridge) = (0u8, 0u8);
            for reach in reaches {
                let diag = (reach * 5).div_ceil(7);
                for step in [reach, reach * w, diag * (w + 1), diag * (w - 1)] {
                    let (a, b) = (soft[i - step], soft[i + step]);
                    valley = valley.max(a.min(b).saturating_sub(center));
                    ridge = ridge.max(center.saturating_sub(a.max(b)));
                }
            }
            if center < 150 {
                ridge = 0;
            }
            out[i] = i16::from(valley.saturating_sub(4)) - i16::from(ridge.saturating_sub(4));
        }
    }
    out
}

fn restore_ink(rgb: &mut RgbImage) {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let scale = ((w.min(h) + 400) / 800).clamp(1, 5);
    let luma = box_blur(&luma_plane(rgb), w, h, scale / 2);
    let relief = stroke_relief(&luma, w, h, scale);
    let boosted: Vec<u8> = luma
        .iter()
        .zip(&relief)
        .map(|(&l, &v)| (f32::from(255 - l) + 2.4 * f32::from(v)).clamp(0.0, 255.0) as u8)
        .collect();
    let mut ink: Vec<u8> = boosted.iter().map(|&d| u8::from(d >= 110)).collect();
    let faint: Vec<u8> = boosted.iter().map(|&d| u8::from(d >= 26)).collect();
    grow_weak_strokes(&mut ink, &faint, w, h, 5 * scale);

    let (chunks, _) = rgb.as_mut().as_chunks_mut::<3>();
    for (idx, px) in chunks.iter_mut().enumerate() {
        let [r, g, b] = *px;
        let sat = f32::from(r.max(g).max(b) - r.min(g).min(b));
        let neutral = 1.0 - smooth_ramp(sat, 26.0, 56.0);
        if neutral <= 0.0 {
            continue;
        }
        let (depth, paper_depth) =
            if ink[idx] != 0 { (f32::from(boosted[idx]), 22.0) } else { (f32::from(255 - luma[idx]), 36.0) };
        let t = 1.0 - ((depth - paper_depth) / (185.0 - paper_depth)).clamp(0.0, 1.0);
        let target = 255.0 * t.powf(1.25);
        for c in px {
            let v = f32::from(*c);
            *c = (v + (target - v) * neutral).round().clamp(0.0, 255.0) as u8;
        }
    }
}

pub fn whiten_paper(rgb: &mut RgbImage) {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    if w == 0 || h == 0 {
        return;
    }
    let scanned = is_scanned_paper(rgb);
    let ([sum_r, sum_g, sum_b], count) = build_paper_integrals(rgb);
    let stride = w + 1;
    let rad = (w.min(h) / 24).clamp(16, 56);
    let raw = rgb.as_mut();
    let (chunks, _) = raw.as_chunks_mut::<3>();

    for y in 0..h {
        let y0 = y.saturating_sub(rad);
        let y1 = (y + rad + 1).min(h);
        for x in 0..w {
            let x0 = x.saturating_sub(rad);
            let x1 = (x + rad + 1).min(w);
            let area = ((x1 - x0) * (y1 - y0)) as u64;
            let cnt = window_sum(&count, stride, x0, y0, x1, y1);
            if cnt == 0 || cnt * 16 < area {
                continue;
            }
            let denom = cnt as f64;
            let bg_r = window_sum(&sum_r, stride, x0, y0, x1, y1) as f64 / denom;
            let bg_g = window_sum(&sum_g, stride, x0, y0, x1, y1) as f64 / denom;
            let bg_b = window_sum(&sum_b, stride, x0, y0, x1, y1) as f64 / denom;
            let bg_luma = 0.299 * bg_r + 0.587 * bg_g + 0.114 * bg_b;
            let bg_sat = bg_r.max(bg_g).max(bg_b) - bg_r.min(bg_g).min(bg_b);
            if !scanned && bg_luma >= 248.0 && bg_sat <= 6.0 {
                continue;
            }
            let gr = (255.0 / bg_r.max(95.0)).min(2.6);
            let gg = (255.0 / bg_g.max(95.0)).min(2.6);
            let gb = (255.0 / bg_b.max(95.0)).min(2.6);
            let idx = y * w + x;
            let px = &mut chunks[idx];
            let mut r = (f64::from(px[0]) * gr).clamp(0.0, 255.0);
            let mut g = (f64::from(px[1]) * gg).clamp(0.0, 255.0);
            let mut b = (f64::from(px[2]) * gb).clamp(0.0, 255.0);
            let luma = 0.299 * r + 0.587 * g + 0.114 * b;
            let sat = r.max(g).max(b) - r.min(g).min(b);
            if !scanned && luma > 240.0 && sat < 18.0 {
                r = 255.0;
                g = 255.0;
                b = 255.0;
            } else if !scanned && luma < 110.0 && sat < 28.0 {
                r *= 0.85;
                g *= 0.85;
                b *= 0.85;
            }
            px[0] = r.round() as u8;
            px[1] = g.round() as u8;
            px[2] = b.round() as u8;
        }
    }
    if scanned {
        flatten_local_shadows(rgb);
        restore_ink(rgb);
    }
}

fn build_bright_luma_integrals(luma: &[u8], w: usize, h: usize) -> (Vec<u64>, Vec<u64>) {
    let stride = w + 1;
    let len = stride * (h + 1);
    let mut sum = vec![0u64; len];
    let mut count = vec![0u64; len];
    for y in 0..h {
        let (mut rs, mut rc) = (0u64, 0u64);
        let prev = y * stride;
        let curr = (y + 1) * stride;
        for x in 0..w {
            let v = luma[y * w + x];
            if v >= 100 {
                rs += u64::from(v);
                rc += 1;
            }
            sum[curr + x + 1] = sum[prev + x + 1] + rs;
            count[curr + x + 1] = count[prev + x + 1] + rc;
        }
    }
    (sum, count)
}

fn close_stroke_pinholes(mask: &mut [u8], w: usize, h: usize) {
    if w < 3 || h < 3 {
        return;
    }
    let copy = mask.to_vec();
    for y in 1..(h - 1) {
        for x in 1..(w - 1) {
            let idx = y * w + x;
            if copy[idx] != 0 {
                continue;
            }
            let cardinal =
                copy[(y - 1) * w + x] + copy[y * w + (x - 1)] + copy[y * w + (x + 1)] + copy[(y + 1) * w + x];
            let diag = copy[(y - 1) * w + (x - 1)]
                + copy[(y - 1) * w + (x + 1)]
                + copy[(y + 1) * w + (x - 1)]
                + copy[(y + 1) * w + (x + 1)];
            if cardinal >= 3 || cardinal + diag >= 6 {
                mask[idx] = 1;
            }
        }
    }
}

fn grow_weak_strokes(mask: &mut [u8], weak: &[u8], w: usize, h: usize, passes: usize) {
    if w < 3 || h < 3 {
        return;
    }
    for _ in 0..passes {
        let prev = mask.to_vec();
        let mut changed = false;
        for y in 1..(h - 1) {
            for x in 1..(w - 1) {
                let idx = y * w + x;
                if prev[idx] != 0 || weak[idx] == 0 {
                    continue;
                }
                let touches = prev[(y - 1) * w + (x - 1)]
                    | prev[(y - 1) * w + x]
                    | prev[(y - 1) * w + (x + 1)]
                    | prev[y * w + (x - 1)]
                    | prev[y * w + (x + 1)]
                    | prev[(y + 1) * w + (x - 1)]
                    | prev[(y + 1) * w + x]
                    | prev[(y + 1) * w + (x + 1)];
                if touches != 0 {
                    mask[idx] = 1;
                    changed = true;
                }
            }
        }
        if !changed {
            break;
        }
    }
}

fn compute_text_mask(rgb: &RgbImage, neutral_only: bool, despeckle: bool) -> Vec<u8> {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let (sum, sq) = build_luma_integrals(rgb);
    let stride = w + 1;
    let rad = if neutral_only { (w.min(h) / 40).clamp(8, 28) } else { (w.min(h) / 20).clamp(16, 48) };
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    let mut mask = vec![0u8; w * h];
    let mut weak = if neutral_only { Vec::new() } else { vec![0u8; w * h] };
    let max_luma = if neutral_only { 85.0 } else { 224.0 };
    let raw_luma: Vec<u8> = if neutral_only { Vec::new() } else { luma_plane(rgb) };
    let (bright_sum, bright_cnt) =
        if neutral_only { (Vec::new(), Vec::new()) } else { build_bright_luma_integrals(&raw_luma, w, h) };

    for y in 0..h {
        let y0 = y.saturating_sub(rad);
        let y1 = (y + rad + 1).min(h);
        for x in 0..w {
            let x0 = x.saturating_sub(rad);
            let x1 = (x + rad + 1).min(w);
            let area = ((x1 - x0) * (y1 - y0)) as f64;
            let s = window_sum(&sum, stride, x0, y0, x1, y1) as f64;
            let q = window_sum(&sq, stride, x0, y0, x1, y1) as f64;
            let mean = s / area;
            let var = (q / area - mean * mean).max(0.0);
            let std = var.sqrt();
            let [r, g, b] = chunks[y * w + x];
            let sat = r.max(g).max(b) - r.min(g).min(b);
            let idx = y * w + x;
            if neutral_only {
                let t = (mean * (1.0 + 0.22 * (std / 128.0 - 1.0))).clamp(38.0, 222.0);
                let luma = f64::from(luma_of(r, g, b));
                if luma < t && luma < max_luma && sat < 28 {
                    mask[idx] = 1;
                }
            } else {
                let bc = window_sum(&bright_cnt, stride, x0, y0, x1, y1);
                let bg = if bc * 16 >= ((x1 - x0) * (y1 - y0)) as u64 && bc > 0 {
                    window_sum(&bright_sum, stride, x0, y0, x1, y1) as f64 / (bc as f64)
                } else {
                    mean
                };
                let ref_luma = mean.max(bg);
                let t = (ref_luma * 0.62).clamp(60.0, 224.0);
                let t_weak = (ref_luma * 0.72).clamp(t + 8.0, 238.0);
                let luma = f64::from(raw_luma[idx]);
                if luma < t && luma < max_luma {
                    mask[idx] = 1;
                } else if luma < t_weak {
                    weak[idx] = 1;
                }
            }
        }
    }

    if !neutral_only {
        grow_weak_strokes(&mut mask, &weak, w, h, 2);
        close_stroke_pinholes(&mut mask, w, h);
    }
    if despeckle {
        despeckle_mask(&mut mask, w, h);
    }
    mask
}

fn despeckle_mask(mask: &mut [u8], w: usize, h: usize) {
    if w < 3 || h < 3 {
        return;
    }
    let copy = mask.to_vec();
    for y in 1..(h - 1) {
        for x in 1..(w - 1) {
            let idx = y * w + x;
            if copy[idx] == 0 {
                continue;
            }
            let neighbors = copy[(y - 1) * w + (x - 1)]
                + copy[(y - 1) * w + x]
                + copy[(y - 1) * w + (x + 1)]
                + copy[y * w + (x - 1)]
                + copy[y * w + (x + 1)]
                + copy[(y + 1) * w + (x - 1)]
                + copy[(y + 1) * w + x]
                + copy[(y + 1) * w + (x + 1)];
            if neighbors == 0 {
                mask[idx] = 0;
            }
        }
    }
}

fn average_ink_rgb(rgb: &RgbImage, mask: &[u8]) -> [f64; 3] {
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    let (mut sr, mut sg, mut sb, mut count) = (0u64, 0u64, 0u64, 0u64);
    for (&m, &[r, g, b]) in mask.iter().zip(chunks.iter()) {
        if m != 0 {
            sr += u64::from(r);
            sg += u64::from(g);
            sb += u64::from(b);
            count += 1;
        }
    }
    if count == 0 {
        return [0.08, 0.08, 0.08];
    }
    let c = count as f64 * 255.0;
    [(sr as f64 / c).clamp(0.0, 0.35), (sg as f64 / c).clamp(0.0, 0.35), (sb as f64 / c).clamp(0.0, 0.35)]
}

fn inpaint_background(rgb: &RgbImage, mask: &[u8]) -> RgbImage {
    let (w, h) = (rgb.width() as usize, rgb.height() as usize);
    let mut out = rgb.clone();
    let raw = rgb.as_raw();
    let (chunks, _) = raw.as_chunks::<3>();
    for y in 0..h {
        let y0 = y.saturating_sub(2);
        let y1 = (y + 3).min(h);
        for x in 0..w {
            if mask[y * w + x] == 0 {
                continue;
            }
            let x0 = x.saturating_sub(2);
            let x1 = (x + 3).min(w);
            let (mut sr, mut sg, mut sb, mut cnt) = (0u32, 0u32, 0u32, 0u32);
            for ny in y0..y1 {
                for nx in x0..x1 {
                    let nidx = ny * w + nx;
                    if mask[nidx] == 0 {
                        let [r, g, b] = chunks[nidx];
                        sr += u32::from(r);
                        sg += u32::from(g);
                        sb += u32::from(b);
                        cnt += 1;
                    }
                }
            }
            let fill = match (sr.checked_div(cnt), sg.checked_div(cnt), sb.checked_div(cnt)) {
                (Some(r), Some(g), Some(b)) => Rgb([r as u8, g as u8, b as u8]),
                _ => Rgb([255, 255, 255]),
            };
            out.put_pixel(x as u32, y as u32, fill);
        }
    }
    out
}

fn pack_1bit_mask(mask: &[u8], w: u32, h: u32, zero_is_ink: bool) -> Vec<u8> {
    let row_bytes = (w as usize).div_ceil(8);
    let mut out = vec![if zero_is_ink { 0xFF } else { 0x00 }; row_bytes * (h as usize)];
    for y in 0..(h as usize) {
        let row_out = &mut out[y * row_bytes..(y + 1) * row_bytes];
        let row_in = &mask[y * (w as usize)..(y + 1) * (w as usize)];
        for (x, &ink) in row_in.iter().enumerate() {
            let bit = if zero_is_ink { ink == 0 } else { ink != 0 };
            let byte = &mut row_out[x / 8];
            let shift = 7 - (x % 8);
            if bit {
                *byte |= 1 << shift;
            } else {
                *byte &= !(1 << shift);
            }
        }
    }
    out
}

fn flate_compress(data: &[u8]) -> Result<Vec<u8>, String> {
    let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
    enc.write_all(data).map_err(|e| e.to_string())?;
    enc.finish().map_err(|e| e.to_string())
}

fn encode_rgb_jpeg(img: &RgbImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
        .write_image(img.as_raw(), img.width(), img.height(), ExtendedColorType::Rgb8)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

fn encode_gray_jpeg(img: &GrayImage, quality: u8) -> Result<Vec<u8>, String> {
    let mut out = Cursor::new(Vec::new());
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality)
        .write_image(img.as_raw(), img.width(), img.height(), ExtendedColorType::L8)
        .map_err(|e| e.to_string())?;
    Ok(out.into_inner())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn synthetic_text_scan(w: u32, h: u32) -> RgbImage {
        let mut img = RgbImage::from_pixel(w, h, Rgb([245, 240, 225]));
        for line in 0..8 {
            let y0 = 40 + line * 36;
            for y in y0..(y0 + 8).min(h) {
                for x in 36..(w - 36) {
                    if (x / 12) % 5 != 0 {
                        img.put_pixel(x, y, Rgb([24, 24, 24]));
                    }
                }
            }
        }
        img
    }

    fn png_b64(img: &RgbImage) -> String {
        let mut buf = Cursor::new(Vec::new());
        DynamicImage::ImageRgb8(img.clone()).write_to(&mut buf, ImageFormat::Png).unwrap();
        base64::engine::general_purpose::STANDARD.encode(buf.into_inner())
    }

    fn one_page_doc() -> Document {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let content_id = doc.add_object(Stream::new(dictionary! {}, Vec::new()));
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => content_id,
            "Resources" => dictionary! {},
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        doc
    }

    #[test]
    fn deskew_recovers_tilted_text_angle_within_half_degree() {
        let straight = synthetic_text_scan(360, 360);
        let tilted = rotate_bilinear_white(&straight, -3.0);
        let estimated = estimate_skew_angle(&tilted);
        assert!((estimated - 3.0).abs() <= 0.4, "expected ~3.0 deg skew estimate, got {estimated}");
    }

    #[test]
    fn whiten_paper_brightens_shadowed_background_and_preserves_ink() {
        let mut img = RgbImage::new(200, 200);
        for y in 0..200 {
            let bg = (135 + (y * 70) / 200) as u8;
            for x in 0..200 {
                img.put_pixel(x, y, Rgb([bg, bg.saturating_sub(6), bg.saturating_sub(18)]));
            }
        }
        for y in 95..105 {
            for x in 40..160 {
                img.put_pixel(x, y, Rgb([20, 20, 20]));
            }
        }
        whiten_paper(&mut img);
        assert!(img.get_pixel(10, 10).0[0] >= 245);
        assert!(img.get_pixel(100, 100).0[0] <= 50);
    }

    #[test]
    fn clean_scan_writes_valid_mrc_gray_and_bw_pdf_layers() {
        let scan = synthetic_text_scan(240, 320);
        let b64 = png_b64(&scan);
        let input = CleanScanPageInput { page: 1, image_base64: b64.clone(), width_pt: 595.0, height_pt: 842.0 };

        for (mode, expect_mask, expect_1bit) in
            [(CleanScanMode::Color, true, false), (CleanScanMode::Gray, false, false), (CleanScanMode::Bw, false, true)]
        {
            let mut doc = one_page_doc();
            let opts = CleanScanOptions { mode, ..CleanScanOptions::default() };
            clean_scan_pages(&mut doc, std::slice::from_ref(&input), &opts).unwrap();
            let mut saved = Vec::new();
            doc.save_to(&mut saved).unwrap();
            let reloaded = Document::load_mem(&saved).unwrap();
            assert_eq!(reloaded.get_pages().len(), 1);
            let has_image_mask = reloaded.objects.values().any(|o| {
                matches!(o, Object::Stream(s) if s.dict.get(b"ImageMask").ok().and_then(|v| v.as_bool().ok()) == Some(true))
            });
            let has_1bit_gray = reloaded.objects.values().any(|o| {
                matches!(
                    o,
                    Object::Stream(s)
                        if s.dict.get(b"BitsPerComponent").ok().and_then(|v| v.as_i64().ok()) == Some(1)
                            && s.dict.get(b"ColorSpace").ok().and_then(|v| v.as_name().ok()) == Some(b"DeviceGray")
                )
            });
            assert_eq!(has_image_mask, expect_mask);
            assert_eq!(has_1bit_gray, expect_1bit);
        }

        let preview = preview_clean_scan(&b64, &CleanScanOptions::default()).unwrap();
        assert!(!preview.is_empty());
    }

    #[test]
    fn clean_digital_page_stays_sharp_without_eroding_thin_strokes_or_colors() {
        let mut img = RgbImage::from_pixel(240, 320, Rgb([255, 255, 255]));
        for y in 24..44 {
            for x in 40..200 {
                img.put_pixel(x, y, Rgb([116, 81, 235]));
            }
        }
        for line in 0..4 {
            let y0 = 80 + line * 32;
            for x in 32..208 {
                img.put_pixel(x, y0, Rgb([24, 24, 24]));
                img.put_pixel(x, y0 + 1, Rgb([24, 24, 24]));
            }
        }
        for y in 220..236 {
            img.put_pixel(60, y, Rgb([20, 20, 20]));
        }
        for x in 40..120 {
            img.put_pixel(x, 285, Rgb([180, 180, 180]));
            img.put_pixel(x, 286, Rgb([180, 180, 180]));
        }

        assert_eq!(estimate_skew_angle(&img), 0.0);

        let b64 = png_b64(&img);
        let out_b64 = preview_clean_scan(&b64, &CleanScanOptions::default()).unwrap();
        let out_bytes = base64::engine::general_purpose::STANDARD.decode(&out_b64).unwrap();
        let out = image::load_from_memory(&out_bytes).unwrap().to_rgb8();

        assert_eq!(out.dimensions(), (240, 320));
        assert_eq!(out.get_pixel(120, 34).0, [116, 81, 235]);
        assert!(out.get_pixel(60, 228).0[0] <= 60);
        assert!(out.get_pixel(80, 285).0[0] <= 195);

        let mut mask = vec![0u8; 25];
        mask[6] = 1;
        mask[17] = 1;
        mask[18] = 1;
        despeckle_mask(&mut mask, 5, 5);
        assert_eq!(mask[6], 0);
        assert_eq!(mask[17], 1);
        assert_eq!(mask[18], 1);
    }

    #[test]
    fn scanned_receipt_removes_bleed_through_and_keeps_bw_strokes_solid() {
        let mut img = RgbImage::from_pixel(240, 320, Rgb([245, 243, 238]));
        for y in 20..50 {
            for x in 30..110 {
                img.put_pixel(x, y, Rgb([222, 222, 220]));
            }
        }
        for y in 250..290 {
            for x in 0..240 {
                img.put_pixel(x, y, Rgb([185, 182, 178]));
            }
        }
        for y in 120..124 {
            for x in 40..200 {
                img.put_pixel(x, y, Rgb([115, 115, 115]));
            }
        }
        for x in 40..200 {
            img.put_pixel(x, 124, Rgb([210, 210, 208]));
        }
        for bar in 0..8 {
            let bx = 40 + bar * 12;
            for y in 160..210 {
                for x in bx..(bx + 6) {
                    img.put_pixel(x, y, Rgb([125, 125, 125]));
                }
            }
        }
        img.put_pixel(43, 185, Rgb([170, 170, 170]));

        let b64 = png_b64(&img);
        let color_b64 = preview_clean_scan(&b64, &CleanScanOptions::default()).unwrap();
        let color_bytes = base64::engine::general_purpose::STANDARD.decode(&color_b64).unwrap();
        let color_out = image::load_from_memory(&color_bytes).unwrap().to_rgb8();

        assert!(color_out.get_pixel(60, 35).0[0] >= 250);
        assert!(color_out.get_pixel(120, 270).0[0] >= 250);
        assert!(color_out.get_pixel(100, 122).0[0] <= 95);
        assert!(color_out.get_pixel(100, 124).0[0] <= 240);

        let bw_opts = CleanScanOptions { mode: CleanScanMode::Bw, ..CleanScanOptions::default() };
        let bw_b64 = preview_clean_scan(&b64, &bw_opts).unwrap();
        let bw_bytes = base64::engine::general_purpose::STANDARD.decode(&bw_b64).unwrap();
        let bw_out = image::load_from_memory(&bw_bytes).unwrap().to_luma8();

        assert_eq!(bw_out.get_pixel(60, 35).0[0], 255);
        assert_eq!(bw_out.get_pixel(100, 122).0[0], 0);
        assert_eq!(bw_out.get_pixel(43, 185).0[0], 0);
    }

    fn creased_receipt() -> RgbImage {
        let mut img = RgbImage::from_pixel(800, 800, Rgb([244, 242, 238]));
        for y in 300..420 {
            for x in 0..800 {
                img.put_pixel(x, y, Rgb([168, 160, 152]));
            }
        }
        for x in (100..700).step_by(40) {
            for y0 in [200, 350] {
                let (faint, ink) =
                    if y0 == 200 { ([206, 204, 202], [88, 84, 92]) } else { ([138, 132, 126], [62, 58, 60]) };
                for y in y0..(y0 + 20) {
                    for dx in [0, 1, 2, 14, 15, 16] {
                        img.put_pixel(x + dx, y, Rgb(ink));
                    }
                }
                for dx in 3..14 {
                    for dy in 0..3 {
                        img.put_pixel(x + dx, y0 + dy, Rgb(faint));
                    }
                }
            }
        }
        for y in 560..620 {
            for x in 100..160 {
                let noise = ((x * 7 + y * 13) % 5) as u8 * 12;
                img.put_pixel(x, y, Rgb([60 + noise, 62 + noise, 64 + noise]));
            }
            for x in 300..360 {
                img.put_pixel(x, y, Rgb([116, 81, 235]));
            }
        }
        img
    }

    #[test]
    fn faint_letter_arches_stay_joined_on_creased_paper() {
        let scan = creased_receipt();
        let mut cleaned = scan.clone();
        whiten_paper(&mut cleaned);
        let bw = compute_text_mask(&cleaned, false, true);
        for x in (100..700).step_by(40) {
            for y0 in [200u32, 350] {
                for dx in 3..14 {
                    assert!(cleaned.get_pixel(x + dx, y0 + 1).0[0] < 130, "arch broken at {},{y0}", x + dx);
                    assert_eq!(bw[((y0 + 1) * 800 + x + dx) as usize], 1, "bw arch broken at {},{y0}", x + dx);
                }
                assert!(cleaned.get_pixel(x + 8, y0 + 12).0[0] > 235, "letter hole filled at {x},{y0}");
            }
        }
        for y in [320, 335, 385, 400] {
            for x in (20..780).step_by(20) {
                assert!(cleaned.get_pixel(x, y).0[0] >= 250, "crease left at {x},{y}");
            }
        }
    }

    #[test]
    fn solid_code_modules_and_colors_survive_whitening() {
        let mut cleaned = creased_receipt();
        whiten_paper(&mut cleaned);
        for y in 564..616 {
            for x in 104..156 {
                assert!(cleaned.get_pixel(x, y).0[0] < 90, "module hollowed at {x},{y}");
            }
        }
        let [r, g, b] = cleaned.get_pixel(330, 590).0;
        assert!(b > 200 && b - g > 100 && b - r > 80, "colour lost: {r},{g},{b}");
    }
}
