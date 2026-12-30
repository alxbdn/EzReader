use crate::error::CmdResult;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::Manager;

const LATEST_URL: &str = "https://api.github.com/repos/alxbdn/EzReader/releases/latest";
const RELEASE_PAGE: &str = "https://github.com/alxbdn/EzReader/releases/latest";
#[cfg(target_os = "windows")]
const STORE_PAGE: &str = "ms-windows-store://pdp/?productid=9P9PVN4DRVS8";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Channel {
    Store,
    Installer,
    Deb,
    AppImage,
    Dmg,
    Other,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current: String,
    pub latest: String,
    pub up_to_date: bool,
    pub channel: Channel,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateOutcome {
    Restarting,
    Opened,
    OtherWindows,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Prepared {
    Ready,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Pending {
    Installer(PathBuf),
    Swapped(PathBuf),
    Dmg(PathBuf),
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    Store,
}

#[derive(Default)]
pub struct PendingUpdate {
    slot: Mutex<Option<Pending>>,
    busy: Mutex<()>,
    relaunch: AtomicBool,
}

impl PendingUpdate {
    fn take(&self) -> Option<Pending> {
        self.slot.lock().unwrap_or_else(|e| e.into_inner()).take()
    }

    fn is_ready(&self) -> bool {
        self.slot.lock().unwrap_or_else(|e| e.into_inner()).is_some()
    }

    fn set(&self, pending: Pending) {
        *self.slot.lock().unwrap_or_else(|e| e.into_inner()) = Some(pending);
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Debug, Clone, Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
    #[serde(default)]
    digest: Option<String>,
}

fn version_parts(v: &str) -> Vec<u64> {
    let v = v.trim().trim_start_matches(['v', 'V']);
    let core = v.split(['-', '+']).next().unwrap_or("");
    core.split('.').map(|p| p.parse::<u64>().unwrap_or(0)).collect()
}

fn is_newer(latest: &str, current: &str) -> bool {
    let (mut a, mut b) = (version_parts(latest), version_parts(current));
    let n = a.len().max(b.len());
    a.resize(n, 0);
    b.resize(n, 0);
    a > b
}

fn asset_name(channel: Channel) -> Option<&'static str> {
    match channel {
        Channel::Installer => Some("ezreader.exe"),
        Channel::Deb => Some("ezreader.deb"),
        Channel::AppImage => Some("ezreader.AppImage"),
        Channel::Dmg => Some("ezreader.dmg"),
        Channel::Store | Channel::Other => None,
    }
}

fn pick_asset(assets: &[Asset], channel: Channel) -> Option<&Asset> {
    let wanted = asset_name(channel)?;
    assets.iter().find(|a| a.name == wanted)
}

fn classify(os: &str, exe: &str, has_uninstaller: bool, in_appimage: bool) -> Channel {
    let exe = exe.replace('\\', "/").to_ascii_lowercase();
    match os {
        "windows" if exe.contains("/windowsapps/") => Channel::Store,
        "windows" if has_uninstaller => Channel::Installer,
        "macos" => Channel::Dmg,
        "linux" if in_appimage => Channel::AppImage,
        "linux" if exe.starts_with("/usr/") => Channel::Deb,
        _ => Channel::Other,
    }
}

fn current_exe() -> Option<PathBuf> {
    std::env::current_exe().ok().map(|p| p.canonicalize().unwrap_or(p))
}

fn detect_channel() -> Channel {
    let Some(exe) = current_exe() else { return Channel::Other };
    let dir = exe.parent().unwrap_or(Path::new("."));
    classify(std::env::consts::OS, &exe.to_string_lossy(), dir.join("uninstall.exe").exists(), appimage().is_some())
}

fn appimage() -> Option<PathBuf> {
    if !cfg!(target_os = "linux") {
        return None;
    }
    let file = PathBuf::from(std::env::var_os("APPIMAGE")?);
    let mount = PathBuf::from(std::env::var_os("APPDIR")?);
    appimage_of(&current_exe()?, &file, &mount)
}

fn appimage_of(exe: &Path, file: &Path, mount: &Path) -> Option<PathBuf> {
    let mount = mount.canonicalize().ok()?;
    let file = file.canonicalize().ok()?;
    (exe.starts_with(mount) && file.is_file()).then_some(file)
}

fn in_flatpak() -> bool {
    cfg!(target_os = "linux") && (std::env::var_os("FLATPAK_ID").is_some() || Path::new("/.flatpak-info").exists())
}

fn quiet(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn curl() -> Command {
    #[cfg(target_os = "windows")]
    {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| "C:\\Windows".into());
        quiet(PathBuf::from(root).join("System32").join("curl.exe"))
    }
    #[cfg(target_os = "macos")]
    {
        quiet("/usr/bin/curl")
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        quiet("curl")
    }
}

fn curl_get(version: &str, max_secs: u32) -> Command {
    let mut cmd = curl();
    cmd.args(["-fsSL", "--proto", "=https", "--proto-redir", "=https", "--tlsv1.2", "--max-time"])
        .arg(max_secs.to_string())
        .arg("-A")
        .arg(format!("EzReader/{version}"));
    cmd
}

const ANSWER_SECONDS: u32 = 15;
const DOWNLOAD_SECONDS: u32 = 8 * 3600;
const GIVE_UP_WHEN_STUCK: [&str; 4] = ["--speed-limit", "1000", "--speed-time", "120"];

fn fetch_latest(version: &str) -> Result<Release, String> {
    let out = curl_get(version, ANSWER_SECONDS)
        .args(["-H", "Accept: application/vnd.github+json", LATEST_URL])
        .output()
        .map_err(|e| format!("could not run curl ({e})"))?;
    if !out.status.success() {
        return Err(format!("could not reach GitHub ({})", String::from_utf8_lossy(&out.stderr).trim()));
    }
    serde_json::from_slice(&out.stdout).map_err(|e| format!("unexpected answer from GitHub ({e})"))
}

fn curl_download(version: &str) -> Command {
    let mut cmd = curl_get(version, DOWNLOAD_SECONDS);
    cmd.args(GIVE_UP_WHEN_STUCK);
    cmd
}

fn download(asset: &Asset, dest: &Path, version: &str) -> Result<(), String> {
    let _ = std::fs::remove_file(dest);
    let out = curl_download(version)
        .arg("-o")
        .arg(dest)
        .arg(&asset.browser_download_url)
        .output()
        .map_err(|e| format!("could not run curl ({e})"))?;
    if !out.status.success() {
        let _ = std::fs::remove_file(dest);
        return Err(format!("download failed ({})", String::from_utf8_lossy(&out.stderr).trim()));
    }
    let file = std::fs::File::open(dest).map_err(|e| format!("could not read the download ({e})"))?;
    if !digest_matches(file, asset.digest.as_deref()) {
        let _ = std::fs::remove_file(dest);
        return Err("the downloaded file does not match its checksum".into());
    }
    Ok(())
}

fn digest_matches(mut file: impl std::io::Read, digest: Option<&str>) -> bool {
    use sha2::{Digest, Sha256};
    let Some(expected) = digest.and_then(|d| d.strip_prefix("sha256:")) else { return false };
    let mut hash = Sha256::new();
    let mut part = vec![0; 1 << 20];
    loop {
        match file.read(&mut part) {
            Ok(0) => break,
            Ok(length) => hash.update(&part[..length]),
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
            Err(_) => return false,
        }
    }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    got.eq_ignore_ascii_case(expected.trim())
}

#[tauri::command]
pub async fn check_for_update(app: tauri::AppHandle) -> CmdResult<UpdateStatus> {
    let current = app.package_info().version.to_string();
    if in_flatpak() {
        return Ok(UpdateStatus { up_to_date: true, latest: current.clone(), current, channel: Channel::Other });
    }
    tauri::async_runtime::spawn_blocking(move || {
        let channel = detect_channel();
        let latest = fetch_latest(&current)?;
        let latest_v = latest.tag_name.trim_start_matches(['v', 'V']).to_string();
        Ok(UpdateStatus { up_to_date: !is_newer(&latest_v, &current), latest: latest_v, current, channel })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn prepare_update(app: tauri::AppHandle) -> CmdResult<Prepared> {
    if cfg!(debug_assertions) {
        return Ok(Prepared::Manual);
    }
    let current = app.package_info().version.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let pending = app.state::<PendingUpdate>();
        let _one_at_a_time = pending.busy.lock().unwrap_or_else(|e| e.into_inner());
        if pending.is_ready() {
            return Ok(Prepared::Ready);
        }
        match stage(detect_channel(), &current)? {
            Some(p) => {
                pending.set(p);
                Ok(Prepared::Ready)
            }
            None => Ok(Prepared::Manual),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

fn installs_silently(channel: Channel) -> bool {
    matches!(channel, Channel::Installer | Channel::AppImage | Channel::Dmg | Channel::Store)
}

fn stage(channel: Channel, version: &str) -> Result<Option<Pending>, String> {
    if !installs_silently(channel) {
        return Ok(None);
    }
    if channel == Channel::Store {
        #[cfg(target_os = "windows")]
        return store::download().map(|ready| ready.then_some(Pending::Store));
        #[cfg(not(target_os = "windows"))]
        return Ok(None);
    }
    let release = fetch_latest(version)?;
    if !is_newer(&release.tag_name, version) {
        return Ok(None);
    }
    let Some(asset) = pick_asset(&release.assets, channel) else { return Ok(None) };
    match channel {
        Channel::AppImage => swap_appimage(asset, version).map(|file| Some(Pending::Swapped(file))),
        Channel::Installer | Channel::Dmg => {
            let dest = std::env::temp_dir().join(&asset.name);
            download(asset, &dest, version)?;
            Ok(Some(if channel == Channel::Dmg { Pending::Dmg(dest) } else { Pending::Installer(dest) }))
        }
        _ => Ok(None),
    }
}

pub fn apply_on_exit(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<PendingUpdate>() else { return };
    let Some(pending) = state.take() else { return };
    let _ = apply(pending, state.relaunch.load(Ordering::SeqCst));
}

const SILENT_INSTALLER_ARGS: [&str; 2] = ["/S", "/UPDATE"];

fn apply(pending: Pending, relaunch: bool) -> Result<(), String> {
    match pending {
        Pending::Installer(path) => {
            let args: &[&str] = if relaunch { &INSTALLER_ARGS } else { &SILENT_INSTALLER_ARGS };
            quiet(&path).args(args).spawn().map_err(|e| format!("could not start the installer ({e})"))?;
        }
        Pending::Swapped(file) => {
            if relaunch {
                start_after(&file, std::process::id())?;
            }
        }
        #[cfg(target_os = "macos")]
        Pending::Dmg(path) => {
            let bundle = replace_bundle(&path)?;
            if relaunch {
                reopen(&bundle)?;
            }
        }
        #[cfg(not(target_os = "macos"))]
        Pending::Dmg(path) => drop(path),
        Pending::Store => {}
    }
    Ok(())
}

#[tauri::command]
pub async fn install_update(app: tauri::AppHandle) -> CmdResult<UpdateOutcome> {
    let channel = detect_channel();
    let restarts = !matches!(channel, Channel::Store | Channel::Dmg | Channel::Other);
    let ready = app.try_state::<PendingUpdate>().is_some_and(|p| p.is_ready());
    if (restarts || ready) && app.webview_windows().len() > 1 {
        return Ok(UpdateOutcome::OtherWindows);
    }
    #[cfg(target_os = "windows")]
    if ready && channel == Channel::Store {
        return install_store_update_now(app).await;
    }
    if ready {
        app.state::<PendingUpdate>().relaunch.store(true, Ordering::SeqCst);
        app.exit(0);
        return Ok(UpdateOutcome::Restarting);
    }
    let current = app.package_info().version.to_string();
    let outcome = tauri::async_runtime::spawn_blocking(move || run_update(channel, &current))
        .await
        .map_err(|e| e.to_string())??;
    if outcome == UpdateOutcome::Restarting {
        app.exit(0);
    }
    Ok(outcome)
}

#[cfg(target_os = "windows")]
async fn install_store_update_now(app: tauri::AppHandle) -> CmdResult<UpdateOutcome> {
    let installed = tauri::async_runtime::spawn_blocking(store::install_now).await.map_err(|e| e.to_string())??;
    let _ = app.state::<PendingUpdate>().take();
    if !installed {
        shell_open(STORE_PAGE)?;
        return Ok(UpdateOutcome::Opened);
    }
    let _ = store::relaunch_after_exit();
    app.exit(0);
    Ok(UpdateOutcome::Restarting)
}

const INSTALLER_ARGS: [&str; 3] = ["/P", "/R", "/UPDATE"];

fn run_update(channel: Channel, version: &str) -> CmdResult<UpdateOutcome> {
    #[cfg(target_os = "windows")]
    if channel == Channel::Store {
        shell_open(STORE_PAGE)?;
        return Ok(UpdateOutcome::Opened);
    }

    let release = fetch_latest(version)?;
    let Some(asset) = pick_asset(&release.assets, channel) else {
        return open_release_page();
    };

    match channel {
        Channel::Installer => {
            let dest = std::env::temp_dir().join(&asset.name);
            download(asset, &dest, version)?;
            quiet(&dest).args(INSTALLER_ARGS).spawn().map_err(|e| format!("could not start the installer ({e})"))?;
            Ok(UpdateOutcome::Restarting)
        }
        Channel::Deb => install_deb(asset, version),
        Channel::AppImage => {
            let Ok(file) = swap_appimage(asset, version) else { return open_release_page() };
            start_after(&file, std::process::id())?;
            Ok(UpdateOutcome::Restarting)
        }
        Channel::Dmg => {
            let dest = std::env::temp_dir().join(&asset.name);
            download(asset, &dest, version)?;
            shell_open(&dest.to_string_lossy())?;
            Ok(UpdateOutcome::Opened)
        }
        Channel::Store | Channel::Other => open_release_page(),
    }
}

fn swap_appimage(asset: &Asset, version: &str) -> Result<PathBuf, String> {
    let file = appimage().ok_or("could not find EzReader's own file")?;
    let new = with_suffix(&file, ".new");
    download(asset, &new, version)?;
    put_in_place(&new, &file)?;
    Ok(file)
}

fn put_in_place(new: &Path, file: &Path) -> Result<(), String> {
    let placed = std::fs::metadata(file)
        .and_then(|old| std::fs::set_permissions(new, old.permissions()))
        .and_then(|()| std::fs::rename(new, file));
    placed.map_err(|e| {
        let _ = std::fs::remove_file(new);
        format!("could not replace EzReader ({e})")
    })
}

const START_WHEN_GONE: &str =
    r#"n=0; while kill -0 "$1" 2>/dev/null && [ "$n" -lt 100 ]; do sleep 0.1; n=$((n+1)); done; exec "$0""#;

fn start_after(program: &Path, pid: u32) -> Result<(), String> {
    let mut cmd = Command::new("/bin/sh");
    cmd.args(["-c", START_WHEN_GONE]).arg(program).arg(pid.to_string());
    for name in ["APPIMAGE", "APPDIR", "ARGV0", "OWD"] {
        cmd.env_remove(name);
    }
    cmd.spawn().map_err(|e| format!("could not restart EzReader ({e})"))?;
    Ok(())
}

fn with_suffix(p: &Path, suffix: &str) -> PathBuf {
    let mut s = p.as_os_str().to_owned();
    s.push(suffix);
    PathBuf::from(s)
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn install_deb(asset: &Asset, version: &str) -> CmdResult<UpdateOutcome> {
    let dest = std::env::temp_dir().join(&asset.name);
    download(asset, &dest, version)?;
    let status = Command::new("pkexec").args(["apt-get", "install", "-y"]).arg(&dest).status();
    match status {
        Ok(s) if s.success() => {
            let exe = current_exe().ok_or("could not find EzReader's own file")?;
            start_after(&exe, std::process::id())?;
            Ok(UpdateOutcome::Restarting)
        }
        _ => {
            shell_open(&dest.to_string_lossy())?;
            Ok(UpdateOutcome::Opened)
        }
    }
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn install_deb(_asset: &Asset, _version: &str) -> CmdResult<UpdateOutcome> {
    open_release_page()
}

#[cfg(target_os = "macos")]
fn running_bundle() -> Option<PathBuf> {
    current_exe()
        .and_then(|e| e.ancestors().nth(3).map(Path::to_path_buf))
        .filter(|b| b.extension().is_some_and(|x| x == "app"))
}

#[cfg(target_os = "macos")]
fn reopen(bundle: &Path) -> Result<(), String> {
    Command::new("/usr/bin/open")
        .arg("-n")
        .arg(bundle)
        .spawn()
        .map_err(|e| format!("could not restart EzReader ({e})"))?;
    Ok(())
}

#[cfg_attr(not(any(test, target_os = "macos")), allow(dead_code))]
fn bundle_is_replaceable(bundle: &Path) -> bool {
    let s = bundle.to_string_lossy();
    !s.starts_with("/Volumes/") && !s.contains("/AppTranslocation/")
}

#[cfg(target_os = "macos")]
fn replace_bundle(dmg: &Path) -> Result<PathBuf, String> {
    let bundle = running_bundle().ok_or("not running from an app bundle")?;
    if !bundle_is_replaceable(&bundle) {
        return Err("EzReader runs from a place it cannot replace".into());
    }
    let mount = std::env::temp_dir().join(format!("ezreader-update-{}", std::process::id()));
    std::fs::create_dir_all(&mount).map_err(|e| e.to_string())?;
    let attached = Command::new("/usr/bin/hdiutil")
        .args(["attach", "-nobrowse", "-readonly", "-noautoopen", "-quiet", "-mountpoint"])
        .arg(&mount)
        .arg(dmg)
        .status()
        .is_ok_and(|s| s.success());
    let result = if attached { copy_bundle_from(&mount, &bundle) } else { Err("could not open the disk image".into()) };
    if attached {
        let _ = Command::new("/usr/bin/hdiutil").args(["detach", "-quiet", "-force"]).arg(&mount).status();
    }
    let _ = std::fs::remove_dir(&mount);
    let _ = std::fs::remove_file(dmg);
    result.map(|()| bundle)
}

#[cfg(target_os = "macos")]
fn copy_bundle_from(mount: &Path, bundle: &Path) -> Result<(), String> {
    let source = std::fs::read_dir(mount)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .find(|p| p.extension().is_some_and(|x| x == "app"))
        .ok_or("no app in the disk image")?;
    let new = with_suffix(bundle, ".new");
    let old = with_suffix(bundle, ".old");
    let _ = std::fs::remove_dir_all(&new);
    let _ = std::fs::remove_dir_all(&old);
    let copied = Command::new("/usr/bin/ditto").arg(&source).arg(&new).status().is_ok_and(|s| s.success());
    if !copied {
        let _ = std::fs::remove_dir_all(&new);
        return Err("could not copy the new version".into());
    }
    let _ = Command::new("/usr/bin/xattr").args(["-dr", "com.apple.quarantine"]).arg(&new).status();
    if let Err(e) = std::fs::rename(bundle, &old) {
        let _ = std::fs::remove_dir_all(&new);
        return Err(format!("could not replace EzReader ({e})"));
    }
    if let Err(e) = std::fs::rename(&new, bundle) {
        let _ = std::fs::rename(&old, bundle);
        let _ = std::fs::remove_dir_all(&new);
        return Err(format!("could not replace EzReader ({e})"));
    }
    let _ = std::fs::remove_dir_all(&old);
    Ok(())
}

#[cfg(target_os = "windows")]
mod store {
    use windows::core::Interface;
    use windows::Services::Store::{StoreContext, StorePackageUpdate, StorePackageUpdateState};
    use windows_collections::IIterable;

    fn msg(e: windows::core::Error) -> String {
        e.message()
    }

    fn context() -> Result<StoreContext, String> {
        crate::winrt::keep_loaded();
        StoreContext::GetDefault().map_err(msg)
    }

    fn pending_updates(ctx: &StoreContext) -> Result<Option<IIterable<StorePackageUpdate>>, String> {
        let list = ctx.GetAppAndOptionalStorePackageUpdatesAsync().and_then(|op| op.join()).map_err(msg)?;
        if list.Size().map_err(msg)? == 0 {
            return Ok(None);
        }
        list.cast::<IIterable<StorePackageUpdate>>().map(Some).map_err(msg)
    }

    pub fn download() -> Result<bool, String> {
        let ctx = context()?;
        if !ctx.CanSilentlyDownloadStorePackageUpdates().map_err(msg)? {
            return Ok(false);
        }
        let Some(updates) = pending_updates(&ctx)? else { return Ok(false) };
        let result = ctx.TrySilentDownloadStorePackageUpdatesAsync(&updates).and_then(|op| op.join()).map_err(msg)?;
        Ok(result.OverallState().map_err(msg)? == StorePackageUpdateState::Completed)
    }

    fn register_restart() {
        use windows::Win32::System::Recovery::{RegisterApplicationRestart, REGISTER_APPLICATION_RESTART_FLAGS};
        unsafe {
            let _ = RegisterApplicationRestart(windows::core::PCWSTR::null(), REGISTER_APPLICATION_RESTART_FLAGS(0));
        }
    }

    pub fn install_now() -> Result<bool, String> {
        register_restart();
        let ctx = context()?;
        let Some(updates) = pending_updates(&ctx)? else { return Ok(false) };
        let result =
            ctx.TrySilentDownloadAndInstallStorePackageUpdatesAsync(&updates).and_then(|op| op.join()).map_err(msg)?;
        Ok(result.OverallState().map_err(msg)? == StorePackageUpdateState::Completed)
    }

    pub fn relaunch_after_exit() -> Result<(), String> {
        let family = windows::ApplicationModel::Package::Current()
            .and_then(|p| p.Id())
            .and_then(|id| id.FamilyName())
            .map_err(msg)?;
        let script = format!(
            "Start-Sleep -Seconds 2; Start-Process -FilePath explorer.exe -ArgumentList 'shell:AppsFolder\\{family}!App'"
        );
        super::quiet("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(())
    }
}

fn open_release_page() -> CmdResult<UpdateOutcome> {
    crate::commands::shell::open_url(RELEASE_PAGE.into())?;
    Ok(UpdateOutcome::Opened)
}

fn shell_open(target: &str) -> CmdResult<()> {
    #[cfg(target_os = "windows")]
    {
        use winapi::um::shellapi::ShellExecuteW;
        use winapi::um::winuser::SW_SHOWNORMAL;
        let wide = |s: &str| s.encode_utf16().chain(std::iter::once(0)).collect::<Vec<u16>>();
        let (verb, target) = (wide("open"), wide(target));
        let code = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                target.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        } as isize;
        if code <= 32 {
            return Err(format!("could not open it (error {code})").into());
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let opener = if cfg!(target_os = "macos") { "/usr/bin/open" } else { "xdg-open" };
        Command::new(opener).arg(target).spawn().map_err(|e| format!("could not open it ({e})"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(name: &str) -> Asset {
        Asset { name: name.into(), browser_download_url: format!("https://x/{name}"), digest: None }
    }

    #[test]
    fn versions_compare_by_number() {
        assert!(is_newer("1.1.0", "1.0.0"));
        assert!(is_newer("v1.10.0", "1.9.3"));
        assert!(is_newer("2.0", "1.99.99"));
        assert!(!is_newer("1.0.0", "1.0.0"));
        assert!(!is_newer("1.0", "1.0.0"));
        assert!(!is_newer("1.0.0", "1.1.0"));
        assert!(!is_newer("1.1.0-beta.1", "1.1.0"));
    }

    #[test]
    fn each_channel_gets_its_file() {
        let assets = [
            asset("ezreader.AppImage"),
            asset("ezreader.deb"),
            asset("ezreader.dmg"),
            asset("ezreader.exe"),
            asset("ezreader.intoto.jsonl"),
            asset("ezreader.msix"),
        ];
        let name = |c| pick_asset(&assets, c).map(|a| a.name.as_str());
        assert_eq!(name(Channel::Installer), Some("ezreader.exe"));
        assert_eq!(name(Channel::Deb), Some("ezreader.deb"));
        assert_eq!(name(Channel::AppImage), Some("ezreader.AppImage"));
        assert_eq!(name(Channel::Dmg), Some("ezreader.dmg"));
        assert_eq!(name(Channel::Store), None);
        assert_eq!(name(Channel::Other), None);
    }

    #[test]
    fn the_release_holds_the_files_the_updater_asks_for() {
        let workflow = include_str!("../../../.github/workflows/release.yml");
        let published: Vec<&str> = workflow.lines().map(str::trim).collect();
        for channel in [Channel::Installer, Channel::Deb, Channel::AppImage] {
            let name = asset_name(channel).unwrap();
            assert!(published.contains(&name), "release.yml does not publish {name}");
        }
        let dmg = asset_name(Channel::Dmg).unwrap();
        assert!(workflow.contains(&format!("macos/{dmg}")), "release.yml does not attach {dmg}");
    }

    #[test]
    fn channel_comes_from_where_the_app_lives() {
        let store = r"C:\Program Files\WindowsApps\AlexBoudon.EzReader_1.1.0.0_x64__8wekyb3d8bbwe\EzReader.exe";
        assert_eq!(classify("windows", store, false, false), Channel::Store);
        assert_eq!(
            classify("windows", r"C:\Users\a\AppData\Local\EzReader\ezreader.exe", true, false),
            Channel::Installer
        );
        assert_eq!(classify("windows", r"C:\Users\a\Downloads\ezreader-portable.exe", false, false), Channel::Other);
        assert_eq!(classify("macos", "/Applications/EzReader.app/Contents/MacOS/ezreader", false, false), Channel::Dmg);
        assert_eq!(classify("linux", "/usr/bin/ezreader", false, false), Channel::Deb);
        assert_eq!(classify("linux", "/home/a/bin/ezreader", false, false), Channel::Other);
        assert_eq!(classify("linux", "/tmp/.mount_x/usr/bin/ezreader", false, true), Channel::AppImage);
        assert_eq!(classify("linux", "/app/bin/ezreader", false, false), Channel::Other);
    }

    #[test]
    fn downloads_must_match_their_checksum() {
        let sha_abc = "sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(digest_matches(&b"abc"[..], Some(sha_abc)));
        assert!(!digest_matches(&b"abd"[..], Some(sha_abc)));
        assert!(!digest_matches(&b"abc"[..], None));
        assert!(!digest_matches(&b"abc"[..], Some("md5:900150983cd24fb0d6963f7d28e17f72")));
    }

    #[test]
    fn release_json_parses() {
        let json = r#"{"tag_name":"v1.1.0","assets":[{"name":"a.exe","browser_download_url":"https://x/a.exe","digest":"sha256:00"}],"other":1}"#;
        let r: Release = serde_json::from_str(json).unwrap();
        assert_eq!(r.tag_name, "v1.1.0");
        assert_eq!(r.assets[0].digest.as_deref(), Some("sha256:00"));
    }

    #[test]
    fn curl_only_speaks_https() {
        let cmd = curl_get("1.2.3", 15);
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        for pair in [["--proto", "=https"], ["--proto-redir", "=https"], ["--max-time", "15"], ["-A", "EzReader/1.2.3"]]
        {
            assert!(args.windows(2).any(|w| w == pair), "{pair:?} missing from {args:?}");
        }
        assert!(args.contains(&"--tlsv1.2".to_string()));
    }

    #[test]
    fn a_slow_download_may_take_hours_but_a_stuck_one_stops() {
        let cmd = curl_download("1.2.3");
        let args: Vec<String> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        for pair in [["--max-time", "28800"], ["--speed-limit", "1000"], ["--speed-time", "120"]] {
            assert!(args.windows(2).any(|w| w == pair), "{pair:?} missing from {args:?}");
        }
    }

    #[test]
    fn a_failed_download_leaves_no_file() {
        let dest = std::env::temp_dir().join(format!("ezreader-update-test-{}", std::process::id()));
        std::fs::write(&dest, b"stale").unwrap();
        let mut a = asset("EzReader.exe");
        a.browser_download_url = "http://127.0.0.1:1/EzReader.exe".into();
        assert!(download(&a, &dest, "1.0.0").is_err());
        assert!(!dest.exists());
    }

    #[test]
    fn a_test_build_has_no_release_file() {
        assert!(current_exe().is_some());
        assert_eq!(asset_name(detect_channel()).is_some(), cfg!(target_os = "macos"));
    }

    #[test]
    fn only_quiet_channels_update_on_their_own() {
        for c in [Channel::Installer, Channel::AppImage, Channel::Dmg, Channel::Store] {
            assert!(installs_silently(c), "{c:?}");
        }
        #[cfg(not(target_os = "windows"))]
        assert_eq!(stage(Channel::Store, "1.0.0"), Ok(None));
        for c in [Channel::Deb, Channel::Other] {
            assert!(!installs_silently(c), "{c:?}");
            assert_eq!(stage(c, "1.0.0"), Ok(None));
        }
    }

    #[test]
    fn the_silent_installer_shows_nothing_and_keeps_settings() {
        assert_eq!(SILENT_INSTALLER_ARGS, ["/S", "/UPDATE"]);
        assert!(INSTALLER_ARGS.contains(&"/UPDATE"));
    }

    #[test]
    fn an_update_waits_for_exit_and_runs_once() {
        let state = PendingUpdate::default();
        assert!(!state.is_ready());
        state.set(Pending::Installer("ezreader.exe".into()));
        assert!(state.is_ready());
        assert_eq!(state.take(), Some(Pending::Installer("ezreader.exe".into())));
        assert_eq!(state.take(), None);
    }

    #[test]
    fn a_bundle_on_the_disk_image_is_left_alone() {
        assert!(bundle_is_replaceable(Path::new("/Applications/EzReader.app")));
        assert!(bundle_is_replaceable(Path::new("/Users/a/Applications/EzReader.app")));
        assert!(!bundle_is_replaceable(Path::new("/Volumes/EzReader/EzReader.app")));
        assert!(!bundle_is_replaceable(Path::new("/private/var/folders/x/AppTranslocation/1/d/EzReader.app")));
    }

    #[test]
    fn an_appimage_is_found_only_from_inside_its_mount() {
        let dir = std::env::temp_dir().join(format!("ezreader-appimage-{}", std::process::id()));
        let (mount, elsewhere) = (dir.join("mount"), dir.join("elsewhere"));
        std::fs::create_dir_all(&mount).unwrap();
        std::fs::create_dir_all(&elsewhere).unwrap();
        let file = dir.join("ezreader.AppImage");
        std::fs::write(&file, b"image").unwrap();
        let exe = |root: &Path| root.canonicalize().unwrap().join("usr/bin/ezreader");
        assert_eq!(appimage_of(&exe(&mount), &file, &mount), Some(file.canonicalize().unwrap()));
        assert_eq!(appimage_of(&exe(&elsewhere), &file, &mount), None);
        assert_eq!(appimage_of(&exe(&mount), &dir.join("gone.AppImage"), &mount), None);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_new_version_takes_the_place_of_the_old_file() {
        let dir = std::env::temp_dir().join(format!("ezreader-swap-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (file, new) = (dir.join("ezreader.AppImage"), dir.join("ezreader.AppImage.new"));
        std::fs::write(&file, b"old").unwrap();
        std::fs::write(&new, b"new").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        put_in_place(&new, &file).unwrap();
        assert_eq!(std::fs::read(&file).unwrap(), b"new");
        assert!(!new.exists());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o755);
        }
        std::fs::write(&new, b"newer").unwrap();
        assert!(put_in_place(&new, &dir.join("gone")).is_err());
        assert!(!new.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn the_new_version_starts_once_the_old_one_is_gone() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("ezreader-restart-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let (program, started) = (dir.join("program"), dir.join("started"));
        std::fs::write(&program, format!("#!/bin/sh\ntouch '{}'\n", started.display())).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut old = Command::new("sleep").arg("1").spawn().unwrap();
        start_after(&program, old.id()).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(400));
        assert!(!started.exists());
        old.wait().unwrap();
        for _ in 0..50 {
            if started.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }
        assert!(started.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn suffix_is_appended_to_the_whole_name() {
        assert_eq!(with_suffix(Path::new("dir/EzReader.exe"), ".old"), PathBuf::from("dir/EzReader.exe.old"));
    }

    #[test]
    fn a_failed_download_leaves_nothing_behind() {
        let dest = std::env::temp_dir().join(format!("ezreader-update-{}-failed.bin", std::process::id()));
        std::fs::write(&dest, b"stale").unwrap();
        let source = std::env::temp_dir().join(format!("ezreader-update-{}-source.bin", std::process::id()));
        std::fs::write(&source, b"new build").unwrap();
        let local = Asset {
            name: "x".into(),
            browser_download_url: url::Url::from_file_path(&source).unwrap().to_string(),
            digest: None,
        };
        let err = download(&local, &dest, "1.0.0").unwrap_err();
        assert!(err.starts_with("download failed"), "{err}");
        assert!(!dest.exists());
        let _ = std::fs::remove_file(source);
    }

    #[test]
    fn only_some_channels_stage_an_update_in_the_background() {
        assert!(installs_silently(Channel::Installer));
        assert!(installs_silently(Channel::Dmg));
        assert!(installs_silently(Channel::Store));
        assert!(!installs_silently(Channel::Deb));
        assert!(!installs_silently(Channel::Other));
        assert_eq!(stage(Channel::Deb, "1.0.0"), Ok(None));
        assert_eq!(stage(Channel::Other, "1.0.0"), Ok(None));
        #[cfg(not(target_os = "windows"))]
        assert_eq!(stage(Channel::Store, "1.0.0"), Ok(None));
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    #[test]
    fn updates_that_belong_to_other_systems_do_nothing_here() {
        assert_eq!(apply(Pending::Store, true), Ok(()));
        assert_eq!(apply(Pending::Dmg(PathBuf::from("/nowhere/EzReader.dmg")), true), Ok(()));
        let err = apply(Pending::Installer(PathBuf::from("/nowhere/setup.exe")), false).unwrap_err();
        assert!(err.starts_with("could not start the installer"), "{err}");
    }
}
