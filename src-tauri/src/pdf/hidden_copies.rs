use std::collections::HashSet;

use lopdf::{Dictionary, Document, Object, ObjectId};

use crate::pdf::undrawn;

const CATALOG_KEYS: [&[u8]; 3] = [b"AF", b"Collection", b"PieceInfo"];

pub fn remove(doc: &mut Document) {
    remove_attachment_annotations(doc);
    let carriers: HashSet<ObjectId> =
        doc.objects.iter().filter(|(_, object)| carries_a_file(object)).map(|(&id, _)| id).collect();
    for object in doc.objects.values_mut() {
        undrawn::forget(object, &carriers);
        cut_links(object);
    }
    for id in &carriers {
        doc.objects.remove(id);
    }
    if let Ok(catalog) = doc.catalog_mut() {
        for key in CATALOG_KEYS {
            catalog.remove(key);
        }
    }
    doc.prune_objects();
}

fn dictionary(object: &Object) -> Option<&Dictionary> {
    match object {
        Object::Dictionary(dict) => Some(dict),
        Object::Stream(stream) => Some(&stream.dict),
        _ => None,
    }
}

fn carries_a_file(object: &Object) -> bool {
    dictionary(object).is_some_and(|dict| is_file_specification(dict) || dict.has_type(b"EmbeddedFile"))
}

fn is_file_specification(dict: &Dictionary) -> bool {
    let is_named = [b"F".as_slice(), b"UF"].iter().any(|key| dict.get(key).and_then(Object::as_str).is_ok());
    dict.has(b"EF") && (is_named || dict.has_type(b"Filespec") || dict.has_type(b"F"))
}

fn cut_links(object: &mut Object) {
    let dict = match object {
        Object::Array(items) => return items.iter_mut().for_each(cut_links),
        Object::Dictionary(dict) => dict,
        Object::Stream(stream) => &mut stream.dict,
        _ => return,
    };
    if dict.has_type(b"Page") {
        dict.remove(b"AF");
    }
    if is_file_specification(dict) {
        *dict = Dictionary::new();
    }
    dict.remove(b"EmbeddedFiles");
    dict.remove(b"XFA");
    dict.iter_mut().for_each(|(_, value)| cut_links(value));
}

fn remove_attachment_annotations(doc: &mut Document) {
    for page_id in doc.get_pages().into_values() {
        let Some(annotations) = doc.get_dictionary(page_id).ok().and_then(|page| page.get(b"Annots").ok()) else {
            continue;
        };
        let Ok((_, Object::Array(items))) = doc.dereference(annotations) else { continue };
        let kept: Vec<Object> = items.iter().filter(|item| !is_attachment(doc, item)).cloned().collect();
        if kept.len() == items.len() {
            continue;
        }
        if let Ok(page) = doc.get_object_mut(page_id).and_then(Object::as_dict_mut) {
            page.set("Annots", kept);
        }
    }
}

fn is_attachment(doc: &Document, annotation: &Object) -> bool {
    doc.dereference(annotation)
        .ok()
        .and_then(|(_, object)| object.as_dict().ok())
        .and_then(|dict| dict.get(b"Subtype").and_then(Object::as_name).ok())
        .is_some_and(|subtype| subtype == b"FileAttachment")
}
