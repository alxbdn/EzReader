use std::collections::BTreeMap;

use lopdf::{Dictionary, Document, Object, ObjectId};

const MAX_DEPTH: usize = 64;
const LETTER: [f64; 4] = [0.0, 0.0, 612.0, 792.0];

pub fn resolve<'a>(doc: &'a Document, value: &'a Object) -> Option<&'a Object> {
    match value {
        Object::Reference(id) => doc.get_object(*id).ok(),
        other => Some(other),
    }
}

pub fn as_dict<'a>(doc: &'a Document, value: &'a Object) -> Option<&'a Dictionary> {
    resolve(doc, value)?.as_dict().ok()
}

pub fn number(value: &Object) -> Option<f64> {
    match value {
        Object::Integer(i) => Some(*i as f64),
        Object::Real(r) => Some(*r),
        _ => None,
    }
}

pub fn attribute<'a>(doc: &'a Document, page_id: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut cursor = Some(page_id);
    for _ in 0..=MAX_DEPTH {
        let node = doc.get_dictionary(cursor?).ok()?;
        if let Ok(value) = node.get(key) {
            return resolve(doc, value);
        }
        cursor = node.get(b"Parent").and_then(Object::as_reference).ok();
    }
    None
}

pub fn resources(doc: &Document, page_id: ObjectId) -> Dictionary {
    attribute(doc, page_id, b"Resources").and_then(|r| r.as_dict().ok()).cloned().unwrap_or_default()
}

pub fn dictionary<'a>(doc: &'a Document, holder: &'a Dictionary, key: &[u8]) -> Option<&'a Dictionary> {
    as_dict(doc, holder.get(key).ok()?)
}

pub fn xobjects(doc: &Document, resources: &Dictionary) -> BTreeMap<Vec<u8>, ObjectId> {
    dictionary(doc, resources, b"XObject")
        .into_iter()
        .flat_map(Dictionary::iter)
        .filter_map(|(name, value)| Some((name.clone(), value.as_reference().ok()?)))
        .collect()
}

pub fn numbers<const N: usize>(doc: &Document, value: &Object) -> Option<[f64; N]> {
    let array = resolve(doc, value)?.as_array().ok()?;
    let mut out = [0.0; N];
    if array.len() < N {
        return None;
    }
    for (slot, item) in out.iter_mut().zip(array) {
        *slot = number(resolve(doc, item)?)?;
    }
    Some(out)
}

pub fn rect(doc: &Document, value: &Object) -> Option<[f64; 4]> {
    let [x0, y0, x1, y1] = numbers::<4>(doc, value)?;
    Some([x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)])
}

pub fn media_box(doc: &Document, page_id: ObjectId) -> Option<[f64; 4]> {
    rect(doc, attribute(doc, page_id, b"MediaBox")?)
}

pub fn shown_box(doc: &Document, page_id: ObjectId) -> [f64; 4] {
    let media = media_box(doc, page_id).unwrap_or(LETTER);
    attribute(doc, page_id, b"CropBox")
        .and_then(|value| rect(doc, value))
        .map(|[x0, y0, x1, y1]| [x0.max(media[0]), y0.max(media[1]), x1.min(media[2]), y1.min(media[3])])
        .filter(|[x0, y0, x1, y1]| x1 > x0 && y1 > y0)
        .unwrap_or(media)
}

pub fn rotation(doc: &Document, page_id: ObjectId) -> i64 {
    attribute(doc, page_id, b"Rotate").and_then(|r| r.as_i64().ok()).unwrap_or(0).rem_euclid(360)
}

pub fn contents(doc: &Document, page_id: ObjectId) -> Vec<Object> {
    let Ok(value) = doc.get_dictionary(page_id).and_then(|page| page.get(b"Contents")) else { return Vec::new() };
    match (value, resolve(doc, value)) {
        (_, Some(Object::Array(entries))) => entries.clone(),
        (Object::Reference(id), _) => vec![Object::Reference(*id)],
        _ => Vec::new(),
    }
}

pub fn own_resources(doc: &Document, page_id: ObjectId) -> Dictionary {
    let mut own = resources(doc, page_id);
    let shared: Vec<(Vec<u8>, Dictionary)> = own
        .iter()
        .filter(|(_, value)| value.as_reference().is_ok())
        .filter_map(|(name, _)| Some((name.clone(), dictionary(doc, &own, name)?.clone())))
        .collect();
    for (name, category) in shared {
        own.set(name, category);
    }
    own
}

pub fn add_resource(
    doc: &mut Document,
    page_id: ObjectId,
    category: &str,
    name: &str,
    id: ObjectId,
) -> Result<(), String> {
    let mut resources = own_resources(doc, page_id);
    let mut entries = dictionary(doc, &resources, category.as_bytes()).cloned().unwrap_or_default();
    entries.set(name, Object::Reference(id));
    resources.set(category, entries);
    let page = doc.get_dictionary_mut(page_id).map_err(|e| e.to_string())?;
    page.set("Resources", resources);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    fn doc_with_resources(place: &str) -> (Document, ObjectId) {
        let mut doc = Document::with_version("1.7");
        let image = doc.add_object(dictionary! {});
        let xobjects = doc.add_object(dictionary! { "Im1" => image });
        let res = dictionary! { "XObject" => xobjects };
        let value =
            if place.ends_with("reference") { Object::Reference(doc.add_object(res)) } else { Object::Dictionary(res) };
        let mut parent = dictionary! { "Type" => "Pages" };
        let mut page = dictionary! { "Type" => "Page" };
        if place.starts_with("parent") {
            parent.set("Resources", value);
            parent.set("MediaBox", vec![700.into(), 900.into(), 100.into(), 50.into()]);
        } else {
            page.set("Resources", value);
        }
        let parent_id = doc.add_object(parent);
        page.set("Parent", parent_id);
        let page_id = doc.add_object(page);
        (doc, page_id)
    }

    #[test]
    fn finds_resources_in_the_page_behind_a_reference_or_inherited() {
        for place in ["page", "page reference", "parent", "parent reference"] {
            let (doc, page_id) = doc_with_resources(place);
            assert_eq!(xobjects(&doc, &resources(&doc, page_id)).len(), 1, "{place}");
        }
    }

    #[test]
    fn reads_an_inherited_box_in_any_corner_order() {
        let (doc, page_id) = doc_with_resources("parent");
        let value = attribute(&doc, page_id, b"MediaBox").unwrap();
        assert_eq!(rect(&doc, value), Some([100.0, 50.0, 700.0, 900.0]));
    }

    #[test]
    fn survives_a_loop_in_the_page_tree() {
        let mut doc = Document::with_version("1.7");
        let id = doc.new_object_id();
        doc.objects.insert(id, Object::Dictionary(dictionary! { "Parent" => id }));
        assert!(attribute(&doc, id, b"MediaBox").is_none());
        assert!(resources(&doc, id).is_empty());
    }

    #[test]
    fn adds_a_resource_next_to_the_inherited_ones_without_touching_the_parent() {
        for place in ["page", "page reference", "parent", "parent reference"] {
            let (mut doc, page_id) = doc_with_resources(place);
            let parent_id = doc.get_dictionary(page_id).unwrap().get(b"Parent").unwrap().as_reference().unwrap();
            let parent = doc.get_dictionary(parent_id).unwrap().clone();
            let added = doc.add_object(dictionary! {});
            add_resource(&mut doc, page_id, "XObject", "Im2", added).unwrap();
            add_resource(&mut doc, page_id, "Font", "F9", added).unwrap();
            let own = resources(&doc, page_id);
            assert_eq!(xobjects(&doc, &own).into_keys().collect::<Vec<_>>(), [b"Im1".to_vec(), b"Im2".to_vec()]);
            assert!(dictionary(&doc, &own, b"Font").unwrap().has(b"F9"), "{place}");
            assert_eq!(doc.get_dictionary(parent_id).unwrap(), &parent, "{place}");
        }
    }

    #[test]
    fn shows_the_part_of_the_crop_box_that_is_on_the_page() {
        let (mut doc, page_id) = doc_with_resources("parent");
        assert_eq!(shown_box(&doc, page_id), [100.0, 50.0, 700.0, 900.0]);
        let mut crop = |values: [i64; 4]| {
            let page = doc.get_dictionary_mut(page_id).unwrap();
            page.set("CropBox", values.map(Object::Integer).to_vec());
            page.set("Rotate", -90);
            (shown_box(&doc, page_id), rotation(&doc, page_id))
        };
        assert_eq!(crop([500, 800, 0, 100]), ([100.0, 100.0, 500.0, 800.0], 270));
        assert_eq!(crop([0, 0, 50, 40]).0, [100.0, 50.0, 700.0, 900.0]);
    }
}
