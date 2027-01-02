use std::collections::HashSet;
use std::ops::Deref;
use std::path::{Component, Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use serde::Deserialize;

use crate::error::{CmdResult, ErrorCode, PdfError};
use crate::headless::CommandLine;

#[derive(Debug, Clone, Deserialize)]
#[serde(transparent)]
pub struct RequestedPath(String);

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct GrantedFile(PathBuf);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReadOnlyFile(PathBuf);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GrantedFolder(PathBuf);

#[derive(Default)]
pub struct Grants {
    files: Mutex<HashSet<String>>,
    reading: Mutex<HashSet<String>>,
    dirs: Mutex<HashSet<String>>,
}

static GRANTS: LazyLock<Grants> = LazyLock::new(Grants::default);

pub(crate) fn key(path: &Path) -> Option<String> {
    if !path.is_absolute() {
        return None;
    }
    let mut parts: Vec<String> = Vec::new();
    for c in path.components() {
        match c {
            Component::Prefix(p) => parts.push(p.as_os_str().to_string_lossy().into_owned()),
            Component::RootDir => {}
            Component::CurDir => {}
            Component::ParentDir => return None,
            Component::Normal(n) => parts.push(n.to_string_lossy().into_owned()),
        }
    }
    let joined = parts.join("/");
    Some(if cfg!(windows) { joined.to_lowercase() } else { joined })
}

fn plain_name(name: &str) -> bool {
    !name.trim().is_empty() && !name.contains([':', '/', '\\'])
}

impl Grants {
    fn allow_file(&self, path: &Path) {
        if let Some(k) = key(path) {
            self.files.lock().unwrap().insert(k);
        }
    }

    fn allow_dir(&self, path: &Path) {
        if let Some(k) = key(path) {
            self.dirs.lock().unwrap().insert(k);
        }
    }

    fn allow_reading(&self, path: &Path) {
        if let Some(k) = key(path) {
            self.reading.lock().unwrap().insert(k);
        }
    }

    fn file_granted(&self, path: &Path) -> bool {
        key(path).is_some_and(|k| self.files.lock().unwrap().contains(&k))
    }

    fn dir_granted(&self, path: &Path) -> bool {
        key(path).is_some_and(|k| self.dirs.lock().unwrap().contains(&k))
    }

    fn allows(&self, path: &Path, temp: &Path) -> bool {
        if self.file_granted(path) {
            return true;
        }
        let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|n| n.to_str())) else {
            return false;
        };
        if !plain_name(name) {
            return false;
        }
        if self.dir_granted(parent) {
            return true;
        }
        let same = |a: &Path, b: &Path| key(a).is_some() && key(a) == key(b);
        if name.starts_with("ezreader-") && same(parent, temp) {
            return true;
        }
        let in_window_dir =
            parent.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("ezreader-window-"));
        in_window_dir && parent.parent().is_some_and(|p| same(p, temp))
    }

    fn allows_reading(&self, path: &Path, temp: &Path) -> bool {
        key(path).is_some_and(|k| self.reading.lock().unwrap().contains(&k)) || self.allows(path, temp)
    }
}

fn answer(allowed: bool, path: &Path, refusal: &str) -> CmdResult<PathBuf> {
    if allowed {
        Ok(path.to_path_buf())
    } else {
        Err(PdfError::new(ErrorCode::NotAllowed, format!("{refusal}: {}", path.display())))
    }
}

pub fn allow_file(path: &str) {
    GRANTS.allow_file(Path::new(path));
}

pub fn allow_reading(path: &str) {
    GRANTS.allow_reading(Path::new(path));
}

pub fn allow_dir(path: &str) {
    GRANTS.allow_dir(Path::new(path));
}

pub fn file(path: impl AsRef<Path>) -> CmdResult<GrantedFile> {
    let path = path.as_ref();
    answer(GRANTS.allows(path, &std::env::temp_dir()), path, "not a file you opened or chose").map(GrantedFile)
}

pub fn reading(path: impl AsRef<Path>) -> CmdResult<ReadOnlyFile> {
    let path = path.as_ref();
    answer(GRANTS.allows_reading(path, &std::env::temp_dir()), path, "not a file you opened or chose").map(ReadOnlyFile)
}

pub fn from_command_line(_proof: &CommandLine, path: impl AsRef<Path>) -> GrantedFile {
    GrantedFile(path.as_ref().to_path_buf())
}

impl RequestedPath {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn file(&self) -> CmdResult<GrantedFile> {
        file(&self.0)
    }

    pub fn reading(&self) -> CmdResult<ReadOnlyFile> {
        reading(&self.0)
    }

    pub fn folder(&self) -> CmdResult<GrantedFolder> {
        let path = Path::new(&self.0);
        answer(GRANTS.dir_granted(path), path, "not a folder you chose").map(GrantedFolder)
    }

    pub fn opened(&self) -> CmdResult<GrantedFile> {
        let path = Path::new(&self.0);
        answer(GRANTS.file_granted(path), path, "not a file or folder you opened").map(GrantedFile)
    }
}

impl Deref for GrantedFile {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

impl AsRef<Path> for GrantedFile {
    fn as_ref(&self) -> &Path {
        &self.0
    }
}

impl ReadOnlyFile {
    pub fn extension(&self) -> Option<&str> {
        self.0.extension().and_then(|extension| extension.to_str())
    }

    pub fn exists(&self) -> bool {
        self.0.exists()
    }

    pub fn metadata(&self) -> std::io::Result<std::fs::Metadata> {
        std::fs::metadata(&self.0)
    }

    pub fn read(&self) -> std::io::Result<Vec<u8>> {
        std::fs::read(&self.0)
    }

    pub fn copy_to(&self, target: &GrantedFile) -> std::io::Result<u64> {
        std::fs::copy(&self.0, target)
    }

    #[cfg(windows)]
    pub fn open(&self) -> std::io::Result<std::fs::File> {
        std::fs::File::open(&self.0)
    }

    #[cfg(windows)]
    pub fn canonicalize(&self) -> std::io::Result<PathBuf> {
        std::fs::canonicalize(&self.0)
    }
}

impl std::fmt::Display for ReadOnlyFile {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.0.display())
    }
}

impl GrantedFolder {
    pub fn file(&self, name: &str) -> CmdResult<GrantedFile> {
        let path = self.0.join(name);
        let directly_inside = plain_name(name) && path.file_name().is_some() && path.parent() == Some(self.0.as_path());
        answer(directly_inside, &path, "not a file name").map(GrantedFile)
    }
}

impl Deref for GrantedFolder {
    type Target = Path;

    fn deref(&self) -> &Path {
        &self.0
    }
}

#[cfg(test)]
impl GrantedFile {
    pub fn for_tests(path: impl AsRef<Path>) -> Self {
        Self(path.as_ref().to_path_buf())
    }
}

#[cfg(test)]
impl ReadOnlyFile {
    pub fn for_tests(path: impl AsRef<Path>) -> Self {
        Self(path.as_ref().to_path_buf())
    }
}

#[cfg(test)]
impl GrantedFolder {
    pub fn for_tests(path: impl AsRef<Path>) -> Self {
        Self(path.as_ref().to_path_buf())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, requested};

    fn root() -> PathBuf {
        if cfg!(windows) {
            PathBuf::from(r"C:\Users\me")
        } else {
            PathBuf::from("/home/me")
        }
    }

    fn temp() -> PathBuf {
        root().join("AppData").join("Local").join("Temp")
    }

    #[test]
    fn only_picked_files_and_folders_are_allowed() {
        let g = Grants::default();
        let doc = root().join("Docs").join("contrat.pdf");
        let out = root().join("Export");
        g.allow_file(&doc);
        g.allow_dir(&out);

        assert!(g.allows(&doc, &temp()));
        assert!(g.allows(&out.join("contrat-1.png"), &temp()));
        assert!(!g.allows(&out.join("sub").join("x.png"), &temp()));
        assert!(!g.allows(&root().join("Docs").join("other.pdf"), &temp()));
        let startup = root()
            .join("AppData")
            .join("Roaming")
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("Startup")
            .join("x.bat");
        assert!(!g.allows(&startup, &temp()));
    }

    #[test]
    fn a_file_of_a_folder_is_read_and_never_written() {
        let g = Grants::default();
        let note = root().join("Notes").join("plan.md");
        g.allow_reading(&note);
        assert!(g.allows_reading(&note, &temp()));
        assert!(!g.allows(&note, &temp()));
        assert!(!g.file_granted(&note));
        g.allow_file(&root().join("a.pdf"));
        assert!(g.allows_reading(&root().join("a.pdf"), &temp()));
    }

    #[test]
    fn tricks_do_not_get_through() {
        let g = Grants::default();
        let out = root().join("Export");
        g.allow_dir(&out);
        assert!(!g.allows(&out.join("..").join("secret.txt"), &temp()), "no climbing out");
        assert!(!g.allows(Path::new("relative.pdf"), &temp()), "no relative paths");
        assert!(!g.allows(&out.join("a.png:hidden"), &temp()), "no alternate streams");
    }

    #[test]
    fn the_apps_temp_files_are_allowed() {
        let g = Grants::default();
        assert!(g.allows(&temp().join("ezreader-p12-x-display-a.pdf"), &temp()));
        assert!(g.allows(&temp().join("ezreader-window-12-1").join("Pages.pdf"), &temp()));
        assert!(!g.allows(&temp().join("other.pdf"), &temp()));
        assert!(!g.allows(&temp().join("sub").join("ezreader-x.pdf"), &temp()));
    }

    use proptest::prelude::*;

    fn segment() -> impl Strategy<Value = String> {
        prop_oneof![
            "[a-zA-Z0-9 _.-]{1,12}",
            Just("..".to_string()),
            Just(".".to_string()),
            "[a-z]{1,6}:[a-z]{0,6}",
            "[a-z]{1,6}[/\\\\][a-z]{1,6}",
        ]
    }

    proptest! {
        #[test]
        fn nothing_escapes_a_picked_folder(parts in prop::collection::vec(segment(), 1..5)) {
            let g = Grants::default();
            let out = root().join("Export");
            g.allow_dir(&out);
            let mut p = out.clone();
            for part in &parts {
                p.push(part);
            }
            if g.allows(&p, &temp()) {
                prop_assert_eq!(p.parent(), Some(out.as_path()), "{:?} got out of the folder", p);
                let name = p.file_name().unwrap().to_str().unwrap();
                prop_assert!(plain_name(name));
                prop_assert!(!p.components().any(|c| c == Component::ParentDir));
            }
        }

        #[test]
        fn relative_paths_are_refused(parts in prop::collection::vec(segment(), 1..5)) {
            let g = Grants::default();
            let rel: PathBuf = parts.iter().collect();
            g.allow_file(&rel);
            prop_assert!(!g.allows(&rel, &temp()));
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_paths_ignore_case_and_separators() {
        let g = Grants::default();
        g.allow_file(Path::new(r"C:\Users\me\Docs\Contrat.pdf"));
        assert!(g.allows(Path::new("c:/users/ME/docs/contrat.PDF"), &temp()));
    }

    fn own_dir(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("ezreader-grants-{}-{name}", std::process::id()))
    }

    #[test]
    fn the_app_wide_grants_remember_picked_files_and_folders() {
        let dir = own_dir("remember");
        let picked = dir.join("picked.pdf");
        assert_refused("a file before it is picked", requested(&picked).opened());
        allow_file(&picked.to_string_lossy());
        assert_eq!(*requested(&picked).opened().unwrap(), *picked);
        assert_eq!(*requested(&picked).file().unwrap(), *picked);
        assert_refused("a folder before it is picked", requested(&dir).folder());
        allow_dir(&dir.to_string_lossy());
        assert_eq!(*requested(&dir).folder().unwrap(), *dir);
        assert!(requested(dir.join("new.pdf")).file().is_ok());
        assert_refused("a file that was not opened itself", requested(dir.join("new.pdf")).opened());
    }

    #[test]
    fn each_kind_of_path_refuses_what_was_not_granted() {
        let other = own_dir("refused").join("other.pdf");
        let asked = requested(&other);
        assert_refused("read and write", asked.file());
        assert_refused("read only", asked.reading());
        assert_refused("folder", asked.folder());
        assert_refused("opened", asked.opened());
        assert_refused("a path of the app", file(&other));
        assert_refused("a path of the app to read", reading(&other));
    }

    #[test]
    fn a_read_only_path_cannot_become_a_path_to_write() {
        let note = own_dir("reading").join("plan.md");
        allow_reading(&note.to_string_lossy());
        let asked = requested(&note);
        assert_eq!(asked.reading().unwrap().to_string(), note.to_string_lossy());
        assert_refused("write a file of a workspace", asked.file());
        assert_refused("use it as an opened file", asked.opened());
        assert_refused("use it as a folder", asked.folder());
    }

    struct Probe<T>(T);

    trait KeepsItsPath {
        fn gives_a_path(&self) -> bool {
            false
        }
    }

    impl<T> KeepsItsPath for Probe<T> {}

    impl<T: AsRef<Path>> Probe<T> {
        fn gives_a_path(&self) -> bool {
            !self.0.as_ref().as_os_str().is_empty()
        }
    }

    #[test]
    fn only_a_path_to_write_can_be_given_to_a_function_that_writes() {
        let note = own_dir("probe").join("plan.md");
        assert!(Probe(GrantedFile::for_tests(&note)).gives_a_path());
        assert!(!Probe(ReadOnlyFile::for_tests(&note)).gives_a_path());
        assert!(!Probe(requested(&note)).gives_a_path());
    }

    #[test]
    fn the_check_runs_at_each_call() {
        let late = own_dir("late").join("late.pdf");
        let asked = requested(&late);
        assert_refused("before the grant", asked.file());
        allow_file(&late.to_string_lossy());
        assert!(asked.file().is_ok());
    }

    #[test]
    fn a_granted_folder_gives_only_the_files_directly_inside() {
        let folder = GrantedFolder::for_tests(root().join("Export"));
        assert_eq!(*folder.file("page-1.png").unwrap(), *root().join("Export").join("page-1.png"));
        for name in ["", " ", ".", "..", "a/b.png", "a\\b.png", "a.png:hidden", "../a.png"] {
            assert_refused(name, folder.file(name));
        }
    }

    #[test]
    fn a_refusal_reaches_the_window_with_its_code() {
        let refusal = requested(own_dir("code").join("x.pdf")).file().unwrap_err();
        let sent: tauri::ipc::InvokeError = refusal.into();
        assert_eq!(sent.0["code"], "not-allowed");
        assert!(sent.0["detail"].as_str().unwrap().starts_with("not a file you opened or chose: "));
    }
}
