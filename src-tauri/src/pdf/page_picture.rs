use std::io::Cursor;

use base64::Engine;
use lopdf::{dictionary, Dictionary, Document, Object, ObjectId, Stream};
use serde::Deserialize;

pub const PICTURE_NAME: &str = "EzRedacted";
pub const GLYPH_WIDTH: f64 = 500.0;

const STALE_KEYS: [&[u8]; 7] = [b"Thumb", b"PieceInfo", b"CropBox", b"BleedBox", b"TrimBox", b"ArtBox", b"Metadata"];

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PagePicture {
    pub page: u32,
    pub jpeg_base64: String,
    pub width_px: u32,
    pub height_px: u32,
    pub view: [f64; 4],
}

pub struct PageContent {
    pub ops: String,
    pub resources: Dictionary,
    pub view: [f64; 4],
    pub annotation_layer: Option<ObjectId>,
}

pub fn replace_page(doc: &mut Document, page_id: ObjectId, content: PageContent) -> Result<(), String> {
    let content_id = doc.add_object(Stream::new(dictionary! {}, content.ops.into_bytes()));
    let layer = content.annotation_layer.filter(|id| doc.has_object(*id));
    let contents: Vec<Object> = [Some(content_id), layer].into_iter().flatten().map(Object::Reference).collect();

    let page = doc.get_dictionary_mut(page_id).map_err(|e| e.to_string())?;
    for key in STALE_KEYS {
        page.remove(key);
    }
    page.set("Contents", contents);
    page.set("Resources", content.resources);
    page.set("MediaBox", content.view.map(Object::Real).to_vec());
    Ok(())
}

pub fn add_picture(doc: &mut Document, picture: &PagePicture) -> Result<(ObjectId, String), String> {
    let jpeg = base64::engine::general_purpose::STANDARD
        .decode(&picture.jpeg_base64)
        .map_err(|e| format!("page {}: invalid image data: {e}", picture.page))?;
    let (w, h) = image::ImageReader::with_format(Cursor::new(&jpeg), image::ImageFormat::Jpeg)
        .into_dimensions()
        .map_err(|e| format!("page {}: invalid JPEG: {e}", picture.page))?;
    if w != picture.width_px || h != picture.height_px {
        return Err(format!("page {}: image size mismatch", picture.page));
    }

    let mut img = Stream::new(
        dictionary! {
            "Type" => "XObject",
            "Subtype" => "Image",
            "Width" => i64::from(w),
            "Height" => i64::from(h),
            "ColorSpace" => "DeviceRGB",
            "BitsPerComponent" => 8,
            "Filter" => "DCTDecode",
        },
        jpeg,
    );
    img.allows_compression = false;
    let img_id = doc.add_object(img);

    Ok((img_id, fill(picture.view, PICTURE_NAME)))
}

pub fn fill([x0, y0, x1, y1]: [f64; 4], name: &str) -> String {
    format!("q {} 0 0 {} {} {} cm /{name} Do Q\n", fmt(x1 - x0), fmt(y1 - y0), fmt(x0), fmt(y0))
}

pub fn fmt(v: f64) -> String {
    let s = format!("{v:.4}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

pub fn invisible_font(doc: &mut Document) -> ObjectId {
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
