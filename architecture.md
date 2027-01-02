# Architecture

EzReader is a [Tauri 2](https://tauri.app) desktop app: a TypeScript interface running in the system webview, and a Rust back end that does all file and PDF work. The two halves talk only through Tauri commands.

```mermaid
flowchart LR
  user([User]) --> ui
  subgraph webview["Webview (untrusted zone for document content)"]
    ui["Interface<br/>src/*.ts"] --> pdfjs["PDF.js<br/>rendering, text layer"]
  end
  ui -- "Tauri commands (IPC)" --> cmds
  subgraph rust["Rust back end (src-tauri/src)"]
    cmds["commands/*<br/>one module per area"] --> grants["grants.rs<br/>path allowlist"]
    grants --> engines["pdf/*, convert/*, ocr<br/>lopdf, image"]
    engines --> fs[(Files the user<br/>opened or picked)]
    cmds --> os["OS integration<br/>print, file association, update"]
  end
  os -- "HTTPS, version check only" --> gh[(api.github.com)]
```

## Front end (`src/`)

- Plain TypeScript (strict mode), no framework, bundled by Vite.
- `pdf-viewer.ts` drives [PDF.js](https://mozilla.github.io/pdf.js/) to render pages, the text layer and form fields. PDF.js runs with document scripts off (`pdf-options.ts`).
- `document-session.ts` (`ActiveDocument` and `DocumentSession`) owns the open PDF lifecycle behind `DocumentHost` and `DocumentViewPort` (file state, working copies, save/rename/redaction/encryption, `annotation-session.ts`, `page-editor.ts`, `protection.ts`, page bookmarks, and tab parking/transfer for `doc-workspace.ts`).
- `recovery.ts` (`RecoveryKeeper`) writes the recovery copy of a changed document at most every two seconds; `recovery-offer.ts` asks at startup whether to restore what a crash left.
- `doc-workspace.ts` (`DocWorkspace`) holds the tabs of a window: one document is on the screen and the others are parked. `shared-document.ts` (`SharedDocument`) lets a tab hold a PDF, or a book or page shown by a `BookReader`. A parked PDF keeps its changes in memory. A parked book or page keeps only its file and its place, and is read again when it comes back. `side-tabs.ts` lists the tabs, and `main.ts` moves that one list into the left panel of the view on the screen (`page-sidebar.ts` or `reader-panel.ts`).
- `open-folder.ts` (`OpenFolder`) is the folder of a tab: what is unfolded and which file is shown. `folder-tree.ts` draws it under its line in `side-tabs.ts`, and `folder-bar.ts` shows the saved folders in the bar of the pages. `DocWorkspace.inFolderTab` puts the next file in place of the last one, and gives a PDF with unsaved changes its own tab.
- `opening-choice.ts` (`OpeningChoice`) asks once whether a file opened from outside goes to a tab or a new window, when a document is already open; the answer is the *Open files in* setting.
- `welcome-tour.ts` (`WelcomeTour`) shows the seven-step welcome tour over the first PDF opened, and again from the Tools menu. It owns the card, the spotlights and the "seen" mark in `localStorage`; `main.ts` gives it a `TourStage` that switches the real modes and side panel, then puts the layout back. The Read aloud step shows the real mini player without a voice (`demonstrate`), and is left out when the voices are not installed. It never starts by itself in a browser driven by a test (`navigator.webdriver`).
- `welcome-cards.ts` (`mountWelcomeCards`) draws the picture of each feature card on the opening screen. `welcome-motion.ts` (`mountWelcomeMotion`) plays all the pictures from one clock at 30 frames per second, and stops it when the screen is hidden, the window is in the background or the system asks for less motion.
- `derived-files.ts` (`DerivedFiles`) writes every new file made from the open PDF (page export, split, print to PDF, signed copy, pages for a new tab or window) with the same checks, busy state and messages.
- `line-ends.ts` finds what comes after each line of a page when you copy its text: a space where the sentence goes on, or a new line.
- `flat-form.ts` finds the places to fill in on a page without form fields: check boxes, rows of letter boxes (drawn boxes or a line with short ticks), dotted and ruled lines, and the empty rows of a table. It pairs the words of the page with the lines that `page-drawings.ts` finds, and leaves signature lines, contents pages, grids and charts alone. `pdf-viewer.ts` shows them with the same controls as real form fields. The first value typed on a page keeps every place of that page with the form values, so tabs and recovery copies need nothing more, and `forms.rs` turns them into real form fields on save.
- `scan-fields.ts` finds the places to fill in on a scanned page, when `flat-form.ts` finds none and a picture covers the page. It draws the page, takes its words from `live-text.ts` or from the text layer of the scan, and sends both to `scan-worker.ts`, so the window stays responsive. `scan-form.ts` runs there: `scan-rules.ts` finds the lines, the slant of the page, the small squares and the ink that text recognition missed, `scan-tints.ts` finds letter boxes and check boxes that are only a paler or darker tint, and the rules of `flat-form.ts` decide what is a field. A place that is not empty in the picture is left alone. Without text recognition on the computer, a scan without a text layer gets no fields. A scan of more than 5 pages is searched only when the person clicks *Form* in the Read mode row, because each page takes up to a second.
- `annotation-geometry.ts` answers where an annotation is on the shown page, what is under the pointer and how a handle resizes it, at every page rotation. `canvas-overlay.ts` draws and handles the pointer. `sticky-note.ts` holds the parts of a sticky note (bar, chevron, body), its letters and its drawing; `write_note` in `writer.rs` draws the same note in the PDF.
- `strokes.ts` computes the strokes of the brushes, of the styles of shapes and of the arrows, as plain polygons and lines. The page shows them, the menus show them as samples, and `tauri-bridge.ts` sends them with each annotation on save, so the PDF gets the same drawing ([ADR 0017](docs/adr/0017-strokes-are-computed-once.md)).
- `pdf-search.ts` (`PdfSearch`) owns the find bar state of the open PDF (query, matches, current match) on top of `doc-search.ts`.
- `annotation-editor.ts` (`AnnotationWorkbench`) unifies tool selection, style state, and the options bar over `AnnotationSession`: `tool-row.ts` (`ToolRow`) shows the options of the tool or of the selected annotation, with `color-row.ts` and `popover.ts` for its menus and `redact-finder.ts` (`RedactFinder`) for the words to redact (`page-glyphs.ts` reads the place of each letter from the drawing of the page); `epub-pages.ts` (`PaginatedBook`) owns book typesetting, pagination, TOC resolution, navigation, bookmarks, and search for `epub-reader.ts`.
- `web-page-reader.ts` (`WebPageReader`) shows an HTML file in its own layout, or a Markdown file that `markdown-book.ts` (`MarkdownBook`) turns into HTML with [marked](https://marked.js.org) and `code-highlight.ts` colors with [highlight.js](https://highlightjs.org). `contents-tree.ts` lists the headings of both. The same reader shows an SVG picture: `svg-book.ts` (`SvgBook`) puts the file in an `<img>`, where the browser runs no script and loads nothing. It also shows a file of code as plain text with colors and line numbers: `code-files.ts` lists the extensions and their languages, and `code-book.ts` (`CodeBook`) never runs or changes the file. A `.txt` file is a book when it has chapters, and plain lines if not. It and `epub-reader.ts` are the two `BookReader`s (`books.ts`) that `main.ts` drives, and both search with `text-matches.ts`.
- `read-aloud.ts` (`ReadAloud`) drives Read aloud: it asks a `SpeechSource` for sentences, sends two of them ahead to the helper, and tells the source which sentence and which word to show. `word-clock.ts` finds when each word is said: it pairs the pauses in the sound with the punctuation and shares the time between them by the length of the spoken words. `spoken-words.ts` finds each spoken word again in the text of the document. `epub-speech.ts` is the source for books, with `dom-sentences.ts` (text of a page, without note marks and code) and `sentences.ts` (where a sentence ends). `page-speech.ts` is the source for Markdown files: it scrolls the page, and it gives each block of code as a place without text, which `read-aloud.ts` names in the language of the voice ("Block of code"). `spoken-marks.ts` marks the sentence and the word for both, and follows the voice until the reader looks elsewhere. `pdf-speech.ts` is the source for PDFs: `reading-order.ts` puts the text of a page in the order of reading (columns, paragraphs, no headers, page numbers or footnotes). On a page with the caption of a figure or a table, `page-drawings.ts` finds where the page has lines, shapes and pictures, and `page-figures.ts` uses them: the words inside a figure are not read, only its caption and its legend, and a table is read row by row. A drawing without a caption changes nothing, so no text is lost in silence. A scanned page goes through `live-text.ts`, and `pdf-spoken-view.ts` marks the lines and the word and scrolls to them (`letter-widths.ts` tells where a word starts in a line). `pdf-read-aloud.ts` joins this to the PDF viewer. `spoken-text.ts` takes out what nobody says, such as `[12]`. `voice-player.ts` plays the sound without gaps and `time-stretch.ts` changes the speed and keeps the pitch. `read-aloud-player.ts` is the mini player with the controls, and its volume button. The toolbar of the PDF viewer and the bar of the book and Markdown readers show this button at the same place on the left. The button starts the voice and stops it, and its halo follows the loudness of the voice. The mini player floats over the pages while something is read: `floating.ts` keeps it inside the page area and remembers where the person dragged it, and `reading-language-picker.ts` is its list of languages with flags.
- `audio-export.ts` (`AudioExport`) saves a PDF or a book as an MP3 file. It reads every sentence of the chosen pages first, so the person can edit or close the document while the file is made. `main.ts` gives it a `SpokenDocument`: for a PDF, `pdf-speech.ts` reads its own copy of the file; for a book, `epub-speech.ts` reads the pages that the reader laid out. `audio-options.ts` holds the choices of the export dialog (language, voice, speed, sample), `spoken-length.ts` estimates the length and the time to wait, and `audio-card.ts` shows the progress.
- Chrome, panels, and dialogs are one module each: `toolbar.ts`, `toolbox.ts` (the small panel that holds the tools of the toolbar in a narrow window), `page-sidebar.ts` (page thumbnails or outline, below the bookmarks), `page-grid.ts` (the drag of a page and the box selection in the grid of thumbnails), `panel-section.ts` (the sections of the left panel that fold, and the memory of what is folded), `annotation-list.ts` (the annotations in the left panel, in reading order), `side-tabs.ts`, and the `*-modal.ts` dialogs.
- `tauri-bridge.ts` defines the typed IPC command contract (`IpcCommands`); `backend.ts` defines the higher-level ports (`Backend`, `SettingsHost`) and wires them to Tauri commands so the interface can be tested without Tauri.
- `print-layout.ts` decides where a page goes on the paper. The preview of the print dialog (`print-preview.ts`) and the pages sent to the printer (`print-source.ts`) both use it, so the preview shows what comes out. `print.rs` gives the paper and the margins of the printer, then draws each picture at the place it gets.
- `i18n.ts` holds every interface string in 20 languages.

## Back end (`src-tauri/src/`)

- `commands/` exposes the Tauri commands, grouped by area: `pdf.rs` (save annotations, rearrange, extract, split, straighten, redact, adjust), `security.rs` (password protection), `sign.rs` (certificate signatures and their check), `print.rs`, `compress.rs`, `convert.rs` (Word, Excel, RTF, HTML, text, XML), `ocr.rs`, `book_pdf.rs` (`export_book_pdf`: prints EPUB chapters via `PagePrinter`, extracts heading pages, joins chapters, and writes PDF outlines in one transaction), `files.rs`, `folders.rs`, `dialog.rs`, `shell.rs` (links), `default_reader.rs` (default PDF app), `quick_look.rs`, `read_aloud.rs` (starts and stops the read aloud helper, one for the whole app, and passes its sound to the window that reads), `audio_export.rs` (starts another helper for each MP3 file, one for each window), `update.rs`, `window.rs`.
- `grants.rs` is the security gate: every command that touches a file checks the path against the files and folders the user opened or picked.
- `pdf/` holds the PDF engines on top of [lopdf](https://github.com/J-F-Liu/lopdf): document editing, multi-PDF joining, and book outline assembly (`document.rs`), writing annotations, flattening, forms, redaction, compression, straightening, searchable text over scans (`ocr_layer.rs`), certificate signatures (`pades.rs`, `cert_store.rs`); `webview_print.rs` owns offscreen HTML-to-PDF printing behind `PagePrinter`.
- `convert/` exports text and tables to office formats; `ocr.rs` and `rapid_ocr.rs` recognize text in scans (Windows and macOS system OCR, built-in models on Linux). `winrt.rs` keeps the Windows runtime components loaded for the life of the process, because the `windows` crate caches pointers into them.
- `folders.rs` keeps the list of the folders that the person added, lists them one level at a time, and decides which of their files can be opened ([why](docs/adr/0019-a-folder-gives-read-access.md)).
- `recovery.rs` keeps the recovery copies of unsaved documents, one locked folder per running app, so that the next start finds the ones a crash left behind ([why](docs/adr/0013-recovery-copies-outlive-a-crash.md)).
- `tempfiles.rs` manages temporary working copies and removes them at exit or after a crash.
- `error.rs` returns coded errors (`ErrorCode`) that the interface translates.

## Windows Explorer add-in (`src-tauri/shell-ext/`)

A separate DLL (`ezreader_shell.dll`) that Explorer loads: a thumbnail provider (page 1 of a PDF as its icon) and a preview handler (the pages in the preview pane, also used by PowerToys Peek). It draws pages with the PDF engine built into Windows (`Windows.Data.Pdf`), so nothing is bundled. `npm run build:shell-ext` builds it as part of the Windows build (`tauri.windows.conf.json`). The setup .exe registers it (`src-tauri/windows/installer-hooks.nsh`) and the Store package declares it (`AppxManifest.xml`).

The same crate builds `ezreader-quicklook.exe`, the quick-look helper. It is on by default (*Settings* turns it off) and starts with Windows (a `Run` value for the setup version, a startup task for the Store version). It follows the focus with `SetWinEventHook` and claims Space with `RegisterHotKey` only while File Explorer's file list has focus ([why](docs/adr/0008-quick-look-does-not-hook-the-keyboard.md)); it then reads Explorer's selection (`IShellWindows`) and, for a PDF, opens a window that reuses the preview pane's page column. Any other selection gets its Space back. `ezreader-quicklook.exe --preview <file>` opens the window for one file, for testing.

## Read aloud helper (`src-tauri/voice/`)

A separate program (`ezreader-voice`) that turns text into speech with [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) on the processor ([why](docs/adr/0014-read-aloud-voices-ship-with-the-app.md)). It reads one JSON request per line on its standard input (`speak`, `cancel`) and answers with JSON lines: where each written word ends in the spoken text, then the sound (a line that announces it, followed by its 16-bit samples) (`protocol.rs`). It stops when its input closes. With `--mp3 <file> --speed <speed>`, it writes the sound to an MP3 file with [LAME](https://lame.sourceforge.io) instead ([why](docs/adr/0015-mp3-files-are-made-with-lame.md)): it reads `speak` and `pause`, answers after each sentence, and ends at `finish`. If its input closes before that, it deletes the file (`mp3.rs`; `stretch.rs` changes the speed and keeps the pitch).

- `text.rs` writes a sentence the way it is said, because the models only know ordinary prose: a digit, a title in capitals or an unknown character spoils the rest of the sentence. `roman.rs` reads "Chapitre IV" and "Louis XIV", `capitals.rs` titles in capitals, `addresses.rs` web and mail addresses and file names, `units.rs` "5 km/h" and "5 mg/kg/day" in the seven languages (one line for each unit in `units.txt`), `shorthand.rs` dates, times, fractions and abbreviations, and `numbers.rs` writes the digits that are left. Spanish, German, Italian, Portuguese and Dutch have their own rules in `europe.rs` and `counting.rs`. The last step removes the characters that the model of the language does not know.
- Broken characters are mended before that, in the app (`src/mend-letters.ts`): accents stored apart from their letter, and the joined letters of Calibri. *Microsoft Print to PDF* stores the number of the glyph instead of the letters, so "cette" comes out as "ceƩe".
- Some PDFs have no table from glyph numbers to letters: they look right, but their text is noise. `src/garbled-text.ts` finds such a page. Read aloud, search and text selection then use the recognized picture of the page, as for a scan. `src/ocr-language.ts` recognizes a page again when its text shows that the first language was wrong.
- `src/reading-language.ts` guesses the language from the common words of the text. It also knows the common words of languages without a voice, so that Read aloud does not read Catalan with a Spanish voice.
- `engine.rs` runs the model and sends the sound while it is made. `pack.rs` reads the voice files. Only one language is in memory at a time.
- `scripts/build-voice.mjs` (`npm run build:voice`) builds the helper, then makes the voice files in `src-tauri/voice/pack/` from the models listed in `originals.json` and the voices in `recorded/`, and checks that every voice speaks. The setup .exe and the Store package put them in `voices/` next to the app, the AppImage in `usr/lib/EzReader/voices/` and the disk image in `Contents/Resources/voices/`. On macOS the script joins an Intel and an Apple Silicon program into one.

## Data flow

1. The user opens a file (dialog, drag and drop, command line). The back end records it in the grants and returns its bytes; PDF.js renders it.
2. Edits (annotations, page changes, form values) live in the interface sessions until the user saves.
3. On save, the interface sends the edits to a command; the Rust engine writes a new PDF with lopdf and replaces the file.

## Build and release

- `npm run tauri build` produces the app for the current platform; GitHub Actions builds Windows (installer, MSIX), Linux (AppImage) and the macOS universal `.dmg` for each release and attaches them all to the same GitHub release, under names without a version ([ADR 0016](docs/adr/0016-release-files-have-short-fixed-names.md)).
- The AppImage is built on Ubuntu 24.04, not on the latest one: it only starts on systems with the same glibc or a later one. The workflow fails if a file of the AppImage needs more than glibc 2.39.
- Releases come only from the *Bump & Release* and *Release* workflows. [docs/pipeline.md](docs/pipeline.md#a-release) shows their steps. See also [SECURITY.md](.github/SECURITY.md#how-ezreader-is-checked) and [GOVERNANCE.md](.github/GOVERNANCE.md#releases).

## Tests

[docs/pipeline.md](docs/pipeline.md) tells when each test runs, and where to put the test of a new feature.

| Layer | Where | Run with |
|-------|-------|----------|
| Interface unit tests | `src/__tests__/` | `npm test` (Vitest) |
| Interface flows in a browser (coverage) | `tests/ui/` | `npm run test:ui` (Playwright, Tauri stubbed) |
| Rust unit tests | `#[cfg(test)]` modules next to the code | `cargo test` |
| Explorer add-in | `src-tauri/shell-ext/` | `cargo test --manifest-path src-tauri/shell-ext/Cargo.toml` (Windows) |
| Read aloud helper | `src-tauri/voice/` | `cargo test --manifest-path src-tauri/voice/Cargo.toml` |
| Hostile input and PDF corpus | `src-tauri/src/hostile_input_tests.rs`, `corpus_tests.rs` | `cargo test` |
| End-to-end on the real app | `tests/e2e/` | `npm run test:e2e` |
| Load test | `tests/perf/` | `npm run test:perf` |
| Voice stress test | `tests/perf/voice.mjs` | `npm run test:perf:voice` (Windows, after `npm run build:voice`) |
| Fuzzing | `src-tauri/fuzz/` | `cargo fuzz run <target>`, after you copy `src-tauri/Cargo.lock` into `src-tauri/fuzz/` |
