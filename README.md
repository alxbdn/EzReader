<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="EzReader logo">

# EzReader

**A fast, lightweight PDF reader and editor for Windows, macOS and Linux.**

Read, annotate, sign, edit, reorganize, compress and protect your PDFs.<br>
Everything runs on your computer: no account, no subscription, no cloud, no telemetry.

[![Release](https://img.shields.io/github/v/release/alxbdn/EzReader?style=flat-square&label=release&color=c4314b)](https://github.com/alxbdn/EzReader/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/alxbdn/EzReader/total?style=flat-square&label=downloads)](https://github.com/alxbdn/EzReader/releases)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-informational?style=flat-square)](#installation)
[![Microsoft Store](https://img.shields.io/badge/Microsoft%20Store-get%20it-0078d4?style=flat-square)](https://apps.microsoft.com/detail/9P9PVN4DRVS8)
[![License: MIT](https://img.shields.io/github/license/alxbdn/EzReader?style=flat-square)](LICENSE)

[![CI](https://img.shields.io/github/actions/workflow/status/alxbdn/EzReader/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/alxbdn/EzReader/actions/workflows/ci.yml)
[![Security](https://img.shields.io/github/actions/workflow/status/alxbdn/EzReader/security.yml?branch=main&style=flat-square&label=security%20scans)](https://github.com/alxbdn/EzReader/actions/workflows/security.yml)
[![Performance](https://img.shields.io/github/actions/workflow/status/alxbdn/EzReader/perf.yml?branch=main&style=flat-square&label=load%20test)](https://github.com/alxbdn/EzReader/actions/workflows/perf.yml)
[![OpenSSF Best Practices](https://img.shields.io/cii/level/16825?style=flat-square&label=openssf%20best%20practices)](https://www.bestpractices.dev/projects/16825)
[![OpenSSF Scorecard](https://img.shields.io/ossf-scorecard/github.com/alxbdn/EzReader?style=flat-square&label=openssf%20scorecard)](https://scorecard.dev/viewer/?uri=github.com/alxbdn/EzReader)

[Install](#installation) · [Features](#features) · [Security](#security-and-privacy) · [Build](#build-from-source) · [Architecture](architecture.md) · [Contributing](.github/CONTRIBUTING.md)

<br>

<img src=".github/readme/launcher.jpg" alt="EzReader: one tool for all your daily tasks. The home screen with Annotate &amp; sign, Arrange pages, Protect &amp; redact, Convert &amp; compress, and Quick look" width="860">

</div>

---

## Installation

Pick your system and paste the command.

### Windows

Windows 10 (2004+) and 11, 64-bit. From the Microsoft Store, in PowerShell or the Terminal:

```powershell
winget install --id 9P9PVN4DRVS8 --source msstore --accept-package-agreements
```

Without the Store, this downloads the latest installer from GitHub and runs it:

```powershell
$u = (irm https://api.github.com/repos/alxbdn/EzReader/releases/latest).assets.browser_download_url -like '*-win-x64-setup.exe'
iwr "$u" -OutFile "$env:TEMP\ezreader-setup.exe"; & "$env:TEMP\ezreader-setup.exe"
```

### macOS

macOS 11+, Intel and Apple Silicon, with [Homebrew](https://brew.sh):

```bash
brew install --cask alxbdn/ezreader/ezreader
```

No Homebrew yet? Install it first, then run the line above:

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

### Linux

x64. On Debian, Ubuntu and derivatives, this downloads the latest package and installs it:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*_amd64\.deb' | xargs curl -LO
sudo apt install ./ezreader_*_amd64.deb
```

On any distribution with Flatpak, this installs the sandboxed version. To update it, install the newer file the same way:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*-linux-x64\.flatpak' | xargs curl -LO
flatpak install --user ./ezreader-*-linux-x64.flatpak
```

On any other distribution, the portable app needs nothing installed:

```bash
curl -sL https://api.github.com/repos/alxbdn/EzReader/releases/latest | grep -o 'https://[^"]*-linux-x64"' | tr -d '"' | xargs curl -L -o ezreader
chmod +x ezreader && ./ezreader
```

The welcome screen shows whether your version is up to date: a green check, or a red cross and an *Update* button that installs the new version (the Store version opens the Microsoft Store). You can also update by hand: `winget upgrade --id 9P9PVN4DRVS8`, `brew upgrade --cask ezreader`, or run the same GitHub commands again.

### Download the files

Prefer to download? **[Get the latest release](https://github.com/alxbdn/EzReader/releases/latest)** and pick the file for your system.

| System | File | What it is |
|--------|------|------------|
| **Windows** | `ezreader-<version>-win-x64-setup.exe` | Installer |
| **Linux** | `ezreader_<version>_amd64.deb` | Package for Debian, Ubuntu and derivatives |
| | `ezreader-<version>-linux-x64.AppImage` | Single file for any distribution: make it executable (`chmod +x`) and run it |
| | `ezreader-<version>-linux-x64.flatpak` | Sandboxed Flatpak package |
| | `ezreader-portable-<version>-linux-x64` | Portable app: make it executable (`chmod +x`) and run it |
| **macOS** | `ezreader-<version>-macos-universal.dmg` | Disk image, universal (Intel and Apple Silicon) |

The macOS app is not notarized by Apple: installed with Homebrew it opens straight away; from the disk image, macOS blocks it the first time. On macOS 15 (Sequoia) and later, open EzReader once, then go to **System Settings > Privacy & Security** and click **Open Anyway**; on earlier versions, right-click EzReader in Applications and choose **Open**. Or, in Terminal:

```sh
xattr -dr com.apple.quarantine /Applications/EzReader.app
```

Each release also carries **[`ezreader-reports.zip`](https://github.com/alxbdn/EzReader/releases/latest/download/ezreader-reports.zip)**, which holds its security report, its performance report and the **software bills of materials** (CycloneDX) of its dependencies, and its signed **build provenance** ([SLSA](https://slsa.dev), `.intoto.jsonl`). To check that a download was built by this repository's release workflow, with the [GitHub CLI](https://cli.github.com):

```bash
gh attestation verify <downloaded file> --repo alxbdn/EzReader
```

---

## Features

EzReader opens on a home screen that sums up what it does: annotate and sign, arrange pages, protect and redact, convert and compress, and preview PDFs with Quick look. Once a file is open, it has three modes, picked from the toolbar: **Read**, **Annotate** and **Edit**. The side panel (open files and page thumbnails) and the File, Edit, View and Tools menus are available in all of them.

The first PDF you open starts a short **welcome tour**: choose where new files open, then see the annotate and edit tools, the side panel and the chapters in place. You can replay it from **Tools > Welcome tour**.

A right click offers what fits where you click: on a file in the side panel (rename, close, close the others), on page thumbnails (rotate, insert a blank page, save as a new PDF, delete), on a page (copy the selected text, hand or select tool, zoom, print) or on the zoom level (fits, actual size, common levels).

### Read

- Sharp rendering at any zoom, powered by PDF.js
- Zoom with the wheel over the zoom level, or Ctrl+wheel around the mouse. Click the level to go back to 100 %, double-click it to type any percentage; right-click it for fit to width or height, actual size and common levels. Actual size (1:1, calibrated to your screen) also has its own button while the window is wide enough
- **Page brightness**: dim glaring white pages from the toolbar, 1 % at a time down to 40 %. Only the screen changes, never the file
- Full screen (F11)
- One, two or three pages per row, with vertical or horizontal scrolling
- Hand tool to drag the page around, or text selection to copy text
- Search the whole document (Ctrl+F) and jump between matches, scanned pages included
- **Pick up where you left off**: a PDF opens at the page you last read
- **Bookmarks**: press Ctrl+B to mark a page and come back to it from the side panel. Bookmarks stay on your computer and never change the file
- **Side by side**: show two open PDFs next to each other, with synchronized scrolling, and **compare** them: differences in the text, and on the page as an overlay or side by side
- **Signature check**: when a PDF carries digital signatures, a banner tells you who signed it and whether it changed afterwards
- Fill in interactive forms: text fields, checkboxes and radio buttons
- Document info: page size, PDF version, author, producer, dates and keywords
- Open several PDFs at once: they are listed at the top of the side panel. Double-click the current one (or press F2) to rename it
- **Crash recovery**: if EzReader or your computer stops before you save, EzReader offers to restore your changes at the next start
- Open files by dropping them onto the window
- **Books and comics**: read DRM-free `.epub` books, `.cbz` comics (one page at a time, a click turns the page), and `.txt` files chapter by chapter, with their table of contents, adjustable text size and the light or dark theme. Your place in each book is remembered. Save a book as PDF (Windows and Linux): A5 pages, with its table of contents as bookmarks
- **Web pages**: open `.html` files in their own layout, with their headings as a contents list, zoom, search and save them as PDF (Windows and Linux). Scripts do not run and nothing loads from the internet. Your browser stays the default program for web pages, and you can choose EzReader in the default apps settings of your system
- **Markdown files**: read `.md` files as formatted text, with tables, task lists and colored code, in the light or dark theme. The headings make a contents tree that you can fold. Search, zoom and save as PDF (Windows and Linux). Pictures show as their description, unless the file contains them
- **SVG pictures**: open `.svg` diagrams and logos, sharp at every zoom, and save them as PDF (Windows and Linux). Scripts do not run and nothing loads from the internet

### Annotate

- **Text** with font, size, color and background
- **Pencil**, freeform or straight lines, with color, thickness and opacity. Lines follow the pressure of a stylus, and an eraser removes strokes
- **Shapes**: rectangle, ellipse and arrow, with outline and fill colors
- **Highlighter** on selected text (select it again to remove the highlight), which can also underline or strike out
- **Sticky notes**
- **Signatures**: draw one or import a picture, keep up to three saved, and place them anywhere. Drawn signatures stay vector curves, sharp at any size
- Annotations can be dragged to another page
- Each change is validated (Enter) or discarded (Esc), and everything can be undone and redone (Ctrl+Z, Ctrl+Y)
- Annotations stay editable when you reopen the file. Highlights, shapes, drawings, notes and text are standard PDF annotations: other programs such as Adobe Acrobat can edit them, and EzReader can edit many of theirs

### Edit

- **Edit text**: click existing text in the PDF to replace it
- **Images**: browse for a picture or drop one on a page to place it
- **Redact** selected text or an area. Redactions are permanent once saved: the content under the black boxes is removed, not just hidden, and the rest of the page keeps its selectable text. Files attached to the PDF are removed too, because they can hold the same words. When EzReader cannot be sure of everything under a box, it turns the page into a picture instead
- **Find & mark** what to redact: type a word to mark all its matches, or let auto-detect find emails, phone numbers, IBANs, card numbers and ID numbers. Check the marks before you save
- **Stamps**: hand-drawn check marks and crosses, in the color of your choice, or your own, made from a picture
- **Crop** pages, with handles and automatic content margins
- **Straighten** scanned pages by placing each corner with a magnifying loupe. A preview shows the straightened page as you go
- **Clean scan**: make scanned pages straight, white and sharp. It rotates tilted pages, whitens the paper, removes dark borders and dust, and darkens pale text, in color, grayscale or black and white. Drag the handle to compare before and after. It cannot rebuild letters whose ink is missing
- Flip pages vertically or horizontally

### Manage pages

The side panel shows a thumbnail of every page.

- Select pages, then rotate, delete or export them. Page edits can be undone and redone too
- Drag thumbnails to reorder pages (Ctrl+← and Ctrl+→ with the keyboard)
- Insert a blank page, insert another PDF, or add a PDF at the end to merge files
- Drop a picture in the panel to add it as a new page
- Drag pages out of the window to open them in a new window
- Extract the selected pages to a new PDF, or split the document into several files (every page, every N pages, or custom ranges)

Extracted, split and rearranged files contain nothing from the pages you left out: their text, images and annotations are removed from the output, not just hidden.

### Export, compress and protect

- **Export** pages as PNG or JPEG images (96, 150 or 300 dpi), or as a flattened PDF copy, with or without annotations
- **Convert** the text of a PDF to Word (.docx), Excel (.xlsx, every page on one sheet), RTF, a web page (HTML), plain text or XML. Paragraphs, titles and tables are kept; pictures and the exact layout are not
- **Select text in scans and pictures**: pages without text are read in the background by the OCR engine built into the system, and their words become selectable and copyable like any text. Only the pages on screen are read, once each, on your computer
- **Recognize text (OCR)** in scanned pages and pictures with the OCR engine built into Windows: the page on the left with the words found outlined, the text on the right, ready to copy. It reads the languages installed in Windows and adds nothing to the app's size. On macOS it uses the engine built into macOS (Vision) the same way. On Linux, the PaddleOCR models (RapidOCR) are built into the app: languages written in the Latin alphabet, nothing to install. *Make searchable* adds the text to the PDF itself, invisible over the scan
- **Sign with a certificate**: add a digital signature (PAdES) from a `.p12` or `.pfx` file, or on Windows from a certificate of your computer or smart card, with an optional visible stamp. On macOS and Linux, this needs the `openssl` command and an RSA certificate
- **Watermark** a copy: burn a text into its pages, with the date and a unique code if you want. *Identify a watermarked copy* later tells you which copy a file comes from
- **Images to PDF**: turn a set of pictures into a PDF, one picture per page
- **Compress** with a Lossless, Balanced or Maximum preset, or give a target size and let EzReader find the best quality under it. The estimated result is shown before you save
- **Password**: protect a PDF with a password (with a strength meter and tips), open protected PDFs, or remove the protection
- **Print** with a choice of printer, pages, copies, orientation and scale (fit to page, actual size, or 10 to 800 %). A preview shows each page on the paper of the printer, and what the printer will cut

### Settings and system integration

- Light, dark or system theme
- Default zoom when a file opens
- Page brightness, remembered between sessions
- 20 interface languages, switched instantly: English, Français, 中文, हिन्दी, Español, العربية, বাংলা, Русский, Português, اردو, Bahasa Indonesia, Deutsch, 日本語, Kiswahili, मराठी, తెలుగు, Türkçe, தமிழ், Tiếng Việt, 한국어
- On Windows, set EzReader as the default PDF viewer from Settings, no administrator rights needed
- On Windows (setup and Store versions), File Explorer shows page 1 of each PDF as its icon, and the pages in the preview pane (Alt+P)
- Read aloud (Windows setup and Store versions): a natural voice, a woman or a man, reads your PDFs and books in French, English, Spanish, German, Italian, Portuguese or Dutch and marks each word as it is said. The voices run on your computer, also without a connection
- Save a PDF or a book as an MP3 file read by one of these voices, to listen to it on a phone or in a car: choose the pages, the voice and the speed, and keep reading while EzReader makes the file (Windows setup and Store versions)
- Quick look, like on macOS: select a PDF in File Explorer and press Space to preview it. It is on by default and starts with Windows; turn it off in Settings (Windows setup and Store versions)
- Print from the command line: `ezreader.exe --print file.pdf`
- Make a PDF without opening a window, like Chrome or Edge headless: `ezreader --headless --print-to-pdf=out.pdf page.html`. See [docs/command-line.md](docs/command-line.md)

---

## Security and privacy

EzReader never sends your documents or your usage anywhere. Full details in the [privacy policy](.github/PRIVACY.md).

- No account, no cloud, no telemetry
- One request on its own: the latest version number, from GitHub, at startup
- PDFs open in a locked-down viewer: document scripts never run, and the page cannot reach the network
- The app only reads and writes the files you open or pick in a dialog
- Its temporary copies, including decrypted ones, are removed when you close it, or on the next start after a crash
- Recovery copies of unsaved changes stay in your user profile, never cover password-protected files, and are removed once you save, close, restore or discard

Every push, every pull request and every week, GitHub Actions checks the code:

| Check | Tool |
|-------|------|
| Known vulnerabilities in dependencies (SCA) | `npm audit`, `cargo deny` (RustSec advisories, licenses, sources) |
| Static analysis (SAST) | CodeQL `security-extended` on TypeScript, Rust and the workflows |
| Dynamic testing | Fuzzing of the PDF and picture parsers with cargo-fuzz (libFuzzer) |
| Load test | A 1,500-page PDF opened, scrolled and zoomed while memory and CPU are measured |
| Supply chain | Dependabot updates, third-party actions pinned to a commit, [OpenSSF Scorecard](https://scorecard.dev/viewer/?uri=github.com/alxbdn/EzReader) |

The results of each release are attached to it as PDF reports, in [`ezreader-reports.zip`](https://github.com/alxbdn/EzReader/releases/latest/download/ezreader-reports.zip) with the SBOMs. To report a vulnerability privately, see [SECURITY.md](.github/SECURITY.md). Why the design holds: the [security assurance case](docs/security/assurance-case.md). Self-assessment against the OWASP Desktop App Security Top 10: [docs/security](docs/security/owasp-desktop-top10.md).

---

## Build from source

EzReader is built with Rust, TypeScript and [Tauri 2](https://tauri.app). You need Rust (stable), Node.js 18 or later, and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
npm install
npm run tauri dev      # run in development
npm run tauri build    # build the release app
```

The frontend lives in `src/`, the Rust backend in `src-tauri/`, and the Windows Explorer add-in (PDF thumbnails, preview pane and quick look) in `src-tauri/shell-ext/`. Before opening a pull request, run the checks that CI runs:

```bash
npm run build
npm test
cd src-tauri && cargo clippy --all-targets -- -D warnings && cargo test
```

Bug reports and ideas are welcome in the [issues](https://github.com/alxbdn/EzReader/issues). See [CONTRIBUTING.md](.github/CONTRIBUTING.md) to send a change, [architecture.md](architecture.md) for how the code is organized, [ROADMAP.md](.github/ROADMAP.md) for what comes next, [GOVERNANCE.md](.github/GOVERNANCE.md) for who decides what, and the [code of conduct](.github/CODE_OF_CONDUCT.md).

---

## Support

EzReader is free and stays free. If it saves you time, you can [buy me a coffee](https://www.buymeacoffee.com/alxbdn): it helps pay for things like Apple signing for a notarized macOS version.

<a href="https://www.buymeacoffee.com/alxbdn"><img src="https://img.buymeacoffee.com/button-api/?text=Buy%20me%20a%20coffee&emoji=&slug=alxbdn&button_colour=FF5F5F&font_colour=ffffff&font_family=Bree&outline_colour=000000&coffee_colour=FFDD00" alt="Buy me a coffee" height="48"></a>

## Credits and license

EzReader started as a fork of [PDF Rider](https://github.com/pleymor/pdf-rider) by pleymor, used under the MIT license. Thanks to its author for the foundation this app is built on.

PDF rendering uses [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla.

MP3 files are made with [LAME](https://lame.sourceforge.io), under the LGPL.

EzReader is released under the [MIT license](LICENSE).
