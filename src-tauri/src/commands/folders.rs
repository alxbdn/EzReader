use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

use crate::error::CmdResult;
use crate::folders::{Entry, Folders, SavedFolder};
use crate::grants::RequestedPath;

pub fn store_for(app: &AppHandle) -> tauri::Result<Folders> {
    let chosen = std::env::var_os("EZREADER_FOLDERS_FILE").filter(|_| cfg!(debug_assertions));
    let file = match chosen {
        Some(file) => file.into(),
        None => app.path().app_local_data_dir()?.join("folders.json"),
    };
    Ok(Folders::load(file))
}

fn announce(app: &AppHandle) {
    let _ = app.emit("folders-changed", app.state::<Folders>().saved());
}

fn add(app: &AppHandle, path: &str) -> CmdResult<Option<SavedFolder>> {
    let added = app.state::<Folders>().add(path)?;
    if added.is_some() {
        announce(app);
    }
    Ok(added)
}

#[tauri::command(async)]
pub fn saved_folders(app: AppHandle) -> Vec<SavedFolder> {
    app.state::<Folders>().saved()
}

#[tauri::command(async)]
pub fn pick_folder(app: AppHandle) -> CmdResult<Option<SavedFolder>> {
    let Some(picked) = app.dialog().file().blocking_pick_folder() else { return Ok(None) };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    add(&app, &path.to_string_lossy())
}

fn opened_folder(path: &RequestedPath) -> CmdResult<String> {
    Ok(path.opened()?.to_string_lossy().into_owned())
}

#[tauri::command(async)]
pub fn save_folder(app: AppHandle, path: RequestedPath) -> CmdResult<Option<SavedFolder>> {
    add(&app, &opened_folder(&path)?)
}

#[tauri::command(async)]
pub fn forget_folder(app: AppHandle, path: String) -> CmdResult<()> {
    app.state::<Folders>().forget(&path)?;
    announce(&app);
    Ok(())
}

#[tauri::command(async)]
pub fn list_folder(app: AppHandle, path: String) -> CmdResult<Vec<Entry>> {
    app.state::<Folders>().list(&path)
}

#[tauri::command(async)]
pub fn open_folder_file(app: AppHandle, path: String) -> CmdResult<()> {
    app.state::<Folders>().check_file(&path)?;
    if path.to_ascii_lowercase().ends_with(".pdf") {
        crate::allow_viewing(&app, &path);
    } else {
        crate::allow_reading(&app, &path);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, not_granted, requested};

    #[test]
    fn only_a_folder_that_was_opened_can_be_saved() {
        let folder = not_granted("opened-folder");
        assert_refused("save a folder", opened_folder(&requested(&folder)));
        crate::grants::allow_file(&folder.to_string_lossy());
        assert_eq!(opened_folder(&requested(&folder)).unwrap(), folder.to_string_lossy());
    }
}
