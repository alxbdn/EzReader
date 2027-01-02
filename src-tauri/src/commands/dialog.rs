use crate::error::CmdResult;
use std::path::Path;
use tauri::{AppHandle, Wry};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, FilePath};

fn filepath_to_string(p: FilePath) -> String {
    match p {
        FilePath::Path(pb) => pb.to_string_lossy().into_owned(),
        FilePath::Url(u) => u.to_string(),
    }
}

#[tauri::command(async)]
pub fn open_pages_dialog(app: AppHandle) -> CmdResult<Vec<String>> {
    let mut all = vec!["pdf"];
    all.extend(IMAGE_EXTENSIONS);
    let result = app
        .dialog()
        .file()
        .add_filter("PDF and pictures", &all)
        .add_filter("PDF Files", &["pdf"])
        .add_filter("Images", &IMAGE_EXTENSIONS)
        .blocking_pick_files();
    let picked: Vec<String> = result.unwrap_or_default().into_iter().map(filepath_to_string).collect();
    for path in &picked {
        if path.to_ascii_lowercase().ends_with(".pdf") {
            crate::allow_viewing(&app, path);
        } else {
            crate::grants::allow_file(path);
        }
    }
    Ok(picked)
}

fn readable_files(app: &AppHandle) -> FileDialogBuilder<Wry> {
    let mut all = vec!["pdf"];
    all.extend(BOOK_EXTENSIONS);
    all.extend(readable_images());
    all.extend(CODE_EXTENSIONS);
    app.dialog()
        .file()
        .add_filter("PDF, books, pictures and code", &all)
        .add_filter("PDF Files", &["pdf"])
        .add_filter("Books and comics", &BOOK_EXTENSIONS)
        .add_filter("Images", &readable_images())
        .add_filter("Code", &CODE_EXTENSIONS)
        .add_filter("All files", &["*"])
}

#[tauri::command(async)]
pub fn open_document_dialog(app: AppHandle) -> CmdResult<Option<String>> {
    let result = readable_files(&app).blocking_pick_file();

    let picked = result.map(filepath_to_string);
    if let Some(path) = &picked {
        crate::allow_viewing(&app, path);
    }
    Ok(picked)
}

#[tauri::command(async)]
pub fn open_documents_dialog(app: AppHandle) -> CmdResult<Vec<String>> {
    let result = readable_files(&app).blocking_pick_files();
    let picked: Vec<String> = result.unwrap_or_default().into_iter().map(filepath_to_string).collect();
    for path in &picked {
        crate::allow_viewing(&app, path);
    }
    Ok(picked)
}

pub const BOOK_EXTENSIONS: [&str; 7] = ["epub", "cbz", "txt", "html", "htm", "md", "markdown"];

#[rustfmt::skip]
pub const CODE_EXTENSIONS: [&str; 74] = [
    "sh", "bash", "zsh", "c", "h", "cpp", "cc", "cxx", "hpp", "hh", "hxx", "cs", "css", "dart", "diff", "patch",
    "go", "toml", "ini", "cfg", "conf", "env", "properties", "editorconfig", "java", "js", "mjs", "cjs", "jsx",
    "json", "jsonc", "json5", "ipynb", "kt", "kts", "lua", "mk", "php", "ps1", "psm1", "psd1", "py", "pyw",
    "pyi", "r", "rb", "rs", "scss", "less", "sql", "swift", "ts", "mts", "cts", "tsx", "xml", "xsd", "xsl",
    "vue", "svelte", "csproj", "yaml", "yml", "log", "csv", "tsv", "lock", "bat", "cmd", "rst", "tex",
    "gitignore", "gitattributes", "dockerignore",
];

pub const IMAGE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "webp", "gif", "bmp"];

fn readable_images() -> Vec<&'static str> {
    [&IMAGE_EXTENSIONS[..], &["svg"]].concat()
}

#[tauri::command(async)]
pub fn open_image_dialog(app: AppHandle) -> CmdResult<Option<String>> {
    let result = app.dialog().file().add_filter("Images", &IMAGE_EXTENSIONS).blocking_pick_file();
    let picked = result.map(filepath_to_string);
    if let Some(path) = &picked {
        crate::grants::allow_file(path);
    }
    Ok(picked)
}

pub const STAMP_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "svg"];

#[tauri::command(async)]
pub fn open_stamp_dialog(app: AppHandle) -> CmdResult<Option<String>> {
    let result = app.dialog().file().add_filter("Images", &STAMP_EXTENSIONS).blocking_pick_file();
    let picked = result.map(filepath_to_string);
    if let Some(path) = &picked {
        crate::grants::allow_file(path);
    }
    Ok(picked)
}

#[tauri::command(async)]
pub fn open_images_dialog(app: AppHandle) -> CmdResult<Vec<String>> {
    let result = app.dialog().file().add_filter("Images", &IMAGE_EXTENSIONS).blocking_pick_files();
    let picked: Vec<String> = result.unwrap_or_default().into_iter().map(filepath_to_string).collect();
    for path in &picked {
        crate::grants::allow_file(path);
    }
    Ok(picked)
}

#[tauri::command(async)]
pub fn save_pdf_dialog(app: AppHandle, current_path: String) -> CmdResult<Option<String>> {
    let default_name =
        Path::new(&current_path).file_name().and_then(|n| n.to_str()).unwrap_or("output.pdf").to_string();

    let result =
        app.dialog().file().add_filter("PDF Files", &["pdf"]).set_file_name(&default_name).blocking_save_file();

    let picked = result.map(filepath_to_string);
    if let Some(path) = &picked {
        crate::grants::allow_file(path);
    }
    Ok(picked)
}

#[tauri::command(async)]
pub fn pick_directory_dialog(app: AppHandle) -> CmdResult<Option<String>> {
    let result = app.dialog().file().blocking_pick_folder();
    let picked = result.map(filepath_to_string);
    if let Some(path) = &picked {
        crate::grants::allow_dir(path);
    }
    Ok(picked)
}
