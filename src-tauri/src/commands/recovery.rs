use std::path::Path;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Manager};

use crate::error::CmdResult;
use crate::recovery::{LeftBehind, NewCopy, RecoveryStore};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoredCopy {
    file_path: String,
    name: String,
    save_path: Option<String>,
    source_unchanged: bool,
    state: Value,
}

pub fn store_for(app: &AppHandle) -> tauri::Result<RecoveryStore> {
    let chosen = std::env::var_os("EZREADER_RECOVERY_DIR").filter(|_| cfg!(debug_assertions));
    let root = match chosen {
        Some(dir) => dir.into(),
        None => app.path().app_local_data_dir()?.join("recovery"),
    };
    Ok(RecoveryStore::new(root))
}

#[tauri::command(async)]
pub fn save_recovery(
    app: AppHandle,
    key: String,
    base: Option<String>,
    name: String,
    save_path: Option<String>,
    state: Value,
) -> CmdResult<()> {
    crate::grants::check_all(base.iter().chain(save_path.iter()))?;
    let copy = NewCopy { base: base.as_deref().map(Path::new), name, save_path, state };
    app.state::<RecoveryStore>().save(&key, copy)
}

#[tauri::command(async)]
pub fn clear_recovery(app: AppHandle, key: String) -> CmdResult<()> {
    app.state::<RecoveryStore>().clear(&key)
}

#[tauri::command(async)]
pub fn list_recoveries(app: AppHandle) -> Vec<LeftBehind> {
    app.state::<RecoveryStore>().left_behind()
}

#[tauri::command(async)]
pub fn restore_recovery(app: AppHandle, id: String) -> CmdResult<RestoredCopy> {
    let copy = app.state::<RecoveryStore>().read(&id)?;
    let out = super::window::new_document_dir()?.join(super::window::safe_file_name(&copy.name));
    crate::recovery::copy_contents(&copy.pdf, &out)?;
    let file_path = out.to_string_lossy().into_owned();
    crate::allow_viewing(&app, &file_path);
    if let Some(path) = copy.save_path.as_deref().filter(|_| copy.source_unchanged) {
        crate::allow_viewing(&app, path);
    }
    Ok(RestoredCopy {
        file_path,
        name: copy.name,
        save_path: copy.save_path,
        source_unchanged: copy.source_unchanged,
        state: copy.state,
    })
}

#[tauri::command(async)]
pub fn discard_recovery(app: AppHandle, id: String) -> CmdResult<()> {
    app.state::<RecoveryStore>().discard(&id)
}
