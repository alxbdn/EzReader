use std::collections::HashSet;

use lopdf::content::Content;
use lopdf::{Dictionary, Document, Object, ObjectId, Stream};

use crate::pdf::page;

pub fn listed_by(doc: &Document, pages: impl IntoIterator<Item = ObjectId>) -> HashSet<ObjectId> {
    let mut found = HashSet::new();
    let mut queue: Vec<ObjectId> = Vec::new();
    for page_id in pages {
        queue.extend(page::xobjects(doc, &page::resources(doc, page_id)).into_values());
    }
    while let Some(id) = queue.pop() {
        if !found.insert(id) {
            continue;
        }
        let Ok(stream) = doc.get_object(id).and_then(Object::as_stream) else { continue };
        if let Some(own) = page::dictionary(doc, &stream.dict, b"Resources") {
            queue.extend(page::xobjects(doc, own).into_values());
        }
    }
    found
}

pub fn remove_undrawn(doc: &mut Document, candidates: &HashSet<ObjectId>) {
    if candidates.is_empty() {
        return;
    }
    let drawn = Drawn::on_any_page(doc);
    let dead: HashSet<ObjectId> = candidates.difference(&drawn).copied().collect();
    if dead.is_empty() {
        return;
    }
    for object in doc.objects.values_mut() {
        forget(object, &dead);
    }
    for id in &dead {
        doc.objects.remove(id);
    }
}

pub fn forget(object: &mut Object, dead: &HashSet<ObjectId>) {
    let is_dead = |o: &Object| o.as_reference().is_ok_and(|id| dead.contains(&id));
    let dict = match object {
        Object::Array(items) => {
            for item in items {
                if is_dead(item) {
                    *item = Object::Null;
                } else {
                    forget(item, dead);
                }
            }
            return;
        }
        Object::Dictionary(dict) => dict,
        Object::Stream(stream) => &mut stream.dict,
        _ => return,
    };
    let gone: Vec<Vec<u8>> = dict.iter().filter(|(_, v)| is_dead(v)).map(|(k, _)| k.clone()).collect();
    for key in gone {
        dict.remove(&key);
    }
    for (_, value) in dict.iter_mut() {
        forget(value, dead);
    }
}

struct Drawn<'a> {
    doc: &'a Document,
    seen: HashSet<ObjectId>,
    queue: Vec<(ObjectId, Dictionary)>,
}

impl<'a> Drawn<'a> {
    fn on_any_page(doc: &'a Document) -> HashSet<ObjectId> {
        let mut walk = Drawn { doc, seen: HashSet::new(), queue: Vec::new() };
        for page_id in doc.get_pages().into_values() {
            let resources = page::resources(doc, page_id);
            let mut content = Vec::new();
            for id in doc.get_page_contents(page_id) {
                if let Ok(stream) = doc.get_object(id).and_then(Object::as_stream) {
                    content.extend(plain(stream).unwrap_or_default());
                    content.push(b'\n');
                }
            }
            walk.content(&content, &resources);
            let annots = page::attribute(doc, page_id, b"Annots").and_then(|a| a.as_array().ok());
            for annot in annots.into_iter().flatten() {
                let appearance =
                    page::resolve(doc, annot).and_then(|a| a.as_dict().ok()).and_then(|a| a.get(b"AP").ok());
                if let Some(appearance) = appearance {
                    walk.streams_in(appearance, &Dictionary::new(), 0);
                }
            }
        }
        while let Some((id, inherited)) = walk.queue.pop() {
            walk.stream(id, &inherited);
        }
        walk.seen
    }

    fn enqueue(&mut self, id: ObjectId, inherited: &Dictionary) {
        if self.seen.insert(id) {
            self.queue.push((id, inherited.clone()));
        }
    }

    fn streams_in(&mut self, value: &Object, inherited: &Dictionary, depth: usize) {
        if depth > 4 {
            return;
        }
        match value {
            Object::Reference(id) => match self.doc.get_object(*id) {
                Ok(Object::Stream(_)) => self.enqueue(*id, inherited),
                Ok(other) => self.streams_in(other, inherited, depth + 1),
                Err(_) => {}
            },
            Object::Dictionary(dict) => {
                for (_, item) in dict.iter() {
                    self.streams_in(item, inherited, depth + 1);
                }
            }
            _ => {}
        }
    }

    fn stream(&mut self, id: ObjectId, inherited: &Dictionary) {
        let Ok(stream) = self.doc.get_object(id).and_then(Object::as_stream) else { return };
        if stream.dict.get(b"Subtype").and_then(Object::as_name).is_ok_and(|s| s == b"Image") {
            return;
        }
        let resources = page::dictionary(self.doc, &stream.dict, b"Resources").unwrap_or(inherited);
        self.content(&plain(stream).unwrap_or_default(), resources);
    }

    fn content(&mut self, content: &[u8], resources: &Dictionary) {
        let xobjects = page::xobjects(self.doc, resources);
        if !xobjects.is_empty() {
            match Content::decode(content) {
                Ok(decoded) => {
                    for op in decoded.operations.iter().filter(|op| op.operator == "Do") {
                        let id = op.operands.first().and_then(|o| o.as_name().ok()).and_then(|n| xobjects.get(n));
                        if let Some(&id) = id {
                            self.enqueue(id, resources);
                        }
                    }
                }
                Err(_) => {
                    for (name, &id) in &xobjects {
                        let used = [b"/".as_slice(), name].concat();
                        if memchr::memmem::find(content, &used).is_some() {
                            self.enqueue(id, resources);
                        }
                    }
                }
            }
        }
        for kind in [b"Pattern".as_slice(), b"ExtGState"] {
            if let Some(entries) = page::dictionary(self.doc, resources, kind) {
                self.streams_in(&Object::Dictionary(entries.clone()), resources, 0);
            }
        }
        for (_, font) in page::dictionary(self.doc, resources, b"Font").into_iter().flat_map(Dictionary::iter) {
            let Some(font) = page::resolve(self.doc, font).and_then(|f| f.as_dict().ok()) else { continue };
            if let Ok(glyphs) = font.get(b"CharProcs") {
                let own = page::dictionary(self.doc, font, b"Resources").unwrap_or(resources);
                self.streams_in(glyphs, own, 0);
            }
        }
    }
}

fn plain(stream: &Stream) -> Option<Vec<u8>> {
    if stream.dict.has(b"Filter") {
        stream.decompressed_content().ok()
    } else {
        Some(stream.content.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::dictionary;

    struct Fixture {
        doc: Document,
        page: ObjectId,
        image: ObjectId,
    }

    fn page_with(content: &str) -> Fixture {
        let mut doc = Document::with_version("1.7");
        let image =
            doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image" }, b"pixels".to_vec()));
        let content = doc.add_object(Stream::new(dictionary! {}, content.as_bytes().to_vec()));
        let pages = doc.new_object_id();
        let page = doc.add_object(dictionary! {
            "Type" => "Page", "Parent" => pages, "Contents" => content,
            "Resources" => dictionary! { "XObject" => dictionary! { "Im1" => image } },
        });
        doc.objects.insert(
            pages,
            Object::Dictionary(dictionary! { "Type" => "Pages", "Kids" => vec![page.into()], "Count" => 1 }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
        doc.trailer.set("Root", catalog);
        Fixture { doc, page, image }
    }

    fn sweep(f: &mut Fixture) -> bool {
        let listed = HashSet::from([f.image]);
        remove_undrawn(&mut f.doc, &listed);
        f.doc.objects.contains_key(&f.image)
    }

    fn image_drawer(f: &mut Fixture, extra: Dictionary) -> ObjectId {
        let mut dict = dictionary! { "Resources" => dictionary! { "XObject" => dictionary! { "Pic" => f.image } } };
        for (key, value) in extra.iter() {
            dict.set(key.clone(), value.clone());
        }
        f.doc.add_object(Stream::new(dict, b"/Pic Do".to_vec()))
    }

    fn page_dict(f: &mut Fixture) -> &mut Dictionary {
        f.doc.get_object_mut(f.page).unwrap().as_dict_mut().unwrap()
    }

    #[test]
    fn listing_an_image_does_not_keep_it() {
        let mut f = page_with("0 0 1 1 re f");
        assert!(!sweep(&mut f));
        assert!(page::xobjects(&f.doc, &page::resources(&f.doc, f.page)).is_empty(), "a dangling name is left behind");
    }

    #[test]
    fn drawing_an_image_keeps_it() {
        assert!(sweep(&mut page_with("/Im1 Do")));
    }

    #[test]
    fn keeps_an_image_drawn_inside_a_form() {
        let mut f = page_with("/Fm1 Do");
        let form = image_drawer(&mut f, dictionary! { "Subtype" => "Form" });
        page_dict(&mut f).set("Resources", dictionary! { "XObject" => dictionary! { "Fm1" => form } });
        assert!(sweep(&mut f));
    }

    #[test]
    fn keeps_an_image_drawn_by_an_annotation_state_pattern_mask_or_glyph() {
        for user in ["annotation", "pattern", "mask", "glyph"] {
            let mut f = page_with("0 0 1 1 re f");
            let drawer = image_drawer(&mut f, dictionary! {});
            match user {
                "annotation" => {
                    let annot = f.doc.add_object(dictionary! {
                        "Subtype" => "Stamp",
                        "AP" => dictionary! { "N" => dictionary! { "On" => drawer } },
                    });
                    page_dict(&mut f).set("Annots", vec![annot.into()]);
                }
                "pattern" => {
                    page_dict(&mut f).set("Resources", dictionary! { "Pattern" => dictionary! { "P1" => drawer } });
                }
                "mask" => {
                    let state = f.doc.add_object(dictionary! { "SMask" => dictionary! { "G" => drawer } });
                    page_dict(&mut f).set("Resources", dictionary! { "ExtGState" => dictionary! { "G1" => state } });
                }
                _ => {
                    let glyphs = dictionary! { "a" => drawer };
                    let font = f.doc.add_object(dictionary! { "Subtype" => "Type3", "CharProcs" => glyphs });
                    page_dict(&mut f).set("Resources", dictionary! { "Font" => dictionary! { "F1" => font } });
                }
            }
            assert!(sweep(&mut f), "{user}");
        }
    }

    #[test]
    fn lists_images_nested_in_forms() {
        let mut f = page_with("/Fm1 Do");
        let form = image_drawer(&mut f, dictionary! { "Subtype" => "Form" });
        page_dict(&mut f).set("Resources", dictionary! { "XObject" => dictionary! { "Fm1" => form } });
        assert_eq!(listed_by(&f.doc, [f.page]), HashSet::from([form, f.image]));
    }
}
