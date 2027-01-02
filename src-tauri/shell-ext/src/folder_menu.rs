use crate::{module, Alive};
use std::ffi::OsString;
use std::os::windows::ffi::OsStringExt;
use std::path::PathBuf;
use windows::core::{implement, Ref, Result, BOOL, GUID, HSTRING, PWSTR};
use windows::Win32::Foundation::{ERROR_FILE_NOT_FOUND, E_NOTIMPL, HMODULE};
use windows::Win32::System::Com::{CoTaskMemFree, IBindCtx};
use windows::Win32::System::LibraryLoader::GetModuleFileNameW;
use windows::Win32::UI::Shell::{
    IEnumExplorerCommand, IExplorerCommand, IExplorerCommand_Impl, IShellItemArray, SHStrDupW, ECF_DEFAULT,
    ECS_ENABLED, SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::LoadStringW;

const TITLE: u32 = 101;

#[implement(IExplorerCommand)]
pub struct FolderMenu {
    _alive: Alive,
}

impl FolderMenu {
    pub fn new() -> Self {
        FolderMenu { _alive: Alive::new() }
    }
}

fn title() -> String {
    let mut text = [0u16; 128];
    let length = unsafe { LoadStringW(Some(module()), TITLE, PWSTR(text.as_mut_ptr()), text.len() as i32) };
    match usize::try_from(length) {
        Ok(length) if length > 0 => String::from_utf16_lossy(&text[..length]),
        _ => "Open with EzReader".into(),
    }
}

fn app() -> Result<PathBuf> {
    let mut path = vec![0u16; 1024];
    let length = unsafe { GetModuleFileNameW(Some(HMODULE(module().0)), &mut path) } as usize;
    PathBuf::from(OsString::from_wide(&path[..length]))
        .parent()
        .map(|dir| dir.join("EzReader.exe"))
        .filter(|exe| exe.is_file())
        .ok_or_else(|| ERROR_FILE_NOT_FOUND.to_hresult().into())
}

fn folders(items: &IShellItemArray) -> Result<Vec<PathBuf>> {
    let mut found = Vec::new();
    for i in 0..unsafe { items.GetCount()? } {
        let Ok(name) = (unsafe { items.GetItemAt(i)?.GetDisplayName(SIGDN_FILESYSPATH) }) else { continue };
        let path = PathBuf::from(OsString::from_wide(unsafe { name.as_wide() }));
        unsafe { CoTaskMemFree(Some(name.0 as *const _)) };
        if path.is_dir() {
            found.push(path);
        }
    }
    Ok(found)
}

impl IExplorerCommand_Impl for FolderMenu_Impl {
    fn GetTitle(&self, _items: Ref<IShellItemArray>) -> Result<PWSTR> {
        unsafe { SHStrDupW(&HSTRING::from(title())) }
    }

    fn GetIcon(&self, _items: Ref<IShellItemArray>) -> Result<PWSTR> {
        unsafe { SHStrDupW(&HSTRING::from(app()?.as_os_str())) }
    }

    fn GetToolTip(&self, _items: Ref<IShellItemArray>) -> Result<PWSTR> {
        Err(E_NOTIMPL.into())
    }

    fn GetCanonicalName(&self) -> Result<GUID> {
        Err(E_NOTIMPL.into())
    }

    fn GetState(&self, _items: Ref<IShellItemArray>, _may_be_slow: BOOL) -> Result<u32> {
        Ok(ECS_ENABLED.0 as u32)
    }

    fn Invoke(&self, items: Ref<IShellItemArray>, _context: Ref<IBindCtx>) -> Result<()> {
        let Some(items) = items.as_ref() else { return Ok(()) };
        let folders = folders(items)?;
        if !folders.is_empty() {
            std::process::Command::new(app()?).args(folders).spawn()?;
        }
        Ok(())
    }

    fn GetFlags(&self) -> Result<u32> {
        Ok(ECF_DEFAULT.0 as u32)
    }

    fn EnumSubCommands(&self) -> Result<IEnumExplorerCommand> {
        Err(E_NOTIMPL.into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::UI::Shell::{IShellItem, SHCreateItemFromParsingName, SHCreateShellItemArrayFromShellItem};

    fn selected(path: &std::path::Path) -> IShellItemArray {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let item: IShellItem = SHCreateItemFromParsingName(&HSTRING::from(path), None).unwrap();
            SHCreateShellItemArrayFromShellItem(&item).unwrap()
        }
    }

    #[test]
    fn has_a_title_in_every_language_of_the_app() {
        let texts = include_str!("../resources/menu.rc");
        assert_eq!(texts.matches("LANGUAGE ").count(), 21);
        assert_eq!(texts.matches("EzReader").count(), 21);
        let command: IExplorerCommand = FolderMenu::new().into();
        let title = unsafe { command.GetTitle(None).unwrap() };
        assert!(unsafe { title.to_string().unwrap() }.contains("EzReader"));
        unsafe { CoTaskMemFree(Some(title.0 as *const _)) };
    }

    #[test]
    fn takes_the_folders_of_the_selection_and_no_file() {
        let folder = std::env::temp_dir().canonicalize().unwrap();
        let folder = PathBuf::from(folder.to_str().unwrap().trim_start_matches(r"\\?\"));
        assert_eq!(folders(&selected(&folder)).unwrap(), [folder]);
        assert!(folders(&selected(&std::env::current_exe().unwrap())).unwrap().is_empty());
    }

    #[test]
    fn needs_the_app_beside_the_add_in() {
        let command: IExplorerCommand = FolderMenu::new().into();
        assert!(unsafe { command.GetIcon(None) }.is_err());
        assert!(unsafe { command.Invoke(&selected(&std::env::temp_dir()), None) }.is_err());
        assert!(unsafe { command.Invoke(None, None) }.is_ok());
    }
}
