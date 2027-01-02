use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::commands::dialog::{BOOK_EXTENSIONS, CODE_EXTENSIONS};
use crate::error::{CmdResult, ErrorCode, PdfError};

const READABLE_NAMES: [&str; 4] = ["dockerfile", "makefile", "license", "readme"];
const SKIPPED_FOLDERS: [&str; 2] = [".git", "node_modules"];
const PROBED_ENTRIES: usize = 500;
const PROBE_TIME: Duration = Duration::from_millis(400);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SavedFolder {
    pub path: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub folder: bool,
}

pub struct Folders {
    file: PathBuf,
    saved: Mutex<Vec<String>>,
    allowed: Mutex<HashSet<String>>,
}

fn not_allowed(path: &Path) -> PdfError {
    PdfError::new(ErrorCode::NotAllowed, format!("not in a folder you added: {}", path.display()))
}

fn named(path: &str) -> SavedFolder {
    let name = Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned());
    SavedFolder { path: path.to_string(), name: name.unwrap_or_else(|| path.to_string()) }
}

fn skipped(name: &str) -> bool {
    SKIPPED_FOLDERS.iter().any(|s| s.eq_ignore_ascii_case(name))
}

pub fn readable(name: &str) -> bool {
    let name = name.to_lowercase();
    match name.rsplit_once('.') {
        Some((_, ext)) => {
            ext == "pdf" || ext == "svg" || BOOK_EXTENSIONS.contains(&ext) || CODE_EXTENSIONS.contains(&ext)
        }
        None => READABLE_NAMES.contains(&name.as_str()),
    }
}

#[cfg(windows)]
fn hidden(entry: &std::fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const HIDDEN_OR_SYSTEM: u32 = 0x2 | 0x4;
    entry.metadata().is_ok_and(|m| m.file_attributes() & HIDDEN_OR_SYSTEM != 0)
}

#[cfg(not(windows))]
fn hidden(_entry: &std::fs::DirEntry) -> bool {
    false
}

enum Found {
    Folder(PathBuf),
    File(PathBuf),
}

fn look_at(entry: &std::fs::DirEntry) -> Option<(String, Found)> {
    let kind = entry.file_type().ok()?;
    let name = entry.file_name().into_string().ok()?;
    if kind.is_symlink() || hidden(entry) {
        return None;
    }
    if kind.is_dir() {
        return (!skipped(&name)).then(|| (name, Found::Folder(entry.path())));
    }
    readable(&name).then(|| (name, Found::File(entry.path())))
}

fn holds_readable(folder: &Path, deadline: Instant) -> bool {
    let mut left = PROBED_ENTRIES;
    let mut waiting = std::collections::VecDeque::from([folder.to_path_buf()]);
    while let Some(next) = waiting.pop_front() {
        let Ok(entries) = std::fs::read_dir(&next) else { continue };
        for entry in entries.flatten() {
            if left == 0 || Instant::now() > deadline {
                return true;
            }
            left -= 1;
            match look_at(&entry) {
                Some((_, Found::File(_))) => return true,
                Some((_, Found::Folder(path))) => waiting.push_back(path),
                None => {}
            }
        }
    }
    false
}

fn is_link(path: &Path) -> bool {
    std::fs::symlink_metadata(path).map_or(true, |m| m.file_type().is_symlink())
}

impl Folders {
    pub fn load(file: PathBuf) -> Self {
        let saved: Vec<String> =
            std::fs::read(&file).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let allowed = Mutex::new(saved.iter().cloned().collect());
        Self { file, saved: Mutex::new(saved), allowed }
    }

    pub fn saved(&self) -> Vec<SavedFolder> {
        self.saved.lock().unwrap().iter().map(|p| named(p)).collect()
    }

    fn write(&self, saved: &[String]) -> CmdResult<()> {
        if let Some(parent) = self.file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?;
        crate::fsutil::write_atomic(&self.file, |tmp| std::fs::write(tmp, &json).map_err(|e| e.to_string()))?;
        Ok(())
    }

    pub fn add(&self, path: &str) -> CmdResult<Option<SavedFolder>> {
        let wanted = Path::new(path);
        let Some(key) = crate::grants::key(wanted) else { return Ok(None) };
        if !wanted.is_dir() {
            return Ok(None);
        }
        let mut saved = self.saved.lock().unwrap();
        let known = saved.iter().find(|p| crate::grants::key(Path::new(p)).as_ref() == Some(&key)).cloned();
        if let Some(known) = known {
            return Ok(Some(named(&known)));
        }
        saved.push(path.to_string());
        self.allowed.lock().unwrap().insert(path.to_string());
        self.write(&saved)?;
        Ok(Some(named(path)))
    }

    pub fn forget(&self, path: &str) -> CmdResult<()> {
        let mut saved = self.saved.lock().unwrap();
        saved.retain(|p| p != path);
        self.write(&saved)
    }

    fn check(&self, path: &Path) -> CmdResult<()> {
        let refused = || not_allowed(path);
        if !path.is_absolute() || path.components().any(|c| c == Component::ParentDir) {
            return Err(refused());
        }
        let allowed = self.allowed.lock().unwrap().clone();
        let inside = |root: &String| {
            let root = Path::new(root);
            let Ok(rest) = path.strip_prefix(root) else { return false };
            let mut at = root.to_path_buf();
            rest.components().all(|part| {
                let Component::Normal(name) = part else { return false };
                let name = name.to_string_lossy();
                at.push(part);
                !name.contains(':') && !skipped(&name) && !is_link(&at)
            })
        };
        if allowed.iter().any(inside) {
            Ok(())
        } else {
            Err(refused())
        }
    }

    pub fn list(&self, path: &str) -> CmdResult<Vec<Entry>> {
        let folder = Path::new(path);
        self.check(folder)?;
        let deadline = Instant::now() + PROBE_TIME;
        let entries = std::fs::read_dir(folder)?;
        let found = entries.flatten().filter_map(|entry| match look_at(&entry)? {
            (name, Found::File(path)) => Some((name, path, false)),
            (name, Found::Folder(path)) => holds_readable(&path, deadline).then_some((name, path, true)),
        });
        Ok(found
            .map(|(name, path, folder)| Entry { name, path: path.to_string_lossy().into_owned(), folder })
            .collect())
    }

    pub fn check_file(&self, path: &str) -> CmdResult<()> {
        let file = Path::new(path);
        self.check(file)?;
        let known = file.file_name().is_some_and(|name| readable(&name.to_string_lossy()));
        if known && file.is_file() {
            Ok(())
        } else {
            Err(not_allowed(file))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    struct Place {
        root: PathBuf,
    }

    impl Place {
        fn new(name: &str) -> Self {
            let root = PathBuf::from(crate::test_util::tmp(&format!("folders-{name}")));
            let _ = std::fs::remove_dir_all(&root);
            std::fs::create_dir_all(root.join("notes")).unwrap();
            Self { root }
        }

        fn write(&self, path: &str) -> String {
            let file = path.split('/').fold(self.root.clone(), |at, part| at.join(part));
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(&file, b"text").unwrap();
            file.to_string_lossy().into_owned()
        }

        fn folder(&self) -> String {
            self.root.join("notes").to_string_lossy().into_owned()
        }

        fn store(&self) -> Folders {
            Folders::load(self.root.join("config").join("folders.json"))
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.root);
        }
    }

    fn names(entries: Vec<Entry>) -> Vec<(String, bool)> {
        let mut all: Vec<_> = entries.into_iter().map(|e| (e.name, e.folder)).collect();
        all.sort();
        all
    }

    #[test]
    fn an_added_folder_stays_after_a_restart_until_it_is_removed() {
        let place = Place::new("saved");
        let folders = place.store();
        let added = folders.add(&place.folder()).unwrap().unwrap();
        assert_eq!(added.name, "notes");
        folders.add(&place.folder()).unwrap();
        assert_eq!(place.store().saved(), vec![added.clone()]);

        folders.forget(&added.path).unwrap();
        assert!(place.store().saved().is_empty());
        assert!(folders.list(&added.path).is_ok(), "an open tab keeps its folder");
        assert!(place.store().list(&added.path).is_err(), "the next start does not");
    }

    #[test]
    fn a_file_is_not_a_folder() {
        let place = Place::new("file");
        let file = place.write("notes/a.md");
        assert_eq!(place.store().add(&file).unwrap(), None);
        assert_eq!(place.store().add("notes").unwrap(), None);
    }

    #[test]
    fn a_damaged_list_starts_empty() {
        let place = Place::new("damaged");
        place.write("config/folders.json");
        assert!(place.store().saved().is_empty());
    }

    #[test]
    fn a_folder_shows_what_the_app_can_read_one_level_at_a_time() {
        let place = Place::new("list");
        for file in [
            "notes/plan.md",
            "notes/Contract.PDF",
            "notes/novel.epub",
            "notes/main.rs",
            "notes/LICENSE",
            "notes/photo.jpg",
            "notes/setup.exe",
            "notes/src/deep/lib.go",
            "notes/photos/beach.jpg",
            "notes/node_modules/x/index.js",
            "notes/.git/config.ini",
        ] {
            place.write(file);
        }
        let folders = place.store();
        folders.add(&place.folder()).unwrap();
        let shown = names(folders.list(&place.folder()).unwrap());
        let expected = [
            ("Contract.PDF", false),
            ("LICENSE", false),
            ("main.rs", false),
            ("novel.epub", false),
            ("plan.md", false),
            ("src", true),
        ];
        assert_eq!(shown, expected.map(|(n, f)| (n.to_string(), f)));
    }

    #[test]
    fn only_readable_files_of_an_added_folder_open() {
        let place = Place::new("open");
        let inside = place.write("notes/src/main.rs");
        let picture = place.write("notes/photo.jpg");
        let skipped = place.write("notes/.git/hook.sh");
        let outside = place.write("secret/key.txt");
        let folders = place.store();
        assert!(folders.check_file(&inside).is_err(), "nothing before the folder is added");
        folders.add(&place.folder()).unwrap();
        assert!(folders.check_file(&inside).is_ok());
        for path in [picture, skipped, outside, place.folder()] {
            assert!(folders.check_file(&path).is_err(), "{path}");
        }
        let climb = Path::new(&place.folder()).join("..").join("secret").join("key.txt");
        assert!(folders.check_file(&climb.to_string_lossy()).is_err());
        assert!(folders.check_file("main.rs").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_does_not_lead_out_of_the_folder() {
        let place = Place::new("links");
        place.write("notes/a.md");
        let secret = place.write("secret/key.txt");
        let notes = place.root.join("notes");
        std::os::unix::fs::symlink(&secret, notes.join("key.txt")).unwrap();
        std::os::unix::fs::symlink(place.root.join("secret"), notes.join("sub")).unwrap();
        let folders = place.store();
        folders.add(&place.folder()).unwrap();
        assert_eq!(names(folders.list(&place.folder()).unwrap()), vec![("a.md".to_string(), false)]);
        assert!(folders.check_file(&notes.join("key.txt").to_string_lossy()).is_err());
        assert!(folders.check_file(&notes.join("sub").join("key.txt").to_string_lossy()).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn a_junction_does_not_lead_out_of_the_folder() {
        let place = Place::new("junction");
        place.write("notes/a.md");
        place.write("secret/key.txt");
        let link = place.root.join("notes").join("sub");
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(place.root.join("secret"))
            .output()
            .unwrap();
        assert!(made.status.success());
        let folders = place.store();
        folders.add(&place.folder()).unwrap();
        assert_eq!(names(folders.list(&place.folder()).unwrap()), vec![("a.md".to_string(), false)]);
        assert!(folders.check_file(&link.join("key.txt").to_string_lossy()).is_err());
        std::fs::remove_dir(&link).unwrap();
    }

    #[test]
    fn a_folder_too_big_to_search_is_shown() {
        let place = Place::new("big");
        for i in 0..=PROBED_ENTRIES {
            place.write(&format!("notes/many/{i}.bin"));
        }
        let folders = place.store();
        folders.add(&place.folder()).unwrap();
        assert_eq!(names(folders.list(&place.folder()).unwrap()), vec![("many".to_string(), true)]);
    }

    fn segment() -> impl Strategy<Value = String> {
        prop_oneof![
            "[a-zA-Z0-9 _.-]{1,12}",
            Just("..".to_string()),
            Just(".".to_string()),
            Just("secret".to_string()),
            Just("key.txt".to_string()),
            "[a-z]{1,6}:[a-z]{0,6}",
        ]
    }

    proptest! {
        #[test]
        fn nothing_escapes_an_added_folder(parts in prop::collection::vec(segment(), 1..6)) {
            let place = Place::new("escape");
            place.write("notes/a.md");
            place.write("secret/key.txt");
            let folders = place.store();
            folders.add(&place.folder()).unwrap();
            let path = parts.iter().fold(PathBuf::from(place.folder()), |at, part| at.join(part));
            if folders.check_file(&path.to_string_lossy()).is_ok() {
                let real = std::fs::canonicalize(&path).unwrap();
                prop_assert!(real.starts_with(std::fs::canonicalize(place.folder()).unwrap()));
            }
        }
    }
}
