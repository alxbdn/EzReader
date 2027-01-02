use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::fsutil::write_atomic;
use crate::grants::GrantedFile;

const LOCK: &str = "lock";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Stamp {
    size: u64,
    modified: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    name: String,
    pdf: String,
    save_path: Option<String>,
    stamp: Option<Stamp>,
    saved_at: u64,
    state: Value,
}

struct Entry {
    pdf: String,
    revision: u32,
    save_path: Option<String>,
    stamp: Option<Stamp>,
}

struct Session {
    dir: PathBuf,
    entries: HashMap<String, Entry>,
    _lock: File,
}

pub struct NewCopy {
    pub base: Option<GrantedFile>,
    pub name: String,
    pub save_path: Option<GrantedFile>,
    pub state: Value,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct LeftBehind {
    pub id: String,
    pub name: String,
}

#[derive(Debug)]
pub struct Recovered {
    pub pdf: PathBuf,
    pub name: String,
    pub save_path: Option<String>,
    pub source_unchanged: bool,
    pub state: Value,
}

pub struct RecoveryStore {
    root: PathBuf,
    own: Mutex<Option<Session>>,
    left: Mutex<HashMap<String, File>>,
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn stamp_of(path: &str) -> Option<Stamp> {
    let meta = std::fs::metadata(path).ok()?;
    Some(Stamp { size: meta.len(), modified: millis(meta.modified().ok()?) })
}

fn plain(key: &str) -> CmdResult<&str> {
    let valid = (1..=64).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    valid.then_some(key).ok_or_else(|| PdfError::new(ErrorCode::InvalidName, "not a recovery copy"))
}

pub fn copy_contents(from: &Path, to: &Path) -> Result<(), String> {
    write_atomic(to, |tmp| {
        let copy = || {
            let mut out = File::create(tmp)?;
            std::io::copy(&mut File::open(from)?, &mut out)?;
            out.sync_all()
        };
        copy().map_err(|e: std::io::Error| e.to_string())
    })
}

fn write_manifest(path: &Path, manifest: &Manifest) -> Result<(), String> {
    let json = serde_json::to_vec(manifest).map_err(|e| e.to_string())?;
    write_atomic(path, |tmp| {
        let write = || {
            let mut out = File::create(tmp)?;
            out.write_all(&json)?;
            out.sync_all()
        };
        write().map_err(|e: std::io::Error| e.to_string())
    })
}

fn read_manifest(dir: &Path, key: &str) -> Option<Manifest> {
    let manifest: Manifest = serde_json::from_slice(&std::fs::read(dir.join(format!("{key}.json"))).ok()?).ok()?;
    let own_pdf = manifest.pdf.starts_with(key) && !manifest.pdf.contains(['/', '\\', ':']);
    (own_pdf && dir.join(&manifest.pdf).is_file()).then_some(manifest)
}

fn keys_in(dir: &Path) -> Vec<String> {
    let Ok(files) = std::fs::read_dir(dir) else { return Vec::new() };
    files
        .flatten()
        .filter_map(|f| f.file_name().to_str().and_then(|n| n.strip_suffix(".json")).map(str::to_string))
        .filter(|key| plain(key).is_ok())
        .collect()
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    let mut builder = std::fs::DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(dir)
}

fn take_lock(dir: &Path) -> Option<File> {
    let file = File::options().create(true).truncate(false).write(true).open(dir.join(LOCK)).ok()?;
    file.try_lock().ok()?;
    Some(file)
}

impl RecoveryStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root, own: Mutex::new(None), left: Mutex::new(HashMap::new()) }
    }

    fn start_session(&self) -> CmdResult<Session> {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
        let dir = self.root.join(format!("{}-{nanos}", std::process::id()));
        create_private_dir(&dir)?;
        let lock = take_lock(&dir).ok_or("could not lock the recovery folder")?;
        Ok(Session { dir, entries: HashMap::new(), _lock: lock })
    }

    pub fn save(&self, key: &str, copy: NewCopy) -> CmdResult<()> {
        plain(key)?;
        let mut own = self.own.lock().unwrap();
        if own.is_none() {
            *own = Some(self.start_session()?);
        }
        let session = own.as_mut().ok_or("no recovery folder")?;
        let save_path = copy.save_path.map(|path| path.to_string_lossy().into_owned());
        let before = session.entries.get(key);
        let revision = before.map_or(0, |e| e.revision) + u32::from(copy.base.is_some());
        let pdf = match (&copy.base, before) {
            (Some(base), _) => {
                let pdf = format!("{key}-{revision}.pdf");
                copy_contents(base, &session.dir.join(&pdf))?;
                pdf
            }
            (None, Some(entry)) => entry.pdf.clone(),
            (None, None) => return Err("this document has no recovery copy yet".into()),
        };
        let stamp = match before {
            Some(entry) if entry.save_path == save_path => entry.stamp.clone(),
            _ => save_path.as_deref().and_then(stamp_of),
        };
        let manifest = Manifest {
            name: copy.name,
            pdf: pdf.clone(),
            save_path: save_path.clone(),
            stamp: stamp.clone(),
            saved_at: millis(SystemTime::now()),
            state: copy.state,
        };
        write_manifest(&session.dir.join(format!("{key}.json")), &manifest)?;
        let old = session.entries.insert(key.to_string(), Entry { pdf: pdf.clone(), revision, save_path, stamp });
        if let Some(old) = old.filter(|o| o.pdf != pdf) {
            let _ = std::fs::remove_file(session.dir.join(old.pdf));
        }
        Ok(())
    }

    pub fn clear(&self, key: &str) -> CmdResult<()> {
        plain(key)?;
        let mut own = self.own.lock().unwrap();
        let Some(session) = own.as_mut() else { return Ok(()) };
        let Some(entry) = session.entries.get(key) else { return Ok(()) };
        std::fs::remove_file(session.dir.join(format!("{key}.json")))?;
        std::fs::remove_file(session.dir.join(&entry.pdf))?;
        session.entries.remove(key);
        Ok(())
    }

    pub fn left_behind(&self) -> Vec<LeftBehind> {
        let own = self.own.lock().unwrap().as_ref().map(|s| s.dir.clone());
        let mut left = self.left.lock().unwrap();
        let mut found = Vec::new();
        for dir in std::fs::read_dir(&self.root).into_iter().flatten().flatten().map(|e| e.path()) {
            let Some(session) = dir.file_name().and_then(|n| n.to_str()).map(str::to_string) else { continue };
            if own.as_ref() == Some(&dir) || !dir.is_dir() || plain(&session).is_err() {
                continue;
            }
            if !left.contains_key(&session) {
                let Some(lock) = take_lock(&dir) else { continue };
                left.insert(session.clone(), lock);
            }
            let copies: Vec<_> =
                keys_in(&dir).into_iter().filter_map(|key| read_manifest(&dir, &key).map(|m| (key, m))).collect();
            if copies.is_empty() {
                left.remove(&session);
                let _ = std::fs::remove_dir_all(&dir);
            }
            found.extend(
                copies
                    .into_iter()
                    .map(|(key, m)| (m.saved_at, LeftBehind { id: format!("{session}/{key}"), name: m.name })),
            );
        }
        found.sort_by_key(|(saved_at, _)| *saved_at);
        found.into_iter().map(|(_, copy)| copy).collect()
    }

    fn held(&self, id: &str) -> CmdResult<(PathBuf, String, String)> {
        let unknown = || PdfError::new(ErrorCode::NotAllowed, "not a recovery copy");
        let (session, key) = id.split_once('/').ok_or_else(unknown)?;
        plain(key)?;
        if !self.left.lock().unwrap().contains_key(session) {
            return Err(unknown());
        }
        Ok((self.root.join(session), session.to_string(), key.to_string()))
    }

    pub fn read(&self, id: &str) -> CmdResult<Recovered> {
        let (dir, _, key) = self.held(id)?;
        let manifest = read_manifest(&dir, &key).ok_or("the recovery copy cannot be read")?;
        let source_unchanged =
            manifest.stamp.is_some() && manifest.save_path.as_deref().and_then(stamp_of) == manifest.stamp;
        Ok(Recovered {
            pdf: dir.join(manifest.pdf),
            name: manifest.name,
            save_path: manifest.save_path,
            source_unchanged,
            state: manifest.state,
        })
    }

    pub fn discard(&self, id: &str) -> CmdResult<()> {
        let (dir, session, key) = self.held(id)?;
        if let Some(manifest) = read_manifest(&dir, &key) {
            std::fs::remove_file(dir.join(format!("{key}.json")))?;
            std::fs::remove_file(dir.join(manifest.pdf))?;
        }
        if keys_in(&dir).is_empty() {
            self.left.lock().unwrap().remove(&session);
            std::fs::remove_dir_all(&dir)?;
        }
        Ok(())
    }

    pub fn close(&self) {
        let Some(session) = self.own.lock().unwrap().take() else { return };
        if !session.entries.is_empty() {
            return;
        }
        let dir = session.dir.clone();
        drop(session);
        let _ = std::fs::remove_dir_all(dir);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let dir = PathBuf::from(crate::test_util::tmp(&format!("recovery-{name}")));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn store(&self) -> RecoveryStore {
            RecoveryStore::new(self.0.join("recovery"))
        }

        fn file(&self, name: &str, body: &str) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, body).unwrap();
            path
        }

        fn sessions(&self) -> usize {
            std::fs::read_dir(self.0.join("recovery")).map(|d| d.count()).unwrap_or(0)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn copy(base: Option<&Path>, source: &Path, state: Value) -> NewCopy {
        let save_path = Some(GrantedFile::for_tests(source));
        NewCopy { base: base.map(GrantedFile::for_tests), name: "report.pdf".into(), save_path, state }
    }

    #[test]
    fn a_copy_survives_a_crash_and_can_be_read_by_the_next_start() {
        let f = Folder::new("crash");
        let source = f.file("report.pdf", "original");
        let crashed = f.store();
        crashed.save("a", copy(Some(&source), &source, json!({"page": 3}))).unwrap();
        drop(crashed);

        let next = f.store();
        let left = next.left_behind();
        assert_eq!(left.iter().map(|l| l.name.as_str()).collect::<Vec<_>>(), ["report.pdf"]);
        let copy = next.read(&left[0].id).unwrap();
        assert_eq!(std::fs::read_to_string(&copy.pdf).unwrap(), "original");
        assert_eq!(copy.state, json!({"page": 3}));
        assert_eq!(copy.save_path.as_deref(), source.to_str());
        assert!(copy.source_unchanged);

        next.discard(&left[0].id).unwrap();
        assert!(next.left_behind().is_empty());
        assert_eq!(f.sessions(), 0);
    }

    #[test]
    fn a_running_app_keeps_its_copies_to_itself() {
        let f = Folder::new("running");
        let source = f.file("report.pdf", "x");
        let running = f.store();
        running.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        assert!(running.left_behind().is_empty());
        assert!(f.store().left_behind().is_empty());
        assert_eq!(f.sessions(), 1);
    }

    #[test]
    fn a_normal_exit_leaves_nothing() {
        let f = Folder::new("exit");
        let source = f.file("report.pdf", "x");
        let store = f.store();
        store.close();
        store.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        store.clear("a").unwrap();
        store.clear("a").unwrap();
        store.close();
        assert_eq!(f.sessions(), 0);
    }

    #[test]
    fn an_exit_with_unsaved_changes_keeps_them() {
        let f = Folder::new("exit-unsaved");
        let source = f.file("report.pdf", "x");
        let store = f.store();
        store.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        store.close();
        assert_eq!(f.store().left_behind().len(), 1);
    }

    #[test]
    fn later_saves_reuse_the_pdf_until_its_pages_change() {
        let f = Folder::new("revisions");
        let source = f.file("report.pdf", "one");
        let turned = f.file("turned.pdf", "two");
        let store = f.store();
        assert!(store.save("a", copy(None, &source, json!({}))).is_err());
        store.save("a", copy(Some(&source), &source, json!(1))).unwrap();
        store.save("a", copy(None, &source, json!(2))).unwrap();
        store.save("a", copy(Some(&turned), &source, json!(3))).unwrap();
        let dir = store.own.lock().unwrap().as_ref().unwrap().dir.clone();
        let mut names: Vec<_> =
            std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["a-2.pdf", "a.json", LOCK]);
        drop(store);

        let next = f.store();
        let copy = next.read(&next.left_behind()[0].id).unwrap();
        assert_eq!(std::fs::read_to_string(copy.pdf).unwrap(), "two");
        assert_eq!(copy.state, json!(3));
    }

    #[test]
    fn a_file_changed_or_deleted_since_is_reported() {
        let f = Folder::new("changed");
        let source = f.file("report.pdf", "one");
        let gone = f.file("gone.pdf", "one");
        let store = f.store();
        store.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        store.save("b", copy(Some(&gone), &gone, json!({}))).unwrap();
        std::fs::write(&source, "written by another program").unwrap();
        std::fs::remove_file(&gone).unwrap();
        store.save("a", copy(None, &source, json!({}))).unwrap();
        drop(store);

        let next = f.store();
        let left = next.left_behind();
        assert_eq!(left.len(), 2);
        for l in left {
            assert!(!next.read(&l.id).unwrap().source_unchanged);
        }
    }

    #[test]
    fn discarding_one_copy_keeps_the_others() {
        let f = Folder::new("discard");
        let source = f.file("report.pdf", "x");
        let store = f.store();
        store.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        store.save("b", copy(Some(&source), &source, json!({}))).unwrap();
        drop(store);
        let next = f.store();
        next.discard(&next.left_behind()[0].id).unwrap();
        assert_eq!(next.left_behind().len(), 1);
    }

    #[test]
    fn damaged_copies_are_removed() {
        let f = Folder::new("damaged");
        for (session, manifest) in [
            ("1-1", "not json"),
            ("1-2", r#"{"name":"x","pdf":"a-1.pdf","savePath":null,"stamp":null,"savedAt":1,"state":{}}"#),
            (
                "1-3",
                r#"{"name":"x","pdf":"a/../../../secret.pdf","savePath":null,"stamp":null,"savedAt":1,"state":{}}"#,
            ),
        ] {
            let dir = f.0.join("recovery").join(session);
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join("a.json"), manifest).unwrap();
        }
        f.file("secret.pdf", "secret");
        assert!(f.store().left_behind().is_empty());
        assert_eq!(f.sessions(), 0);
        assert!(f.0.join("secret.pdf").exists());
    }

    #[test]
    fn names_cannot_leave_the_recovery_folder() {
        let f = Folder::new("names");
        let source = f.file("report.pdf", "x");
        let store = f.store();
        for key in ["", "..", "a/b", "a\\b", "a.b", &"a".repeat(65)] {
            assert_eq!(
                store.save(key, copy(Some(&source), &source, json!({}))).unwrap_err().code,
                ErrorCode::InvalidName
            );
            assert!(store.clear(key).is_err());
        }
        for id in ["", "a", "../a", "1-1/a"] {
            assert_eq!(store.read(id).unwrap_err().code, ErrorCode::NotAllowed);
            assert_eq!(store.discard(id).unwrap_err().code, ErrorCode::NotAllowed);
        }
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_enter_the_recovery_folder() {
        use std::os::unix::fs::PermissionsExt;
        let f = Folder::new("private");
        let source = f.file("report.pdf", "x");
        let store = f.store();
        store.save("a", copy(Some(&source), &source, json!({}))).unwrap();
        assert_eq!(std::fs::metadata(f.0.join("recovery")).unwrap().permissions().mode() & 0o077, 0);
    }
}
