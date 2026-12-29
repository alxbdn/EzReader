use crate::error::CmdResult;

const PRINT_DPI: i64 = 200;
const MIN_SCALE_PERCENT: u32 = 10;
const MAX_SCALE_PERCENT: u32 = 200;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrinterList {
    pub printers: Vec<String>,
    pub default_printer: String,
}

#[tauri::command]
pub fn list_printers() -> CmdResult<PrinterList> {
    #[cfg(target_os = "windows")]
    {
        list_printers_impl().map_err(crate::error::PdfError::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        list_printers_linux().map_err(crate::error::PdfError::from)
    }
}

#[cfg(not(target_os = "windows"))]
fn parse_lpstat_printers(stdout: &str) -> Vec<String> {
    stdout
        .lines()
        .filter(|line| line.contains(" accepting requests"))
        .filter_map(|line| line.split_whitespace().next())
        .map(str::to_string)
        .collect()
}

#[cfg(not(target_os = "windows"))]
fn parse_lpstat_default(stdout: &str) -> Option<String> {
    stdout
        .lines()
        .find_map(|line| line.split_once("system default destination:").map(|(_, rest)| rest.trim()))
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(not(target_os = "windows"))]
fn list_printers_linux() -> Result<PrinterList, String> {
    let Ok(out) = std::process::Command::new("lpstat").env("LC_ALL", "C").arg("-a").output() else {
        return Ok(PrinterList { printers: vec![], default_printer: String::new() });
    };
    if !out.status.success() {
        return Ok(PrinterList { printers: vec![], default_printer: String::new() });
    }
    let printers = parse_lpstat_printers(&String::from_utf8_lossy(&out.stdout));
    let default_printer = std::process::Command::new("lpstat")
        .env("LC_ALL", "C")
        .arg("-d")
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| parse_lpstat_default(&String::from_utf8_lossy(&o.stdout)))
        .filter(|d| printers.iter().any(|p| p == d))
        .or_else(|| printers.first().cloned())
        .unwrap_or_default();

    Ok(PrinterList { printers, default_printer })
}

#[cfg(target_os = "windows")]
fn get_default_printer_name() -> Result<String, String> {
    use winapi::um::winspool::GetDefaultPrinterW;

    let mut size = 256u32;
    let mut name_buf = vec![0u16; size as usize];
    let ok = unsafe { GetDefaultPrinterW(name_buf.as_mut_ptr(), &mut size) };
    if ok == 0 {
        return Err("No default printer found".to_string());
    }
    Ok(String::from_utf16_lossy(&name_buf[..size as usize]).trim_end_matches('\0').to_string())
}

#[cfg(target_os = "windows")]
fn list_printers_impl() -> Result<PrinterList, String> {
    use std::ptr;
    use winapi::um::winspool::EnumPrintersW;

    const PRINTER_ENUM_LOCAL: u32 = 0x2;
    const PRINTER_ENUM_CONNECTIONS: u32 = 0x4;
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;

    let mut needed: u32 = 0;
    let mut returned: u32 = 0;
    unsafe {
        EnumPrintersW(flags, ptr::null_mut(), 2, ptr::null_mut(), 0, &mut needed, &mut returned);
    }

    if needed == 0 {
        let default = get_default_printer_name().unwrap_or_default();
        return Ok(PrinterList { printers: vec![], default_printer: default });
    }

    let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
    let ok = unsafe {
        EnumPrintersW(flags, ptr::null_mut(), 2, buf.as_mut_ptr().cast::<u8>(), needed, &mut needed, &mut returned)
    };
    if ok == 0 {
        let default = get_default_printer_name().unwrap_or_default();
        return Ok(PrinterList { printers: vec![], default_printer: default });
    }

    #[repr(C)]
    #[allow(non_snake_case)]
    struct PrinterInfo2W {
        pServerName: *mut u16,
        pPrinterName: *mut u16,
        pShareName: *mut u16,
        pPortName: *mut u16,
        pDriverName: *mut u16,
        pComment: *mut u16,
        pLocation: *mut u16,
        pDevMode: *mut u8,
        pSepFile: *mut u16,
        pPrintProcessor: *mut u16,
        pDatatype: *mut u16,
        pParameters: *mut u16,
        pSecurityDescriptor: *mut u8,
        Attributes: u32,
        Priority: u32,
        DefaultPriority: u32,
        StartTime: u32,
        UntilTime: u32,
        Status: u32,
        cJobs: u32,
        AveragePPM: u32,
    }

    let info_ptr = buf.as_ptr() as *const PrinterInfo2W;
    let mut printers = Vec::with_capacity(returned as usize);
    for i in 0..returned as isize {
        let info = unsafe { &*info_ptr.offset(i) };
        if !info.pPrinterName.is_null() {
            let name_len = unsafe {
                let mut len = 0;
                while *info.pPrinterName.add(len) != 0 {
                    len += 1;
                }
                len
            };
            let name_slice = unsafe { std::slice::from_raw_parts(info.pPrinterName, name_len) };
            printers.push(String::from_utf16_lossy(name_slice));
        }
    }

    let default = get_default_printer_name().unwrap_or_default();
    Ok(PrinterList { printers, default_printer: default })
}

#[tauri::command(async)]
pub fn print_pages(
    pages_b64: Vec<String>,
    printer_name: Option<String>,
    copies: Option<u32>,
    orientation: Option<String>,
    scale_percent: Option<u32>,
) -> CmdResult<()> {
    #[cfg(target_os = "windows")]
    {
        print_pages_impl(pages_b64, printer_name, copies, orientation, scale_percent)
            .map_err(crate::error::PdfError::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        print_pages_linux(pages_b64, printer_name, copies, orientation, scale_percent)
            .map_err(crate::error::PdfError::from)
    }
}

#[cfg(not(target_os = "windows"))]
fn print_pages_linux(
    pages_b64: Vec<String>,
    printer_name: Option<String>,
    copies: Option<u32>,
    orientation: Option<String>,
    scale_percent: Option<u32>,
) -> Result<(), String> {
    use base64::Engine;

    if pages_b64.is_empty() {
        return Err("No pages to print".into());
    }

    let mut decoded_pages = Vec::with_capacity(pages_b64.len());
    for page_b64 in &pages_b64 {
        let trimmed = page_b64.split_once(',').map_or(page_b64.as_str(), |(_, d)| d).trim();
        let bytes = base64::engine::general_purpose::STANDARD.decode(trimmed).map_err(|e| format!("base64: {e}"))?;
        decoded_pages.push((format!("page {}", decoded_pages.len() + 1), bytes));
    }

    struct TempCleanup(std::path::PathBuf);
    impl Drop for TempCleanup {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
    let temp_path = std::env::temp_dir().join(format!("ezreader-{}-print-{nanos}.pdf", crate::tempfiles::tag()));
    let _cleanup = TempCleanup(temp_path.clone());
    let temp_path_str = temp_path.to_string_lossy().into_owned();

    match scale_percent {
        Some(percent) => {
            crate::pdf::document::image_bytes_to_sized_pdf(&decoded_pages, &temp_path_str, |w, h| {
                scaled_points(w, h, percent)
            })?;
        }
        None => crate::pdf::document::image_bytes_to_pdf(&decoded_pages, &temp_path_str)?,
    }

    let args = lp_args(&temp_path_str, printer_name.as_deref(), copies, orientation.as_deref(), scale_percent);

    let out = std::process::Command::new("lp").args(&args).output().map_err(|e| format!("failed to run lp: {e}"))?;
    drop(_cleanup);

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { "lp failed".to_string() } else { stderr });
    }

    Ok(())
}

#[cfg(any(not(target_os = "windows"), test))]
fn lp_args(
    file: &str,
    printer_name: Option<&str>,
    copies: Option<u32>,
    orientation: Option<&str>,
    scale_percent: Option<u32>,
) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    if let Some(name) = printer_name.map(str::trim).filter(|n| !n.is_empty()) {
        args.push("-d".to_string());
        args.push(name.to_string());
    }
    let num_copies = copies.unwrap_or(1).clamp(1, 999);
    args.push("-n".to_string());
    args.push(num_copies.to_string());

    args.push("-o".to_string());
    args.push(if orientation == Some("landscape") {
        "orientation-requested=4".to_string()
    } else {
        "orientation-requested=3".to_string()
    });

    args.push("-o".to_string());
    args.push(if scale_percent.is_some() { "print-scaling=none".to_string() } else { "fit-to-page".to_string() });

    args.push(file.to_string());
    args
}

#[cfg(any(not(target_os = "windows"), test))]
fn scaled_points(img_w: u32, img_h: u32, percent: u32) -> (f64, f64) {
    let points = |px: u32| f64::from(px) * 72.0 / PRINT_DPI as f64 * f64::from(clamp_percent(percent)) / 100.0;
    (points(img_w), points(img_h))
}

fn clamp_percent(percent: u32) -> u32 {
    percent.clamp(MIN_SCALE_PERCENT, MAX_SCALE_PERCENT)
}

#[cfg(target_os = "windows")]
fn print_pages_impl(
    pages_b64: Vec<String>,
    printer_name: Option<String>,
    copies: Option<u32>,
    orientation: Option<String>,
    scale_percent: Option<u32>,
) -> Result<(), String> {
    use base64::Engine;
    use std::ptr;
    use winapi::shared::windef::HDC;
    use winapi::um::wingdi::{
        CreateDCW, DeleteDC, GetDeviceCaps, StretchDIBits, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DOCINFOW,
        HORZRES, LOGPIXELSX, LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX, PHYSICALOFFSETY, PHYSICALWIDTH, SRCCOPY,
        VERTRES,
    };

    let printer_wide: Vec<u16> = match &printer_name {
        Some(name) => {
            let mut v: Vec<u16> = name.encode_utf16().collect();
            v.push(0);
            v
        }
        None => {
            let name = get_default_printer_name()?;
            let mut v: Vec<u16> = name.encode_utf16().collect();
            v.push(0);
            v
        }
    };

    let devmode_buf = orientation.as_deref().and_then(|o| printer_devmode(&printer_wide, o == "landscape"));
    let devmode_ptr = devmode_buf.as_ref().map_or(ptr::null(), |b| b.as_ptr() as *const winapi::um::wingdi::DEVMODEW);

    let hdc: HDC = unsafe { CreateDCW(ptr::null(), printer_wide.as_ptr(), ptr::null(), devmode_ptr) };

    if hdc.is_null() {
        return Err("Failed to create printer DC".to_string());
    }

    let caps = |index| unsafe { GetDeviceCaps(hdc, index) };
    let sheet = Sheet {
        printable: (caps(HORZRES), caps(VERTRES)),
        paper: (caps(PHYSICALWIDTH), caps(PHYSICALHEIGHT)),
        margin: (caps(PHYSICALOFFSETX), caps(PHYSICALOFFSETY)),
        dpi: (caps(LOGPIXELSX), caps(LOGPIXELSY)),
    };

    let doc_name: Vec<u16> = "PDF Document\0".encode_utf16().collect();
    let doc_info = DOCINFOW {
        cbSize: std::mem::size_of::<DOCINFOW>() as i32,
        lpszDocName: doc_name.as_ptr(),
        lpszOutput: ptr::null(),
        lpszDatatype: ptr::null(),
        fwType: 0,
    };
    let job = unsafe { winapi::um::wingdi::StartDocW(hdc, &doc_info) };
    if job <= 0 {
        unsafe { DeleteDC(hdc) };
        return Err("StartDocW failed".to_string());
    }

    let num_copies = copies.unwrap_or(1).clamp(1, 999);

    for _ in 0..num_copies {
        for page_b64 in &pages_b64 {
            let jpeg_bytes = base64::engine::general_purpose::STANDARD
                .decode(page_b64.trim())
                .map_err(|e| format!("base64: {e}"))?;

            let img = image::load_from_memory(&jpeg_bytes).map_err(|e| format!("image decode: {e}"))?.into_rgb8();
            let (img_w, img_h) = img.dimensions();
            let rgb = img.as_raw();

            let row_stride = (img_w as usize * 3 + 3) & !3;
            let mut dib = vec![0u8; row_stride * img_h as usize];
            for y in 0..img_h as usize {
                for x in 0..img_w as usize {
                    let s = y * img_w as usize * 3 + x * 3;
                    let d = y * row_stride + x * 3;
                    dib[d] = rgb[s + 2];
                    dib[d + 1] = rgb[s + 1];
                    dib[d + 2] = rgb[s];
                }
            }

            let bmi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: img_w as i32,
                    biHeight: -(img_h as i32),
                    biPlanes: 1,
                    biBitCount: 24,
                    biCompression: 0,
                    biSizeImage: 0,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [winapi::um::wingdi::RGBQUAD { rgbBlue: 0, rgbGreen: 0, rgbRed: 0, rgbReserved: 0 }],
            };

            let (dest_x, dest_y, dest_w, dest_h) = sheet.place(img_w, img_h, scale_percent);

            unsafe { winapi::um::wingdi::StartPage(hdc) };
            unsafe {
                StretchDIBits(
                    hdc,
                    dest_x,
                    dest_y,
                    dest_w,
                    dest_h,
                    0,
                    0,
                    img_w as i32,
                    img_h as i32,
                    dib.as_ptr() as *const _,
                    &bmi,
                    DIB_RGB_COLORS,
                    SRCCOPY,
                )
            };
            unsafe { winapi::um::wingdi::EndPage(hdc) };
        }
    }

    unsafe { winapi::um::wingdi::EndDoc(hdc) };
    unsafe { DeleteDC(hdc) };

    Ok(())
}

#[cfg(any(target_os = "windows", test))]
struct Sheet {
    printable: (i32, i32),
    paper: (i32, i32),
    margin: (i32, i32),
    dpi: (i32, i32),
}

#[cfg(any(target_os = "windows", test))]
impl Sheet {
    fn place(&self, img_w: u32, img_h: u32, scale_percent: Option<u32>) -> (i32, i32, i32, i32) {
        let Some(percent) = scale_percent else {
            let (w, h) = fit_within(img_w, img_h, self.printable.0, self.printable.1);
            return ((self.printable.0 - w) / 2, (self.printable.1 - h) / 2, w, h);
        };
        let dots = |px: u32, dpi: i32| {
            (i64::from(px) * i64::from(dpi) * i64::from(clamp_percent(percent)) / (PRINT_DPI * 100)) as i32
        };
        let (w, h) = (dots(img_w, self.dpi.0), dots(img_h, self.dpi.1));
        ((self.paper.0 - w) / 2 - self.margin.0, (self.paper.1 - h) / 2 - self.margin.1, w, h)
    }
}

#[cfg(any(target_os = "windows", test))]
fn fit_within(img_w: u32, img_h: u32, max_w: i32, max_h: i32) -> (i32, i32) {
    if img_w == 0 || img_h == 0 || max_w <= 0 || max_h <= 0 {
        return (max_w.max(0), max_h.max(0));
    }
    if max_w as i64 * img_h as i64 <= max_h as i64 * img_w as i64 {
        (max_w, (img_h as i64 * max_w as i64 / img_w as i64) as i32)
    } else {
        ((img_w as i64 * max_h as i64 / img_h as i64) as i32, max_h)
    }
}

#[cfg(target_os = "windows")]
fn printer_devmode(printer_wide: &[u16], landscape: bool) -> Option<Vec<u8>> {
    use std::ptr;
    use winapi::um::wingdi::{DEVMODEW, DMORIENT_LANDSCAPE, DMORIENT_PORTRAIT, DM_ORIENTATION};
    use winapi::um::winspool::{ClosePrinter, DocumentPropertiesW, OpenPrinterW};

    const DM_OUT_BUFFER: u32 = 2;
    const DM_IN_BUFFER: u32 = 8;

    let mut name = printer_wide.to_vec();
    let mut handle = ptr::null_mut();
    if unsafe { OpenPrinterW(name.as_mut_ptr(), &mut handle, ptr::null_mut()) } == 0 {
        return None;
    }

    let result = (|| {
        let size = unsafe {
            DocumentPropertiesW(ptr::null_mut(), handle, name.as_mut_ptr(), ptr::null_mut(), ptr::null_mut(), 0)
        };
        if size < std::mem::size_of::<DEVMODEW>() as i32 {
            return None;
        }
        let mut buf = vec![0u8; size as usize];
        let dm = buf.as_mut_ptr() as *mut DEVMODEW;
        let ok = unsafe {
            DocumentPropertiesW(ptr::null_mut(), handle, name.as_mut_ptr(), dm, ptr::null_mut(), DM_OUT_BUFFER)
        };
        if ok < 0 {
            return None;
        }
        unsafe {
            let dm = &mut *dm;
            dm.dmFields |= DM_ORIENTATION;
            dm.u1.s1_mut().dmOrientation = if landscape { DMORIENT_LANDSCAPE } else { DMORIENT_PORTRAIT } as i16;
        }
        let ok = unsafe {
            DocumentPropertiesW(ptr::null_mut(), handle, name.as_mut_ptr(), dm, dm, DM_IN_BUFFER | DM_OUT_BUFFER)
        };
        if ok < 0 {
            return None;
        }
        Some(buf)
    })();

    unsafe { ClosePrinter(handle) };
    result
}

#[cfg(test)]
mod tests {
    use super::{fit_within, lp_args, scaled_points, Sheet};

    const A4_AT_200_DPI: (u32, u32) = (1654, 2339);
    const LASER_A4: Sheet = Sheet { printable: (4760, 6812), paper: (4960, 7016), margin: (100, 102), dpi: (600, 600) };

    #[test]
    fn actual_size_keeps_the_size_and_shape_of_the_page() {
        let (w, h) = A4_AT_200_DPI;
        assert_eq!(LASER_A4.place(w, h, Some(100)), (-101, -102, 4962, 7017));
    }

    #[test]
    fn a_percentage_scales_the_page_around_the_center_of_the_paper() {
        let (w, h) = A4_AT_200_DPI;
        for percent in [50, 90, 110, 200] {
            let (x, y, placed_w, placed_h) = LASER_A4.place(w, h, Some(percent));
            assert_eq!(placed_w, (w * 3 * percent / 100) as i32);
            assert_eq!(placed_h, (h * 3 * percent / 100) as i32);
            assert!((x + placed_w / 2 + 100 - 2480).abs() <= 1);
            assert!((y + placed_h / 2 + 102 - 3508).abs() <= 1);
        }
    }

    #[test]
    fn a_percentage_stays_between_10_and_200() {
        assert_eq!(LASER_A4.place(1000, 1000, Some(0)), LASER_A4.place(1000, 1000, Some(10)));
        assert_eq!(LASER_A4.place(1000, 1000, Some(9999)), LASER_A4.place(1000, 1000, Some(200)));
    }

    #[test]
    fn without_a_percentage_the_page_fits_the_printable_area() {
        let (w, h) = A4_AT_200_DPI;
        assert_eq!(LASER_A4.place(w, h, None), (0, 40, 4760, 6731));
    }

    #[test]
    fn cups_gets_a_page_of_the_chosen_size_and_does_not_scale_it() {
        assert_eq!(scaled_points(200, 400, 100), (72.0, 144.0));
        assert_eq!(scaled_points(200, 400, 150), (108.0, 216.0));
        let scaled = lp_args("a.pdf", Some("HP"), Some(2), Some("portrait"), Some(110));
        assert_eq!(
            scaled,
            ["-d", "HP", "-n", "2", "-o", "orientation-requested=3", "-o", "print-scaling=none", "a.pdf"]
        );
        let fitted = lp_args("a.pdf", None, None, Some("landscape"), None);
        assert_eq!(fitted, ["-n", "1", "-o", "orientation-requested=4", "-o", "fit-to-page", "a.pdf"]);
    }

    #[test]
    fn fit_within_keeps_aspect_ratio() {
        assert_eq!(fit_within(1000, 1414, 4800, 6600), (4667, 6600));
        assert_eq!(fit_within(1414, 1000, 4800, 6600), (4800, 3394));
        assert_eq!(fit_within(100, 200, 50, 100), (50, 100));
    }

    #[test]
    fn fit_within_degenerate_inputs() {
        assert_eq!(fit_within(0, 100, 50, 100), (50, 100));
        assert_eq!(fit_within(100, 100, 0, 100), (0, 100));
    }

    #[cfg(not(windows))]
    #[test]
    fn parses_lpstat_output() {
        let lpstat_a = concat!(
            "HP_LaserJet accepting requests since Mon Nov 10 10:00:00 2026\n",
            "CUPS-PDF accepting requests since Tue Nov 11 08:00:00 2026\n",
        );
        assert_eq!(super::parse_lpstat_printers(lpstat_a), vec!["HP_LaserJet".to_string(), "CUPS-PDF".to_string()]);
        assert_eq!(
            super::parse_lpstat_default("system default destination: HP_LaserJet\n").as_deref(),
            Some("HP_LaserJet")
        );
        assert_eq!(super::parse_lpstat_default("no system default destination\n"), None);
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn printers_and_their_settings_can_be_read() {
        let list = super::list_printers_impl().unwrap();
        let _ = super::get_default_printer_name();
        let _ = crate::commands::default_reader::is_windows_10();
        assert!(!crate::commands::shell::is_packaged());
        for name in list.printers.iter().take(3) {
            let mut wide: Vec<u16> = name.encode_utf16().collect();
            wide.push(0);
            let _ = super::printer_devmode(&wide, true);
            let _ = super::printer_devmode(&wide, false);
        }
    }
}
