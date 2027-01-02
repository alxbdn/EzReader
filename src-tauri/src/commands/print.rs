use crate::error::CmdResult;

#[cfg(any(target_os = "windows", test))]
const POINTS_PER_INCH: f64 = 72.0;

#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Sheet {
    width: f64,
    height: f64,
    left: f64,
    top: f64,
    right: f64,
    bottom: f64,
}

#[derive(serde::Deserialize)]
pub struct PrintPage {
    jpeg: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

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
pub fn printer_sheet(printer_name: Option<String>, orientation: Option<String>) -> CmdResult<Sheet> {
    #[cfg(target_os = "windows")]
    {
        let printer = open_printer(printer_name.as_deref(), orientation.as_deref())?;
        Ok(printer.metrics().sheet())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(cups_sheet(printer_name.as_deref(), orientation.as_deref()))
    }
}

#[tauri::command(async)]
pub fn print_pages(
    pages: Vec<PrintPage>,
    printer_name: Option<String>,
    copies: Option<u32>,
    orientation: Option<String>,
) -> CmdResult<()> {
    #[cfg(target_os = "windows")]
    {
        print_pages_impl(&pages, printer_name.as_deref(), copies, orientation.as_deref(), None)
            .map_err(crate::error::PdfError::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        print_pages_linux(&pages, printer_name.as_deref(), copies, orientation.as_deref())
            .map_err(crate::error::PdfError::from)
    }
}

#[cfg(not(target_os = "windows"))]
fn print_pages_linux(
    pages: &[PrintPage],
    printer_name: Option<&str>,
    copies: Option<u32>,
    orientation: Option<&str>,
) -> Result<(), String> {
    use base64::Engine;

    if pages.is_empty() {
        return Err("No pages to print".into());
    }

    let mut images = Vec::with_capacity(pages.len());
    for page in pages {
        let bytes =
            base64::engine::general_purpose::STANDARD.decode(page.jpeg.trim()).map_err(|e| format!("base64: {e}"))?;
        let PrintPage { x, y, width, height, .. } = *page;
        images.push(crate::pdf::document::PlacedImage { bytes, x, y, width, height });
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
    let output = crate::grants::file(&temp_path).map_err(|e| e.to_string())?;

    let sheet = cups_sheet(printer_name, orientation);
    crate::pdf::document::placed_images_to_pdf(&images, (sheet.width, sheet.height), &output)?;

    let args = lp_args(&output.to_string_lossy(), printer_name, copies, orientation);

    let out = std::process::Command::new("lp").args(&args).output().map_err(|e| format!("failed to run lp: {e}"))?;
    drop(_cleanup);

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(if stderr.is_empty() { "lp failed".to_string() } else { stderr });
    }

    Ok(())
}

#[cfg(any(not(target_os = "windows"), test))]
fn lp_args(file: &str, printer_name: Option<&str>, copies: Option<u32>, orientation: Option<&str>) -> Vec<String> {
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
    args.push("print-scaling=none".to_string());

    args.push(file.to_string());
    args
}

#[cfg(not(target_os = "windows"))]
fn cups_sheet(printer_name: Option<&str>, orientation: Option<&str>) -> Sheet {
    let mut lpoptions = std::process::Command::new("lpoptions");
    lpoptions.env("LC_ALL", "C");
    if let Some(name) = printer_name.map(str::trim).filter(|n| !n.is_empty()) {
        lpoptions.arg("-p").arg(name);
    }
    let options = lpoptions.arg("-l").output().map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    let paper = parse_default_paper(&options.unwrap_or_default());
    unknown_margins_sheet(paper, orientation == Some("landscape"))
}

#[cfg(any(not(target_os = "windows"), test))]
fn parse_default_paper(lpoptions: &str) -> (f64, f64) {
    const A4: (f64, f64) = (595.28, 841.89);
    let chosen = lpoptions
        .lines()
        .find(|line| line.starts_with("PageSize/"))
        .and_then(|line| line.split_whitespace().find_map(|word| word.strip_prefix('*')))
        .unwrap_or_default();
    match chosen.split('.').next().unwrap_or_default() {
        "A3" => (841.89, 1190.55),
        "A5" => (419.53, 595.28),
        "A6" => (297.64, 419.53),
        "Letter" => (612.0, 792.0),
        "Legal" => (612.0, 1008.0),
        "Tabloid" => (792.0, 1224.0),
        "Executive" => (522.0, 756.0),
        _ => A4,
    }
}

#[cfg(any(not(target_os = "windows"), test))]
fn unknown_margins_sheet((short, long): (f64, f64), landscape: bool) -> Sheet {
    const USUAL_MARGIN: f64 = 18.0;
    let (width, height) = if landscape { (long, short) } else { (short, long) };
    Sheet { width, height, left: USUAL_MARGIN, top: USUAL_MARGIN, right: USUAL_MARGIN, bottom: USUAL_MARGIN }
}

#[cfg(target_os = "windows")]
struct PrinterDc(winapi::shared::windef::HDC);

#[cfg(target_os = "windows")]
impl Drop for PrinterDc {
    fn drop(&mut self) {
        unsafe { winapi::um::wingdi::DeleteDC(self.0) };
    }
}

#[cfg(target_os = "windows")]
impl PrinterDc {
    fn metrics(&self) -> Metrics {
        use winapi::um::wingdi::{
            GetDeviceCaps, HORZRES, LOGPIXELSX, LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX, PHYSICALOFFSETY,
            PHYSICALWIDTH, VERTRES,
        };
        let caps = |index| unsafe { GetDeviceCaps(self.0, index) };
        Metrics {
            printable: (caps(HORZRES), caps(VERTRES)),
            paper: (caps(PHYSICALWIDTH), caps(PHYSICALHEIGHT)),
            margin: (caps(PHYSICALOFFSETX), caps(PHYSICALOFFSETY)),
            dpi: (caps(LOGPIXELSX), caps(LOGPIXELSY)),
        }
    }
}

#[cfg(target_os = "windows")]
fn open_printer(printer_name: Option<&str>, orientation: Option<&str>) -> Result<PrinterDc, String> {
    use std::ptr;

    let name = match printer_name {
        Some(name) => name.to_string(),
        None => get_default_printer_name()?,
    };
    let printer_wide: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let devmode = orientation.and_then(|o| printer_devmode(&printer_wide, o == "landscape"));
    let devmode_ptr = devmode.as_ref().map_or(ptr::null(), |b| b.as_ptr() as *const winapi::um::wingdi::DEVMODEW);
    let hdc = unsafe { winapi::um::wingdi::CreateDCW(ptr::null(), printer_wide.as_ptr(), ptr::null(), devmode_ptr) };
    if hdc.is_null() {
        return Err("Failed to create printer DC".to_string());
    }
    Ok(PrinterDc(hdc))
}

#[cfg(target_os = "windows")]
fn print_pages_impl(
    pages: &[PrintPage],
    printer_name: Option<&str>,
    copies: Option<u32>,
    orientation: Option<&str>,
    output_file: Option<&str>,
) -> Result<(), String> {
    use base64::Engine;
    use std::ptr;
    use winapi::um::wingdi::{StretchDIBits, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, DOCINFOW, SRCCOPY};

    let printer = open_printer(printer_name, orientation)?;
    let metrics = printer.metrics();
    let hdc = printer.0;
    let output_wide: Option<Vec<u16>> = output_file.map(|path| path.encode_utf16().chain([0]).collect());

    let doc_name: Vec<u16> = "PDF Document\0".encode_utf16().collect();
    let doc_info = DOCINFOW {
        cbSize: std::mem::size_of::<DOCINFOW>() as i32,
        lpszDocName: doc_name.as_ptr(),
        lpszOutput: output_wide.as_ref().map_or(ptr::null(), |path| path.as_ptr()),
        lpszDatatype: ptr::null(),
        fwType: 0,
    };
    let job = unsafe { winapi::um::wingdi::StartDocW(hdc, &doc_info) };
    if job <= 0 {
        return Err("StartDocW failed".to_string());
    }

    let num_copies = copies.unwrap_or(1).clamp(1, 999);

    for _ in 0..num_copies {
        for page in pages {
            let jpeg_bytes = base64::engine::general_purpose::STANDARD
                .decode(page.jpeg.trim())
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

            let (dest_x, dest_y, dest_w, dest_h) = metrics.place(page);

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

    Ok(())
}

#[cfg(any(target_os = "windows", test))]
struct Metrics {
    printable: (i32, i32),
    paper: (i32, i32),
    margin: (i32, i32),
    dpi: (i32, i32),
}

#[cfg(any(target_os = "windows", test))]
impl Metrics {
    fn sheet(&self) -> Sheet {
        let points = |dots: i32, dpi: i32| f64::from(dots) * POINTS_PER_INCH / f64::from(dpi.max(1));
        Sheet {
            width: points(self.paper.0, self.dpi.0),
            height: points(self.paper.1, self.dpi.1),
            left: points(self.margin.0, self.dpi.0),
            top: points(self.margin.1, self.dpi.1),
            right: points(self.paper.0 - self.margin.0 - self.printable.0, self.dpi.0),
            bottom: points(self.paper.1 - self.margin.1 - self.printable.1, self.dpi.1),
        }
    }

    fn place(&self, page: &PrintPage) -> (i32, i32, i32, i32) {
        let dots = |points: f64, dpi: i32| (points * f64::from(dpi) / POINTS_PER_INCH).round() as i32;
        let (left, right) = (dots(page.x, self.dpi.0), dots(page.x + page.width, self.dpi.0));
        let (top, bottom) = (dots(page.y, self.dpi.1), dots(page.y + page.height, self.dpi.1));
        (left - self.margin.0, top - self.margin.1, right - left, bottom - top)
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
    use super::{lp_args, parse_default_paper, unknown_margins_sheet, Metrics, PrintPage, Sheet};

    const LASER_A4: Metrics =
        Metrics { printable: (4760, 6812), paper: (4960, 7016), margin: (100, 102), dpi: (600, 600) };

    fn page(x: f64, y: f64, width: f64, height: f64) -> PrintPage {
        PrintPage { jpeg: String::new(), x, y, width, height }
    }

    #[test]
    fn a_sheet_gives_the_paper_and_the_margins_in_points() {
        assert_eq!(
            LASER_A4.sheet(),
            Sheet { width: 595.2, height: 841.92, left: 12.0, top: 12.24, right: 12.0, bottom: 12.24 }
        );
    }

    #[test]
    fn a_page_is_placed_from_the_corner_of_the_paper() {
        assert_eq!(LASER_A4.place(&page(0.0, 0.0, 595.2, 841.92)), (-100, -102, 4960, 7016));
        assert_eq!(LASER_A4.place(&page(12.0, 12.24, 72.0, 144.0)), (0, 0, 600, 1200));
    }

    #[test]
    fn cups_does_not_scale_the_sheet() {
        assert_eq!(
            lp_args("a.pdf", Some("HP"), Some(2), Some("portrait")),
            ["-d", "HP", "-n", "2", "-o", "orientation-requested=3", "-o", "print-scaling=none", "a.pdf"]
        );
        assert_eq!(
            lp_args("a.pdf", None, None, Some("landscape")),
            ["-n", "1", "-o", "orientation-requested=4", "-o", "print-scaling=none", "a.pdf"]
        );
    }

    #[test]
    fn the_default_paper_of_a_cups_printer_is_read() {
        let options = "Duplex/Duplex: *None DuplexTumble\nPageSize/Media Size: A4 *Letter.Borderless Legal\n";
        assert_eq!(parse_default_paper(options), (612.0, 792.0));
        assert_eq!(parse_default_paper(""), (595.28, 841.89));
        let sheet = unknown_margins_sheet((612.0, 792.0), true);
        assert_eq!((sheet.width, sheet.height, sheet.left), (792.0, 612.0, 18.0));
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
            if let Ok(sheet) = super::printer_sheet(Some(name.clone()), Some("landscape".into())) {
                assert!(sheet.width >= sheet.height, "{name}: {sheet:?}");
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn a_page_goes_through_the_windows_driver() {
        use base64::Engine;

        const PDF_PRINTER: &str = "Microsoft Print to PDF";
        if !super::list_printers_impl().unwrap().printers.iter().any(|name| name == PDF_PRINTER) {
            return;
        }
        let mut jpeg = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(40, 40).write_to(&mut jpeg, image::ImageFormat::Jpeg).unwrap();
        let square = PrintPage {
            jpeg: base64::engine::general_purpose::STANDARD.encode(jpeg.into_inner()),
            ..page(100.0, 200.0, 144.0, 144.0)
        };
        let out = std::env::temp_dir().join(format!("ezreader-driver-{}.pdf", std::process::id()));
        super::print_pages_impl(&[square], Some(PDF_PRINTER), Some(1), Some("portrait"), out.to_str()).unwrap();
        let written = (0..100).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(100));
            lopdf::Document::load(&out).is_ok_and(|doc| doc.get_pages().len() == 1)
        });
        std::fs::remove_file(&out).ok();
        assert!(written);
    }
}
