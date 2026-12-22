use std::collections::BTreeMap;

use lopdf::{Dictionary, Document, Object, ObjectId};

const MAX_DEPTH: usize = 64;

pub fn resolve<'a>(doc: &'a Document, value: &'a Object) -> Option<&'a Object> {
    match value {
        Object::Reference(id) => doc.get_object(*id).ok(),
        other => Some(other),
    }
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
    resolve(doc, holder.get(key).ok()?)?.as_dict().ok()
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
}
