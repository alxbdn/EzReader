use std::path::{Path, PathBuf};

fn main() {
    let manifest_dir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let tauri_conf = manifest_dir.join("../tauri.conf.json");
    println!("cargo:rerun-if-changed={}", tauri_conf.display());
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows") {
        return;
    }
    let version = app_version(&tauri_conf).unwrap_or_else(|| std::env::var("CARGO_PKG_VERSION").unwrap());
    let script = helper_resources(&version, &manifest_dir.join("../icons/icon.ico"));
    let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("voice.rc");
    std::fs::write(&out, script).unwrap();
    embed_resource::compile_for(&out, ["ezreader-voice"], embed_resource::NONE).manifest_optional().unwrap();
}

fn app_version(tauri_conf: &Path) -> Option<String> {
    let text = std::fs::read_to_string(tauri_conf).ok()?;
    let start = text.find("\"version\"")?;
    let rest = &text[start + "\"version\"".len()..];
    let open = rest.find('"')? + 1;
    let close = rest[open..].find('"')? + open;
    Some(rest[open..close].to_string())
}

fn numeric(version: &str) -> String {
    let mut parts: Vec<u16> = version.split(['.', '-', '+']).take(4).map(|p| p.parse().unwrap_or(0)).collect();
    parts.resize(4, 0);
    parts.iter().map(u16::to_string).collect::<Vec<_>>().join(",")
}

fn rc_path(path: &Path) -> String {
    path.display().to_string().replace('\\', "\\\\")
}

fn helper_resources(version: &str, icon: &Path) -> String {
    let numbers = numeric(version);
    format!(
        r#"1 ICON "{icon}"

1 VERSIONINFO
FILEVERSION {numbers}
PRODUCTVERSION {numbers}
FILEFLAGSMASK 0x3F
FILEFLAGS 0
FILEOS 0x40004
FILETYPE 0x1
FILESUBTYPE 0x0
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "040904B0"
    BEGIN
      VALUE "CompanyName", "alxbdn"
      VALUE "FileDescription", "EzReader Read Aloud"
      VALUE "FileVersion", "{version}"
      VALUE "InternalName", "ezreader-voice"
      VALUE "LegalCopyright", "Copyright (c) 2026 alxbdn. MIT License."
      VALUE "OriginalFilename", "ezreader-voice.exe"
      VALUE "ProductName", "EzReader"
      VALUE "ProductVersion", "{version}"
      VALUE "Comments", "Open source: https://github.com/alxbdn/EzReader"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x0409, 1200
  END
END
"#,
        icon = rc_path(icon),
    )
}
