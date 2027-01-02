import { createMessages } from "./messages";
import { setUpCompress } from "./compress-flow";
import { DerivedFiles } from "./derived-files";
import { AudioExport, type SpokenDocument } from "./audio-export";
import type { ReadAloudPlayer } from "./read-aloud-player";
import { setUpExport } from "./export-flow";
import { LiveText } from "./live-text";
import { withPdfFile } from "./pdf-file-render";
import { tauriBackend, type Feedback } from "./backend";
import { fileNameOf } from "./file-paths";
import { mountWelcomeDots } from "./welcome-dots";
import { mountWelcomeFit } from "./welcome-fit";
import { pdfjsLib } from "./pdfjs";
import { WelcomePrefs } from "./welcome-prefs";
import { UpdateBadge } from "./update-badge";
import { UpdateToast } from "./update-toast";
import { PdfViewer, PdfPageView } from "./pdf-viewer";
import { documentFingerprint, readWatermarkDots, renderPagePreview, renderRedactedPages, renderStraightenedPages, renderWatermarkedImages, renderWatermarkedPages } from "./pdf-file-render";
import { WatermarkModal } from "./watermark-modal";
import { IdentifyModal } from "./identify-modal";
import { setUpCopyTracking } from "./copy-tracking";
import { AdjustView, type PageSetting } from "./adjust-view";
import { Toolbar, type AppMode, type ReaderTool } from "./toolbar";
import { Presentation } from "./presentation";
import { CompressModal } from "./compress-modal";
import { ExportModal } from "./export-modal";
import { recognizeInItsLanguage } from "./ocr-language";
import { OcrModal, savedLanguage as ocrLanguage } from "./ocr-modal";
import { PasswordModal } from "./password-modal";
import { PrintModal } from "./print-modal";
import { PdfPrintSource, renderForPrint } from "./print-source";
import { SignatureModal } from "./signature-modal";
import { SignCertModal } from "./sign-cert-modal";
import { SignatureBanner } from "./signature-banner";
import { SignatureStore } from "./signature-store";
import { SignaturePlacement } from "./signature-placement";
import { SettingsModal, applyPageBrightness, loadSettings } from "./settings";
import { saveChangesDialog } from "./confirm-dialog";
import { askWhatToClose } from "./close-choice";
import { offerRecovery } from "./recovery-offer";
import { OpeningChoice } from "./opening-choice";
import { WelcomeTour, type TourStep } from "./welcome-tour";
import { PageSidebar } from "./page-sidebar";
import { bookmarkLabels } from "./bookmarks";
import { DocSearch } from "./doc-search";
import { PdfSearch } from "./pdf-search";
import { formatPageRange } from "./page-range";
import { buildPageAdjustments } from "./page-adjustment";
import { SplitModal } from "./split-modal";
import { getTranslations, applyTranslationsToDOM, fmt } from "./i18n";
import { DocWorkspace, type Place } from "./doc-workspace";
import { folderTree } from "./folder-tree";
import { OpenFolder, type SavedFolder } from "./open-folder";
import { WorkspaceTabs } from "./workspace-tabs";
import { ActiveDocument, uniqueTempName, isMicrosoftPrintToPdf, type ParkedDocument } from "./document-session";
import { AnnotationWorkbench } from "./annotation-editor";
import {
  type Annotation,
  type RgbColor,
  CSS_UNITS,
} from "./models";
import { StampStore } from "./stamp-store";
import { pictureKind, StampMakerModal } from "./stamp-maker-modal";
import { backgroundColorFrom, matchPdfFont, textColorFrom } from "./font-match";
import { setSelectionPillLabels, type CanvasOverlay, type PageTextItem } from "./canvas-overlay";
import { colorName } from "./tool-row";
import { RedactFinder, type RedactTarget } from "./redact-finder";
import { fitWithin, isImagePath, openKind, type Picture } from "./pictures";
import {
  openPagesDialog,
  openDocumentDialog,
  openDocumentsDialog,
  picturesToNewPdf,
  getPageCount,
  listSystemFonts,
  listPdfFonts,
  savePdfDialog,
  loadPictureFile,
  loadSvgFile,
  openStampDialog,
  saveAnnotatedPdf,
  stripAnnotationStreams,
  ocrImage,
  ocrLanguages,
  openForDisplay,
  getStartupArgs,
  printPages,
  printerSheet,
  extractPdfPages,
  openPagesInNewWindow,
  extractPagesToTemp,
  rearrangePages,
  splitPdf,
  pickDirectoryDialog,
  redactPages,
  watermarkPages,
  straightenPages,
  embedOcrText,
  renameFile,
  fileIdentity,
  openImageDialog,
  openImagesDialog,
  adjustPages,
  encryptPdf,
  decryptPdf,
  inspectPdfSignatures,
  signPdfWithCertificate,
  tempTag,
  setResizeBorder,
  isDefaultPdfReader,
  checkForUpdate,
  installUpdate,
  prepareUpdate,
  registerPdfHandler,
  registerPrintVerb,
  unregisterPdfHandler,
  openDefaultAppsSettings,
  quickLookState,
  tabDragEnd,
  moveTab,
  saveRecovery,
  clearRecovery,
  listRecoveries,
  restoreRecovery,
  discardRecovery,
  savedFolders,
  pickFolder,
  saveFolder,
  forgetFolder,
  listFolder,
  openFolderFile,
  type StartupArgs,
} from "./tauri-bridge";
import { AnnotationClipboard, copyable } from "./annotation-clipboard";
import { isLinux, isMac, macShortcuts } from "./platform";
import { SideTabs } from "./side-tabs";
import { AnnotationList } from "./annotation-list";
import { highlightedText } from "./highlight-text";
import { ContextMenu, type ContextItem } from "./context-menu";
import { ICON_FOLDER_OPEN, ICON_PLUS } from "./icons";
import { currentMonitor, getCurrentWindow } from "@tauri-apps/api/window";
import { LogicalSize, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/dpi";
import { a4WelcomeWindow, keepCentred, pageFitScale, planWindowFit } from "./window-fit";
import { mountWelcomeCards } from "./welcome-cards";
import { mountWelcomeMotion } from "./welcome-motion";
import { mountWindowControls } from "./window-controls";
import { menuOwnsKey, type OpenReader } from "./mac-menu";
import { InfoPanel } from "./info-panel";
import { SmoothWheelScroller, normalizeWheelDelta } from "./wheel-scroll";
import { tempDir, basename } from "@tauri-apps/api/path";
import { ask } from "@tauri-apps/plugin-dialog";
import { ViewZoom, wheelFactor } from "./view-zoom";
import { EpubReader } from "./epub-reader";
import { PdfReadAloud } from "./pdf-read-aloud";
import { WebPageReader } from "./web-page-reader";
import { openBook, type BookReader, type SpokenReaderDeps } from "./books";
import type { Spread } from "./view-controls";
import { codeLanguage } from "./code-files";
import { EpubError, type Book } from "./epub-book";
import { SharedDocument, type ParkedTab } from "./shared-document";
import { convertFileSrc } from "@tauri-apps/api/core";
import { openUrl as openExternalUrl, openFileInNewWindow as openInNewWindow, inflateRaw, canPrintHtmlToPdf, exportBookPdf, audioHost, voiceHost } from "./tauri-bridge";
import { bookToPdf } from "./epub-pdf";
import { setInflateFallback } from "./epub-zip";
import { formatDate } from "./date-format";

const appWindow = getCurrentWindow();
let unlistenClose: (() => void) | null = null;
let guardRegistering = false;

const viewerScroll = document.getElementById("viewer-scroll")!;
const viewer = new PdfViewer();
const recognizePage = recognizeInItsLanguage(ocrImage, ocrLanguages);
const readScannedText = (data: string) => recognizePage(data, ocrLanguage());
viewer.liveText.setRecognizer(readScannedText);
const toolbar = new Toolbar();
const passwordModal = new PasswordModal();
const settingsModal = new SettingsModal();
const messages = createMessages(() => settingsModal.getSettings().language);
const { msg, errText } = messages;

const feedback: Feedback = {
  notify: (text, isError) => showToast(text, isError),
  ask: (text, title) => ask(text, title === undefined ? { kind: "warning" } : { title, kind: "warning" }),
};

let tempPrefix: Promise<[string, string]> | null = null;

async function newTempPath(suffix: string): Promise<string> {
  tempPrefix ??= Promise.all([tempDir(), tempTag()]);
  const [dir, tag] = await tempPrefix;
  return uniqueTempName(dir, tag, suffix);
}

const activeDoc = new ActiveDocument(
  {
    saveAnnotated: saveAnnotatedPdf,
    redact: async (input, output, redactions) => {
      const marks = redactions.map((r) => ({
        page: r.page,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        ...(r.shape ? { shape: r.shape } : {}),
        ...(r.points ? { points: r.points } : {}),
        ...(r.text ? { text: r.text } : {}),
      }));
      const terms = [...new Set(redactions.map((r) => r.text?.trim()).filter((t): t is string => !!t))];
      const fallback = await redactPages(input, output, [], marks, terms);
      if (fallback && fallback.length > 0) {
        const need = new Set(fallback);
        const rasterMarks = redactions.filter((r) => need.has(r.page));
        const rendered = await renderRedactedPages(input, rasterMarks);
        const left = await redactPages(input, output, rendered, marks, terms);
        if (left.length > 0) throw new Error(`Redaction incomplete on page ${left.join(", ")}`);
      }
    },
    tempPath: newTempPath,
    encrypt: encryptPdf,
    openForDisplay,
    decrypt: decryptPdf,
    renameFile,
    savePdfDialog,
    saveRecovery,
    clearRecovery,
    picturesToNewPdf,
    rearrangePages,
    pageCountOf: getPageCount,
    readPicture,
    askUnsaved: saveChangesDialog,
    passwords: passwordModal,
    messages,
    ui: feedback,
  },
  {
    toolbar,
    isLoaded: () => viewer.isLoaded(),
    pageCount: () => viewer.pageCount,
    currentPage: () => viewer.currentPage,
    goToPage: (page, instant) => {
      if (instant) viewer.goToPage(page, "instant");
      else viewer.goToPage(page);
    },
    loadViewer: async (displayPath, reload) => {
      pdfReadAloud.player.stop();
      if (reload) await viewer.reload(displayPath);
      else await viewer.load(displayPath);
      showThumbnails(reload);
      hideBlankPages();
      toolbar.setLoaded(true);
      workbench.setLoaded(true);
      syncRedactions();
      toolbar.updateZoom(viewer.scale);
    },
    closeViewer: async () => {
      if (infoPanel.isOpen) { infoPanel.close(); toolbar.setInfoOpen(false); }
      pdfReadAloud.player.stop();
      pdfSearch.clear();
      pageSidebar.clear();
      await viewer.close();
      toolbar.setLoaded(false);
      workbench.setLoaded(false);
      showBlankPage();
    },
    dropSelection: () => workbench.dropSelection(),
    cancelPlacement: () => { signaturePlacement.cancel(); },
    syncOverlays: () => syncAllPageOverlays(),
    captureView: () => ({
      scale: viewer.scale,
      fitMode: zoom.fitMode,
      page: viewer.currentPage,
      scrollTop: viewerScroll.scrollTop,
      scrollLeft: viewerScroll.scrollLeft,
    }),
    restoreView: async (snapshot) => {
      await zoom.restore(snapshot.fitMode, snapshot.scale);
      viewerScroll.scrollTop = snapshot.scrollTop;
      viewerScroll.scrollLeft = snapshot.scrollLeft;
    },
    afterOpen: async () => {
      await showOpenedDocument();
      void offerTour();
    },
    refreshInfo: async () => {
      if (infoPanel.isOpen) await showInfo();
    },
    setPageSelection: (pages) => pageSidebar.setSelection(pages),
    setSidebarBusy: (busy) => pageSidebar.setBusy(busy),
    showProtected: (on) => workbench.setProtected(on),
    onDirtyChange: (dirty, displayName) => {
      if (!openReader()) toolbar.setDocTitle(displayName, dirty);
      docs.sync();
      void registerCloseGuard();
    },
    onSourceChange: (path) => void signatureBanner.follow(path, inspectPdfSignatures),
    showBookmarks: (pages, names) => {
      viewer.setBookmarks(pages);
      pageSidebar.setBookmarks(pages, names);
    },
    confirmBreakingSignatures: async () => {
      if (!signatureBanner.hasSignatures) return true;
      const t = getTranslations(settingsModal.getSettings().language);
      return feedback.ask(t.sigInvalidateConfirm ?? "This PDF has a digital signature. Saving changes will invalidate existing signatures. Continue?");
    },
  },
);

const shownDocument = new SharedDocument<ParkedDocument>(activeDoc.asWorkspaceSource(), {
  current: () => openReader(),
  readerFor: (book) => (book.scrolls ? webPageReader : epubReader),
  load: readBook,
  failed: (path, err) => showToast(bookFailure(path, err), true),
  canLeave: () => {
    if (!audioExport.needsDocument) return true;
    showToast(msg("msgAudioBusy"), true);
    return false;
  },
});

const docs = new DocWorkspace<ParkedTab<ParkedDocument>>(shownDocument, {
  render: () => {
    sideTabs.render(docs.files, docs.active?.id ?? null, docs.place);
    workspaceTabs.render(docs.folders, docs.place, (folder) => docs.unsavedIn(folder).length > 0);
    showBlankPage();
  },
  dirtyChanged: () => activeDoc.setDirty(activeDoc.isDirty),
}, samePath);

const menubarRow = document.getElementById("menubar-row")!;
const setTitleBarDropTarget = (on: boolean): void => { menubarRow.classList.toggle("tab-drop-target", on); };

const sideTabs = new SideTabs({
  activate: (id) => void docs.switchTo(id),
  close: (id) => void docs.close(id),
  move: (id, index) => docs.move(id, index),
  detach: (id, x, y) => void detachTab(id, x, y),
  open: () => void openFiles(),
  rename: (_id, stem) => toolbar.dispatch({ type: "rename", stem }),
  putAway: () => void docs.putAway(),
}, (folder) => folderTree(folder, docs.unsavedIn(folder), samePath, {
  openFile: (path) => void openWorkspaceFile(folder, path),
  toggle: (path) => void unfold(folder, path),
}));

let saved: readonly SavedFolder[] = [];
const showFolders = (folders: readonly SavedFolder[]): void => { saved = folders; };
void appWindow.listen<SavedFolder[]>("folders-changed", ({ payload }) => showFolders(payload)).catch(() => {});
void savedFolders().then(showFolders).catch(() => {});

const workspaceTabs = new WorkspaceTabs({
  home: () => void docs.goTo(null),
  menu: (button) => ctxMenu.drop(button, workspaceMenu()),
  show: (folder) => void docs.goTo(folder),
  close: (folder) => { if (toolbar.allowed()) void docs.closeFolder(folder); },
});
menubarRow.append(workspaceTabs.el);

function workspaceMenu(): ContextItem[] {
  const t = getTranslations(settingsModal.getSettings().language);
  const label = t.folderForget ?? "Remove from the list";
  return [
    { heading: t.workspaces ?? "Workspaces" },
    ...saved.map((folder) => ({
      label: folder.name,
      icon: ICON_FOLDER_OPEN,
      run: () => void openWorkspace(folder),
      remove: { label, run: () => void forgetFolder(folder.path).catch((err) => showToast(errText(err), true)) },
    })),
    "sep",
    { label: t.folderAdd ?? "Add a workspace…", icon: ICON_PLUS, run: () => void addWorkspace() },
  ];
}

async function addWorkspace(): Promise<void> {
  const folder = await pickFolder();
  if (folder) await openWorkspace(folder);
}

async function unfold(folder: OpenFolder, path: string): Promise<void> {
  try { await folder.toggle(path); } catch (err) { showToast(msg("msgOpenFailed", { err: errText(err) }), true); }
  docs.render();
}

async function openWorkspace(saved: SavedFolder): Promise<void> {
  const open = docs.folderAt(saved.path);
  if (open) { await docs.goTo(open); return; }
  try {
    const folder = await OpenFolder.open(saved, listFolder);
    await docs.settled();
    const shown = shownDocument.isOpen() ? shownDocument.fileOf(null) : null;
    folder.current = shown && await folder.reveal(shown, samePath).catch(() => null);
    await docs.goTo(folder);
    if (docs.place === folder && !docs.active && folder.readme) await openWorkspaceFile(folder, folder.readme);
  } catch (err) {
    showToast(msg("msgOpenFailed", { err: errText(err) }), true);
  }
}

let workspaceRequest = 0;

async function openWorkspaceFile(folder: OpenFolder, path: string): Promise<void> {
  const request = ++workspaceRequest;
  try {
    await openFolderFile(path);
    if (docs.place !== folder) return;
    await openOnce(path, async () => {
      if (!await opensInReader(path)) {
        await docs.openIn(folder, () => activeDoc.openPdf(path), fileNameOf(path), "pdf");
        return;
      }
      const book = await readBook(path);
      if (request === workspaceRequest) await docs.openIn(folder, () => shownDocument.openReading(path, book), fileNameOf(path), book.scrolls ? "page" : "book");
    }, folder);
  } catch (err) {
    showToast(bookFailure(path, err), true);
  }
}

async function openIfFolder(path: string): Promise<boolean> {
  if (/\.(pdf|epub|cbz)$/i.test(path)) return false;
  const folder = await saveFolder(path).catch(() => null);
  if (folder) await openWorkspace(folder);
  return folder !== null;
}

const workspacePage = document.getElementById("workspace-page")!;
workspacePage.innerHTML = `${ICON_FOLDER_OPEN}<p></p>`;

function hideBlankPages(): void {
  setWelcomeVisible(false);
  workspacePage.classList.add("hidden");
}

function showBlankPage(): void {
  const { place, active } = docs;
  document.getElementById("app")!.classList.toggle("nothing-open", docs.count === 0);
  if (active && !shownDocument.isOpen()) return;
  setWelcomeVisible(!active && !place);
  if (active || !place) workspacePage.classList.add("hidden");
  else showWorkspacePage(place);
}

function showWorkspacePage(folder: OpenFolder): void {
  workspacePage.classList.remove("hidden");
  const t = getTranslations(settingsModal.getSettings().language);
  workspacePage.querySelector("p")!.textContent = folder.isEmpty
    ? t.folderEmpty ?? "This folder has no file that EzReader can open."
    : t.folderChoose ?? "Choose a file in the list on the left.";
}

window.addEventListener("focus", () => {
  const folder = docs.place;
  if (folder) void folder.refresh().then((changed) => { if (changed) docs.render(); }).catch(() => {});
});

const overlayOf = (ann: Annotation) => viewer.pageViews.find((p) => p.pageNum === ann.page)?.builtOverlay ?? null;
const workbench = new AnnotationWorkbench(activeDoc.annotations, {
  redraw: (page) => viewer.pageViews.find((p) => p.pageNum === page)?.builtOverlay?.redrawCommitted(),
  fitTextWidth: (ann) => viewer.pageViews.find((p) => p.pageNum === ann.page)?.overlay.fitCoverWidth(ann) ?? ann.width,
  canSwitch: () => toolbar.allowed(),
  onEvent: (e) => toolbar.dispatch(e),
  moveBar: (change) => viewer.changeTopInset(change),
  duplicate: (ann) => { overlayOf(ann)?.placeCopy(structuredClone(ann), 1); },
  copyWords: async (ann) => await overlayOf(ann)?.copyWords(ann) ?? false,
  onStyleSync: () => {
    for (const pv of viewer.pageViews) pv.builtOverlay?.refreshStyle();
  },
});
const tools = workbench.tools;
const toolState = workbench.state;
toolbar.addGuard(() => workbench.allowSwitch());
const compressModal      = new CompressModal();
const watermarkModal     = new WatermarkModal();
const identifyModal      = new IdentifyModal();
const exportModal        = new ExportModal();
const ocrModal = new OcrModal({
  pageCount: () => (viewer.isLoaded() ? viewer.pageCount : 0),
  currentPage: () => viewer.currentPage,
  materialize: () => activeDoc.materialize({ annotations: false }),
  renderPage: ocrPicture,
  languages: ocrLanguages,
  recognize: ocrImage,
  pickPicture: async () => {
    const path = await openImageDialog();
    if (!path) return null;
    const pic = await loadPictureFile(path);
    const mime = pic.data.startsWith("/9j/") ? "image/jpeg" : "image/png";
    return { dataUrl: `data:${mime};base64,${pic.data}`, name: fileNameOf(path) };
  },
  copy: (text) => navigator.clipboard.writeText(text),
  errText: (err) => messages.errText(err),
  embedSearchable: async (layers) => {
    if (!activeDoc.isOpen || activeDoc.refuseIfProtected()) return false;
    return activeDoc.applyPageTransform(async (input) => {
      const out = await newTempPath("ocr.pdf");
      await embedOcrText(input, out, layers);
      return out;
    }, { kind: "adjust" });
  },
});
const printModal         = new PrintModal();
const sigStore           = new SignatureStore();
const sigModal           = new SignatureModal(sigStore);
const signCertModal      = new SignCertModal();
const signatureBanner    = new SignatureBanner();
const signaturePlacement = new SignaturePlacement({
  scrollEl: viewerScroll,
  overlayOf: (page) => viewer.pageViews.find((p) => p.pageNum === page)?.overlay ?? null,
  started: () => {
    updateHandMode();
    showToast(msg("msgPlaceSignature"));
  },
  ended: () => {
    workbench.setActiveSignature(null);
    updateHandMode();
  },
  placed: () => {
    if (toolState.tool !== "select") workbench.clearActiveTool();
  },
});
const splitModal         = new SplitModal();
const pageSidebar        = new PageSidebar(document.getElementById("page-sidebar")!);
const sidebarEl          = document.getElementById("page-sidebar")!;
sidebarEl.prepend(sideTabs.el);

function placeSideTabs(): void {
  const panel = openReader()?.panel.el ?? sidebarEl;
  if (sideTabs.el.parentElement !== panel) panel.prepend(sideTabs.el);
}
const annotationList     = new AnnotationList({
  list: () => activeDoc.annotations.all(),
  selected: () => tools.selected,
  locked: () => activeDoc.isProtected,
  pick: (ann) => pickAnnotation(ann),
  remove: (ann) => workbench.removeAnnotation(ann),
  textUnder: async (ann) => {
    const page = await viewer.document?.getPage(ann.page);
    return (page && await highlightedText(page, ann.rects))
      || (viewer.pageViews.find((p) => p.pageNum === ann.page)?.builtOverlay?.highlightText(ann) ?? "");
  },
});
pageSidebar.addSection(annotationList.el);
activeDoc.annotations.onContentChange(() => annotationList.refresh());
tools.onSelect((ann) => annotationList.setSelected(ann));
const docSearch          = new DocSearch();
const pdfSearch          = new PdfSearch(docSearch, {
  currentPage: () => viewer.currentPage,
  highlight: (query, match, scroll) => viewer.setSearch(query, match?.page, match?.index, scroll),
  showHits: (hits) => pageSidebar.setHits(hits),
  setStatus: (text, nothingFound) => toolbar.search.setStatus(text, nothingFound),
  text: (key) => {
    const t = getTranslations(settingsModal.getSettings().language);
    return key === "searching" ? t.sbSearching ?? "Searching…" : t.sbSearchNone ?? "No results";
  },
});
docSearch.setFallback((page) => viewer.liveText.readWords(page));
const appEl              = document.getElementById("app")!;
const adjustView         = new AdjustView(appEl, applyAdjust, () => {
  appEl.classList.remove("adjusting");
  toolbar.setBlocker(null);
});
document.getElementById("viewer-area")!.before(signatureBanner.el);
document.getElementById("viewer-area")!.after(adjustView.el);
workbench.mount(document.getElementById("context-toolbar")!, document.getElementById("viewer-area")!);

const stampStore = new StampStore();
const stampMaker = new StampMakerModal(async () => {
  try {
    const path = await openStampDialog();
    if (!path) return null;
    const name = path.split(/[\\/]/).pop() ?? path;
    if (/\.svg$/i.test(path)) return { name, kind: "svg", data: await loadSvgFile(path) };
    const pic = await loadPictureFile(path);
    return { name, kind: pictureKind(pic.data), data: pic.data };
  } catch (err) {
    showToast(msg("msgImageFailed", { err: errText(err) }), true);
    return null;
  }
});
function refreshStamps(): void {
  workbench.setStamps(stampStore.getAll());
  workbench.setStampSizes(stampStore.sizes);
}
refreshStamps();
stampMaker.onCreate((s) => {
  const stamp = stampStore.add(s.name, s.dataUrl, s.ratio);
  if (!stamp) {
    stampMaker.showError(stampStore.full
      ? msg("msgStampsFull", { n: StampStore.MAX })
      : msg("msgStampFailed", { err: "storage full" }));
    return;
  }
  stampMaker.close();
  refreshStamps();
  workbench.useStamp(stamp.id);
  showToast(msg("msgStampAdded"));
});
let installedFonts: string[] = [];
void listSystemFonts().then((names) => {
  installedFonts = names ?? [];
  workbench.setSystemFonts(installedFonts);
}).catch(() => {});

function revealAnnotation(overlay: CanvasOverlay, ann: Annotation): void {
  const area = viewerScroll.getBoundingClientRect();
  const origin = overlay.screenRect.top;
  const height = "height" in ann ? ann.height ?? 0 : 0;
  const edges = [ann.y, ann.y + height].map((y) => origin + overlay.toCanvas(ann.x, y)[1]);
  const [top, bottom] = [Math.min(...edges), Math.max(...edges)];
  if (top < area.top || bottom > area.bottom) viewerScroll.scrollBy({ top: (top + bottom - area.top - area.bottom) / 2, behavior: "instant" });
}

function pickAnnotation(ann: Annotation): void {
  if (!activeDoc.annotations.has(ann)) return;
  if (toolState.tool !== "select") workbench.clearActiveTool();
  if (ann.page !== viewer.currentPage) viewer.goToPage(ann.page, "instant");
  let tries = 60;
  const attempt = (): void => {
    const pv = viewer.pageViews.find((p) => p.pageNum === ann.page);
    if (pv?.rendered) {
      pv.overlay.select(ann);
      if (tools.selected === ann) {
        revealAnnotation(pv.overlay, ann);
        return;
      }
    }
    if (--tries > 0) requestAnimationFrame(attempt);
  };
  attempt();
}

const clipboard = new AnnotationClipboard();

function typingInField(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
}

const FIELD_COMMANDS: ReadonlySet<string> = new Set(["open", "save", "save-as", "print", "find"]);

function inPageOrToolField(): boolean {
  return !!document.activeElement?.closest(".form-field, .opt-panel");
}

function copyableSelection(): Annotation | null {
  const ann = tools.selected;
  if (!ann || !activeDoc.annotations.has(ann) || !copyable(ann) || typingInField()) return null;
  return window.getSelection()?.isCollapsed === false ? null : ann;
}

function copyAnnotation(): boolean {
  const ann = copyableSelection();
  if (!ann) return false;
  void navigator.clipboard.writeText(clipboard.copy(ann)).catch(() => {});
  return true;
}

function pasteAnnotation(): void {
  if (activeDoc.refuseIfProtected() || !toolbar.allowed()) return;
  toolbar.setMode("annotate");
  if (toolbar.currentMode !== "annotate") return;
  const pv = viewer.pageViews.find((p) => p.pageNum === viewer.currentPage);
  const next = pv ? clipboard.next(pv.pageNum) : null;
  if (!pv || !next) return;
  if (toolState.tool !== "select") workbench.clearActiveTool();
  pv.overlay.placeCopy(next.ann, next.steps);
}

function duplicateAnnotation(): void {
  const ann = copyableSelection();
  const pv = ann && viewer.pageViews.find((p) => p.pageNum === ann.page);
  if (ann && pv) pv.overlay.placeCopy(structuredClone(ann), 1);
}

function selectedPageText(): string {
  const selection = window.getSelection();
  const from = selection?.anchorNode;
  const layer = (from instanceof Element ? from : from?.parentElement)?.closest(".page-text-layer");
  return layer && !typingInField() ? selection!.toString() : "";
}

document.addEventListener("copy", (e) => {
  const ann = copyableSelection();
  const text = ann ? clipboard.copy(ann) : selectedPageText();
  if (!text || !e.clipboardData) return;
  e.preventDefault();
  e.clipboardData.setData("text/plain", text);
});

const openCompress = setUpCompress({
  session: activeDoc,
  modal: compressModal,
  refuse: () => activeDoc.refuseIfProtected(),
  messages,
  ui: feedback,
  backend: tauriBackend,
});

const redactFinder = new RedactFinder(activeDoc.annotations, () => viewer.document);
let redactSearched = "";

async function showRedactMatches(query: string): Promise<void> {
  const found = query ? await redactFinder.matches({ query }).catch(() => null) : { count: 0, marks: [] };
  if (!found || query !== workbench.redactQuery) return;
  const hidden = redactFinder.isHidden(found);
  workbench.setRedactMatches(query, found.count, hidden);
  const lit = toolState.tool === "redact-text" && !hidden ? query : "";
  if (lit === redactSearched) return;
  redactSearched = lit;
  viewer.setSearch(lit);
}

async function redactAll(target: RedactTarget, hide: boolean): Promise<void> {
  if (!viewer.document || activeDoc.refuseIfProtected()) return;
  const found = await redactFinder.matches(target);
  const marks = hide ? redactFinder.hide(found) : redactFinder.show(found);
  const pages = new Set(marks.map((mark) => mark.page));
  for (const pv of viewer.pageViews) if (pages.has(pv.pageNum)) pv.builtOverlay?.redrawCommitted();
  syncRedactions();
  if (!hide) return;
  if (found.count === 0) { showToast(msg("msgRedactNoMatches")); return; }
  if (pages.size > 0 && !pages.has(viewer.currentPage)) viewer.goToPage(Math.min(...pages));
  showToast(found.count === 1 ? msg("msgRedactMarkedOne") : msg("msgRedactMarkedMany", { n: String(found.count) }));
}

function syncRedactions(): void {
  workbench.setHiddenPatterns(redactFinder.hiddenPatterns);
  void showRedactMatches(workbench.redactQuery);
}
activeDoc.annotations.onContentChange(syncRedactions);

const { openWatermark, openIdentify } = setUpCopyTracking({
  session: activeDoc,
  watermarkModal,
  identifyModal,
  refuse: () => activeDoc.refuseIfProtected(),
  messages,
  ui: feedback,
  backend: tauriBackend,
  pdf: {
    renderPreview: renderPagePreview,
    renderWatermarkedPages,
    renderWatermarkedImages,
    watermarkPages,
    fingerprint: documentFingerprint,
    readDots: (input, pages) => readWatermarkDots(input, pages),
  },
  today: () => {
    const { dateFormat, language } = settingsModal.getSettings();
    return formatDate(new Date(), dateFormat, language);
  },
  formatDate: (iso) => new Date(iso).toLocaleString(settingsModal.getSettings().language || undefined, { dateStyle: "medium", timeStyle: "short" }),
  pages: () => ({ current: viewer.currentPage, total: viewer.pageCount }),
});

let canReadAloud = false;
let canConvertBooks = false;

function hush(player: ReadAloudPlayer): Promise<void> {
  player.stop();
  return player.reading.atRest;
}

function spokenPdf(): SpokenDocument | null {
  const onScreen = pdfReadAloud.textOnScreen();
  return onScreen && {
    onScreen,
    read: async (use) => withPdfFile(await activeDoc.materialize({ annotations: false }), (doc) => {
      const scans = new LiveText(readScannedText);
      return use(pdfReadAloud.textOf(doc, (page) => scans.read(page, page.rotate, () => true)));
    }),
    quiet: () => hush(pdfReadAloud.player),
  };
}

function spokenBook(): SpokenDocument | null {
  const onScreen = epubReader.textOnScreen();
  return onScreen && { onScreen, read: (use) => use(onScreen), quiet: () => hush(epubReader.readAloud) };
}

const audioExport = new AudioExport({
  document: () => (openReader() ? spokenBook() : spokenPdf()),
  language: () => settingsModal.getSettings().language,
  host: { ...voiceHost, ...audioHost },
  backend: tauriBackend,
  messages,
  ui: feedback,
});

const exportFlow = setUpExport({
  session: activeDoc,
  viewer,
  modal: exportModal,
  audio: () => (canReadAloud ? audioExport : null),
  book: () => {
    const reader = openReader();
    return reader ? {
      stem: bookStem(reader),
      pageCount: epubReader.pageCount,
      hasText: reader === epubReader && epubReader.hasText,
      canConvert: canConvertBooks,
      toPdf: convertEpubToPdf,
    } : null;
  },
  pendingRename: () => activeDoc.pendingName,
  messages,
  ui: feedback,
  backend: tauriBackend,
});

const derivedFiles = new DerivedFiles({
  doc: activeDoc,
  docStem: () => exportFlow.docStem(),
  messages,
  ui: feedback,
  backend: tauriBackend,
});

function pageRoom(): { width: number; height: number } {
  const scroll = document.getElementById("viewer-scroll")!;
  const horizontal = viewer.scrollMode === "horizontal";
  const bar = scrollbarSize();
  return {
    width: scroll.offsetWidth - bar,
    height: scroll.offsetHeight + viewer.topInset - (horizontal ? bar : 0),
  };
}

const zoom = new ViewZoom(viewer, {
  showFitMode: (mode) => toolbar.updateFitMode(mode),
  showZoom: (scale) => toolbar.updateZoom(scale),
  room: pageRoom,
  page: firstPageShown,
  center: viewerCenter,
  pixelsPerInch: () => settingsModal.getSettings().pxPerInch,
});

function applyDefaultZoom(): Promise<void> {
  return zoom.applyPreference(settingsModal.getSettings().defaultZoom);
}

function firstPageShown(): { width: number; height: number } {
  return { width: viewer.pageWidthPt, height: viewer.pageHeightPt };
}

let autoFitWindow = true;

function scrollbarSize(): number {
  const probe = document.createElement("div");
  probe.style.cssText = "position:absolute;visibility:hidden;width:100px;height:100px;overflow:scroll;";
  document.body.append(probe);
  const size = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  return size;
}

async function fitWindowToWelcome(): Promise<void> {
  if (!("__TAURI_INTERNALS__" in window)) return;
  try {
    if (fullscreen || await appWindow.isMaximized()) return;
    const monitor = await currentMonitor();
    const welcome = document.getElementById("welcome-screen");
    if (!monitor || !welcome) return;
    const sf = monitor.scaleFactor || 1;
    const target = a4WelcomeWindow(
      { width: window.innerWidth, height: window.innerHeight },
      { width: welcome.offsetWidth, height: welcome.offsetHeight },
      { width: monitor.workArea.size.width / sf, height: monitor.workArea.size.height / sf },
      parseFloat(getComputedStyle(document.getElementById("page-sidebar")!).getPropertyValue("--panel-width")) || 0,
    );
    if (Math.abs(target.width - window.innerWidth) <= 1 && Math.abs(target.height - window.innerHeight) <= 1) return;
    const pos = await appWindow.outerPosition();
    const outer = await appWindow.outerSize();
    const inner = await appWindow.innerSize();
    const next = {
      width: Math.round(target.width * sf) + outer.width - inner.width,
      height: Math.round(target.height * sf) + outer.height - inner.height,
    };
    const at = keepCentred(pos, outer, next, {
      x: monitor.workArea.position.x, y: monitor.workArea.position.y,
      width: monitor.workArea.size.width, height: monitor.workArea.size.height,
    });
    await appWindow.setSize(new LogicalSize(target.width, target.height));
    await appWindow.setPosition(new PhysicalPosition(at.x, at.y));
  } catch (err) {
    console.warn("fit window to welcome:", err);
  }
}

async function fitWindowToDocument(): Promise<boolean> {
  if (!("__TAURI_INTERNALS__" in window)) return true;
  const pref = parseFloat(settingsModal.getSettings().defaultZoom);
  try {
    if (!autoFitWindow) return true;
    if (fullscreen || docs.count > 1 || docs.place || await appWindow.isMaximized()) return preferredZoomShowsPage(pref);
    const monitor = await currentMonitor();
    if (!monitor) return preferredZoomShowsPage(pref);
    const sf = monitor.scaleFactor || 1;
    const scroll = document.getElementById("viewer-scroll")!;
    const bar = scrollbarSize();
    const horizontal = viewer.scrollMode === "horizontal";
    const plan = planWindowFit({
      page: firstPageShown(),
      preferredScale: Number.isFinite(pref) ? pref / 100 * CSS_UNITS : null,
      window: { width: window.innerWidth, height: window.innerHeight },
      viewer: { width: scroll.offsetWidth, height: scroll.offsetHeight },
      scrollbars: { width: bar, height: horizontal ? bar : 0 },
      area: { width: monitor.workArea.size.width / sf, height: monitor.workArea.size.height / sf },
    });
    const target = plan.window;
    if (Math.abs(target.width - window.innerWidth) > 1 || Math.abs(target.height - window.innerHeight) > 1) {
      const pos = await appWindow.outerPosition();
      const outer = await appWindow.outerSize();
      const inner = await appWindow.innerSize();
      const next = {
        width: Math.round(target.width * sf) + outer.width - inner.width,
        height: Math.round(target.height * sf) + outer.height - inner.height,
      };
      const at = keepCentred(pos, outer, next, {
        x: monitor.workArea.position.x, y: monitor.workArea.position.y,
        width: monitor.workArea.size.width, height: monitor.workArea.size.height,
      });
      await appWindow.setSize(new LogicalSize(target.width, target.height));
      await appWindow.setPosition(new PhysicalPosition(at.x, at.y));
      await windowSizeSettles(target);
    }
    return plan.preferredFits && preferredZoomShowsPage(pref);
  } catch (err) {
    console.warn("fit window:", err);
    return preferredZoomShowsPage(pref);
  }
}

function preferredZoomShowsPage(pref: number): boolean {
  if (!Number.isFinite(pref)) return true;
  const room = pageRoom();
  const biggest = pageFitScale(firstPageShown(), { width: room.width + 2, height: room.height + 2 });
  return pref / 100 * CSS_UNITS <= biggest + 1e-6;
}

async function windowSizeSettles(target: { width: number; height: number }): Promise<void> {
  for (let i = 0; i < 30; i++) {
    if (Math.abs(window.innerWidth - target.width) <= 2 && Math.abs(window.innerHeight - target.height) <= 2) break;
    await new Promise((r) => setTimeout(r, 16));
  }
  await new Promise((r) => requestAnimationFrame(() => r(null)));
}

async function showOpenedDocument(): Promise<void> {
  if (await fitWindowToDocument()) {
    await applyDefaultZoom();
  } else {
    await zoom.fit("fit-page");
  }
}

viewer.onResizeCb = () => zoom.refit();

viewer.setup(tools, activeDoc.annotations, activeDoc.formValues, (name, val) => activeDoc.setFormValue(name, val));

viewer.overlayEvents.onPick((ann, ov) => {
  if (toolState.tool !== "select") workbench.clearActiveTool();
  ov.select(ann);
});

viewer.onLayoutChanged((pageViews) => {
  toolbar.updateLayout(viewer.columnCount, viewer.scrollMode, viewer.evenSpread);
  for (const pv of pageViews) {
    pv.builtOverlay?.setTool(tools.tool);
    pv.builtOverlay?.refreshStyle();
  }
  pdfReadAloud.redraw();
});

viewer.onRenderActivity((busy) => pageSidebar.setViewerBusy(busy));

let placeTimer = 0;
document.getElementById("viewer-scroll")!.addEventListener("focused-page-changed", (e: Event) => {
  const { page } = (e as CustomEvent<{ page: number }>).detail;
  pageSidebar.setCurrentPage(page);
  workbench.refreshRotate();
  clearTimeout(placeTimer);
  placeTimer = window.setTimeout(() => activeDoc.rememberPlace(), 250);
});

pageSidebar.onSelectionChange(() => workbench.refreshRotate());

const infoPanel = new InfoPanel(document.getElementById("app")!);
infoPanel.onClose = () => toolbar.setInfoOpen(false);

async function showInfo(): Promise<void> {
  const doc = viewer.document;
  if (!doc) return;
  const s = settingsModal.getSettings();
  const name = activeDoc.displayName ?? "";
  toolbar.setInfoOpen(true);
  const path = activeDoc.sourcePath;
  const fonts = async () => (path ? await listPdfFonts(path, activeDoc.filePassword) : []);
  await infoPanel.show(doc, name, getTranslations(s.language), s.language, fonts);
}

const relabelWindowControls = mountWindowControls(document.getElementById("menubar-row")!, () => {
  const t = getTranslations(settingsModal.getSettings().language);
  return {
    minimize: t.wcMinimize ?? "Minimize",
    maximize: t.wcMaximize ?? "Maximize",
    restore:  t.wcRestore  ?? "Restore",
    close:    t.wcClose    ?? "Close",
  };
});

setInflateFallback(inflateRaw);
const readerDeps = (kind: () => OpenReader): SpokenReaderDeps => ({
  openUrl: (url) => void openExternalUrl(url).catch(() => {}),
  titleChanged: (title) => {
    sideTabs.setRenamable(!title);
    placeSideTabs();
    if (title) toolbar.updateLayout(...spreadLayout(kind() === "book" ? epubReader.spreadState : "1"));
    else {
      if (infoPanel.isOpen) { infoPanel.close(); toolbar.setInfoOpen(false); }
      toolbar.updateLayout(viewer.columnCount, viewer.scrollMode, viewer.evenSpread);
    }
    showReaderTools(title === null ? null : kind());
    if (title) {
      toolbar.setDocTitle(title, false);
      docs.sync();
    } else {
      activeDoc.setDirty(activeDoc.isDirty);
    }
  },
  closeRequested: () => void closeActiveTab(),
  toolsChanged: () => { if (openReader()) showReaderTools(kind()); },
  zoomChanged: (percent) => toolbar.showZoom(percent),
  forwardKey: (e) => {
    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true,
    }));
  },
  search: toolbar.search,
  notify: (text, isError) => showToast(text, isError),
  voiceHost,
});
const epubReader = new EpubReader(document.getElementById("epub-reader")!, {
  ...readerDeps(() => "book"),
  spreadChanged: (spread) => toolbar.updateLayout(...spreadLayout(spread)),
});
void epubReader.readAloud.detect();
const pdfReadAloud = new PdfReadAloud({
  pdf: viewer,
  scroller: viewerScroll,
  place: document.getElementById("viewer-area")!,
  host: voiceHost,
  notify: (text, isError) => showToast(text, isError),
  title: () => (activeDoc.displayName ?? "").replace(/\.pdf$/i, ""),
  readScan: (page) => viewer.liveText.read(page, page.rotate, () => true),
  canRead: () => !adjustView.isOpen && !presentation,
  canPick: () => toolState.tool === "select" && !tools.selected && !handActive(),
});
toolbar.setSpeaker(pdfReadAloud.player.opener);
const voicesDetected = pdfReadAloud.player.detect();
void voicesDetected.then((available) => {
  canReadAloud = available;
  epubReader.setVoices(available);
  toolbar.showReadAloud(available);
});
const webPageReader: WebPageReader = new WebPageReader(
  document.getElementById("web-page-reader")!,
  readerDeps(() => (webPageReader.canBeHeard ? "Markdown file" : "web page")),
);
void webPageReader.readAloud.detect();
const readers: readonly (EpubReader | WebPageReader)[] = [epubReader, webPageReader];
const openReader = (): BookReader | undefined => readers.find((r) => r.isOpen);

function showReaderTools(kind: OpenReader | null): void {
  const reader = openReader();
  const tools = new Set<ReaderTool>();
  if (reader) {
    tools.add("zoom");
    if (reader.canBeHeard) tools.add("read-aloud");
    if (reader.canSearch) tools.add("search");
    if (reader.canExport) tools.add("export");
    if (kind === "book") for (const tool of ["brightness", "pages", "info"] as const) tools.add(tool);
    reader.panel.setOpen(pageSidebar.visible);
  }
  toolbar.setSpeaker((reader?.canBeHeard ? reader.readAloud : pdfReadAloud.player).opener);
  toolbar.setReader(reader ? kind : null, tools);
  workbench.showBookTools(kind === "book" ? epubReader.tools : null);
}

function spreadLayout(spread: Spread): [number, "vertical", boolean] {
  return [spread === "1" ? 1 : 2, "vertical", spread === "2-even"];
}

function showBookInfo(): void {
  const s = settingsModal.getSettings();
  const t = getTranslations(s.language);
  toolbar.setInfoOpen(true);
  infoPanel.showRows(t.infoTitle ?? "Document info", epubReader.infoRows(t, s.language));
}

void canPrintHtmlToPdf().then((can) => {
  canConvertBooks = can;
  readers.forEach((r) => r.setCanConvert(can));
}).catch(() => {});

function bookStem(reader: BookReader): string {
  return reader.title.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Book";
}

let convertingEpub = false;

async function convertEpubToPdf(): Promise<void> {
  const reader = openReader();
  const book = reader?.current;
  if (!reader || !book || convertingEpub || !canConvertBooks) return;
  const out = await savePdfDialog(`${bookStem(reader)}.pdf`);
  if (!out) return;
  convertingEpub = true;
  toolbar.setConverting(true);
  try {
    await bookToPdf(book, out, exportBookPdf, (done, total) => showToast(msg("msgEpubPdfProgress", { done, total })));
    showToast(msg("msgEpubPdfDone", { name: fileNameOf(out) }));
  } catch (err) {
    showToast(msg("msgEpubPdfFailed", { err: errText(err) }), true);
  } finally {
    convertingEpub = false;
    toolbar.setConverting(false);
  }
}

async function closeActiveTab(): Promise<void> {
  const { active, place } = docs;
  if (!toolbar.allowed()) return;
  if (place && !active) await docs.closeFolder(place);
  else if (place && active?.loose) await docs.putAway();
  else if (active) await docs.close(active.id);
}

function bookFailure(path: string, err: unknown): string {
  if (err instanceof EpubError && err.kind === "drm") return msg("msgEpubDrm");
  if (err instanceof EpubError && err.kind === "binary") return msg("msgOnlyPdf");
  if (/\.svg$/i.test(path)) return msg("msgImageFailed", { err: errText(err) });
  return msg(codeLanguage(path) === null ? "msgEpubFailed" : "msgOpenFailed", { err: errText(err) });
}

async function startsLikePdf(path: string): Promise<boolean> {
  try {
    const res = await fetch(convertFileSrc(path), { headers: { Range: "bytes=0-1023" } });
    const head = new Uint8Array(await res.arrayBuffer()).subarray(0, 1024);
    return new TextDecoder("latin1").decode(head).includes("%PDF-");
  } catch {
    return true;
  }
}

async function opensInReader(path: string): Promise<boolean> {
  const kind = openKind(path);
  return kind === "epub" || (kind === null && !await startsLikePdf(path));
}

async function readBook(path: string): Promise<Book> {
  const res = await fetch(convertFileSrc(path));
  if (!res.ok) throw new Error(res.statusText || String(res.status));
  return openBook(path, new Uint8Array(await res.arrayBuffer()));
}

async function openReading(path: string): Promise<void> {
  try {
    const book = await readBook(path);
    await docs.openFile(() => shownDocument.openReading(path, book), fileNameOf(path), book.scrolls ? "page" : "book");
  } catch (err) {
    showToast(bookFailure(path, err), true);
  }
}

function applyLanguage(language: string): void {
  document.documentElement.lang = language;
  const t = getTranslations(language);
  for (const reader of readers) reader.applyTranslations(t);
  toolbar.applyTranslations(t);
  pdfReadAloud.player.applyTranslations(t);
  workbench.applyTranslations(t);
  compressModal.applyTranslations(t);
  watermarkModal.applyTranslations(t);
  identifyModal.applyTranslations(t);
  stampMaker.applyTranslations(t);
  exportModal.applyTranslations(t);
  ocrModal.applyTranslations(t);
  passwordModal.applyTranslations(t);
  signCertModal.applyTranslations(t);
  signatureBanner.applyTranslations(t);
  viewer.applyTranslations(t);
  pageSidebar.applyTranslations(t);
  annotationList.applyTranslations(t);
  printModal.applyTranslations(t);
  splitModal.applyTranslations(t);
  adjustView.applyTranslations(t);
  workspaceTabs.applyTranslations({ home: t.navHome, workspaces: t.workspaces, close: tabCloseLabel(t) });
  showBlankPage();
  document.body.dataset["drop"] = `${t.dropToOpen ?? "Drop to open"}\n${t.dropKinds ?? "PDF, book, picture or folder"}`;
  sideTabs.applyTranslations({ title: t.sbDocuments, close: tabCloseLabel(t), open: t.tabsOpen, openHint: t.tabsOpenHint, rename: t.tabsRenameHint });
  setSelectionPillLabels({
    color: t.selColor ?? "Color",
    customColor: t.optCustomColor ?? "Custom color",
    eyedropper: t.optEyedropper ?? "Pick a color from the screen",
    copyText: t.selCopyText ?? "Copy text",
    duplicate: `${t.menuDuplicate ?? "Duplicate"} (${isMac ? "⌘D" : "Ctrl+D"})`,
    delete: `${t.selDelete ?? "Delete"} (${isMac ? "⌫" : "Del"})`,
    noteTitle: t.infoDocTitle ?? "Title",
    noteWrite: t.noteWrite ?? "Write here",
    noteFold: t.noteFold ?? "Fold",
    noteUnfold: t.noteUnfold ?? "Unfold",
    colorName: (n) => colorName(t, n),
  });
  applyTranslationsToDOM(t);
  relabelWindowControls();
}
applyLanguage(settingsModal.getSettings().language);
toolbar.brightness.value = settingsModal.getSettings().pageBrightness;
toolbar.brightness.onInput((v) => applyPageBrightness(v));
toolbar.brightness.onCommit((v) => settingsModal.setPageBrightness(v));

pageSidebar.setOutlineExpanded(settingsModal.getSettings().outlineExpanded);

settingsModal.onChange(s => {
  toolbar.brightness.value = s.pageBrightness;
  pageSidebar.setOutlineExpanded(s.outlineExpanded);
  applyLanguage(s.language);
});

let startupSettled: () => void = () => {};
const startupDone = new Promise<void>((resolve) => { startupSettled = resolve; });
let printingOnly = false;

(async () => {
  try {
    await appWindow.listen<string[]>("open-files", async ({ payload }) => {
      await openExternally(payload);
    });
    await appWindow.listen("already-running", () => {
      showToast(msg("msgAlreadyRunning"));
    });
  } catch {
  }
  void registerCloseGuard();
  const app = document.getElementById("app")!;
  const reveal = () => app.classList.remove("booting");
  try {
    const startup = await getStartupArgs();
    if (!startup.filePath) {
      await fitWindowToWelcome();
      reveal();
      requestAnimationFrame(() => setTimeout(() => void pdfjsLib(), 0));
    } else {
      void pdfjsLib();
      setWelcomeVisible(false);
      const slow = setTimeout(reveal, 1500);
      try {
        await openStartupFile(startup);
        if (startup.extraFiles?.length) {
          reveal();
          await openExternally(startup.extraFiles);
        }
      } finally {
        clearTimeout(slow);
        showBlankPage();
        reveal();
      }
    }
    if (!startup.shouldPrint) await offerUnsavedChanges();
  } catch {
    reveal();
  } finally {
    startupSettled();
  }
})();

async function offerUnsavedChanges(): Promise<void> {
  if (appWindow.label !== "main" || openReader()) return;
  await offerRecovery(settingsModal.getSettings().language, {
    list: listRecoveries,
    restore: restoreRecovery,
    discard: discardRecovery,
    failed: (err) => showToast(msg("msgOpenFailed", { err: errText(err) }), true),
    open: async (copy) => {
      const twin = copy.savePath ? docs.showing(copy.savePath) : null;
      let secured = false;
      await docs.openFile(async () => { secured = await activeDoc.openRecovered(copy); }, copy.name);
      if (secured && twin && !twin.dirty) await docs.close(twin.id);
      return secured;
    },
  });
}

async function openStartupFile(startup: StartupArgs): Promise<void> {
  const file = startup.filePath!;
  if (startup.shouldPrint) {
    printingOnly = true;
    autoFitWindow = false;
    document.getElementById("toolbar-container")!.style.display = "none";
    document.getElementById("status-bar")!.style.display = "none";
    await activeDoc.openPdf(file);
    document.getElementById("app")!.classList.remove("booting");
    const all = Array.from({ length: viewer.pageCount }, (_, i) => i + 1);
    await printPages(await renderForPrint(printSource(), all, await printerSheet(), null));
    await appWindow.close();
  } else if (openKind(file) === "pictures") {
    await openPictures([file]);
  } else if (await openIfFolder(file)) {
    return;
  } else if (!startup.unsaved && !startup.dirty && !startup.savePath && await opensInReader(file)) {
    await openReading(file);
  } else {
    await openTransferred(startup);
  }
}

function showToast(msg: string, isError = false): void {
  const toast = document.getElementById("toast")!;
  toast.textContent = msg;
  toast.className = `toast${isError ? " error" : ""}`;
  setTimeout(() => toast.classList.add("hidden"), 3000);
}

let closeGuardBusy = false;

async function registerCloseGuard(): Promise<void> {
  if (unlistenClose || guardRegistering) return;
  guardRegistering = true;
  try {
    unlistenClose = await appWindow.onCloseRequested(async (event) => {
      if (activeDoc.isSettlingUnsaved) { event.preventDefault(); return; }
      if (closeGuardBusy) { event.preventDefault(); return; }
      event.preventDefault();
      closeGuardBusy = true;
      try {
        if (docs.count > 1 && (docs.active || docs.place)) {
          const answer = await askWhatToClose(settingsModal.getSettings().language);
          if (answer === "cancel") return;
          if (answer === "tab") {
            await closeActiveTab();
            return;
          }
        }
        if (audioExport.busy && !await feedback.ask(msg("msgAudioClose"), msg("msgAudioCloseTitle"))) return;
        if (!docs.anyDirty) {
          await activeDoc.forgetRecovery();
          await appWindow.destroy();
          return;
        }
        const ok = await docs.settleAll();
        if (ok) {
          activeDoc.setDirty(false);
          await activeDoc.forgetRecovery();
          await appWindow.destroy();
        }
      } finally {
        closeGuardBusy = false;
      }
    });
  } finally {
    guardRegistering = false;
  }
}

function unregisterCloseGuard(): void {
  unlistenClose?.();
  unlistenClose = null;
}

function syncAllPageOverlays(): void {
  for (const pv of viewer.pageViews) {
    if (!pv.rendered || !pv.viewport) continue;
    pv.overlay.syncToPage(
      pv.pageNum,
      viewer.scale,
      pv.viewport.height / viewer.scale,
      pv.viewport
    );
  }
}

function showThumbnails(reload = false): void {
  if (!viewer.document) return;
  pageSidebar.load(viewer.document, viewer.pageDimensions);
  annotationList.documentLoaded();
  pageSidebar.setCurrentPage(viewer.currentPage, !reload);
  void pdfSearch.load(viewer.document, toolbar.search.query);
}

function togglePdfBookmark(page = viewer.currentPage): void {
  if (viewer.isLoaded()) activeDoc.toggleBookmark(page);
}

async function goToFirstField(): Promise<void> {
  const doc = viewer.document;
  if (!doc) return;
  const field = await viewer.findFields();
  if (viewer.document !== doc) return;
  if (!field) { showToast(msg("msgNoFields")); return; }
  field.scrollIntoView({ block: "center" });
  field.focus({ preventScroll: true });
}

toolbar.search.onSearch((query) => { if (!openReader()) void pdfSearch.search(query); });
toolbar.search.onStep((dir) => { if (!openReader()) pdfSearch.step(dir); });

function setWelcomeVisible(visible: boolean): void {
  const el = document.getElementById("welcome-screen");
  if (el) el.classList.toggle("hidden", !visible);
}

async function openFile(): Promise<void> {
  const path = await openDocumentDialog();
  if (!path) return;
  await openPath(path);
}

async function openFiles(): Promise<void> {
  const paths = await openDocumentsDialog();
  await openInTabs(paths);
}

async function openInTabs(paths: string[]): Promise<void> {
  const images = paths.filter(isImagePath);
  for (const p of paths) if (!isImagePath(p)) await openPath(p);
  if (images.length > 0) await openPictures(images);
}

async function openPath(path: string): Promise<void> {
  if (openKind(path) === "pictures") { await openPictures([path]); return; }
  if (await openIfFolder(path)) return;
  await openOnce(path, async () => {
    if (await opensInReader(path)) await openReading(path);
    else await docs.openFile(() => activeDoc.openPdf(path), fileNameOf(path));
  });
}

async function openOnce(path: string, openIt: () => Promise<void>, place: Place = null): Promise<void> {
  const open = docs.showing(path);
  if (open) { await docs.switchTo(open.id, place); return; }
  let identity: string | null = null;
  try { identity = await fileIdentity(path); } catch {}
  if (identity) {
    const byId = docs.showingIdentity(identity);
    if (byId) { await docs.switchTo(byId.id, place); return; }
  }
  await openIt();
  const opened = docs.showing(path);
  if (identity && opened) docs.setIdentity(opened.id, identity);
}

const openingChoice = new OpeningChoice({
  language: () => settingsModal.getSettings().language,
  chosen: () => {
    const { openingMode, openingChosen } = loadSettings();
    return openingChosen ? openingMode : null;
  },
  remember: (mode) => settingsModal.setOpeningMode(mode),
  hasChoice: (path) => docs.count > 0 && !docs.showing(path) && !docs.folderAt(path),
});

function layOutPages(columns: number | null, even: boolean, scroll: "vertical" | "horizontal"): void {
  if (columns !== viewer.forcedColumns || even !== viewer.evenSpread) viewer.setColumns(columns, even);
  if (scroll !== viewer.scrollMode) viewer.setScrollMode(scroll);
  toolbar.updateLayout(viewer.columnCount, viewer.scrollMode, viewer.evenSpread);
}

const TOUR_ROOM_FOR_VOICES = 900;

const TOUR_FILES = ["2026/", "2027/", "Book.epub", "Guide.pdf", "Notes.md"];

async function tourFolders(): Promise<OpenFolder[]> {
  const { tourFolder } = getTranslations(settingsModal.getSettings().language);
  const files = TOUR_FILES.map((name) => ({ name: name.replace("/", ""), path: `tour/${name}`, folder: name.endsWith("/") }));
  return Promise.all([`${tourFolder} 2`, tourFolder].map((name) => OpenFolder.open({ path: name, name }, async () => files)));
}

const tourStage = {
  folders: [] as OpenFolder[],
  showsFolders: false,
  before: null as { mode: AppMode; columns: number | null; even: boolean; scroll: "vertical" | "horizontal"; page: number; panel: boolean; folded: boolean; outline: boolean } | null,

  enter(): void {
    if (infoPanel.isOpen) { infoPanel.close(); toolbar.setInfoOpen(false); }
    pdfReadAloud.player.stop();
    workbench.clearActiveTool();
    void tourFolders().then((folders) => { this.folders = folders; });
    this.before = {
      mode: toolbar.currentMode,
      columns: viewer.forcedColumns,
      even: viewer.evenSpread,
      scroll: viewer.scrollMode,
      page: viewer.currentPage,
      panel: pageSidebar.visible,
      folded: pageSidebar.pagesFolded,
      outline: pageSidebar.outlineShown,
    };
    layOutPages(1, false, "vertical");
    viewer.goToPage(this.before.page, "instant");
  },

  show(step: TourStep): void {
    if (!this.before) return;
    const { mode, panel, folded, outline } = this.before;
    toolbar.setBlocker(null);
    toolbar.setMode(step === "annotate" || step === "edit" ? step : step === "fill" ? "read" : mode);
    toolbar.setBlocker(() => tour.nudge());
    pdfReadAloud.player.demonstrate(step === "listen", window.innerWidth >= TOUR_ROOM_FOR_VOICES);
    this.showFolders(step === "browse" || step === "home");
    pageSidebar.demonstrateBookmarks(step === "marks");
    annotationList.demonstrate(step === "marks");
    const wantsPanel = panel || this.showsFolders || step === "marks" || step === "pages";
    const wantsOutline = step !== "pages" && outline;
    if (pageSidebar.visible !== wantsPanel) pageSidebar.setVisible(wantsPanel);
    pageSidebar.setPagesFolded(step !== "pages" && folded);
    if (pageSidebar.outlineShown !== wantsOutline) pageSidebar.setOutlineMode(wantsOutline);
  },

  showFolders(on: boolean): void {
    const shown = this.folders.at(-1);
    if (on === this.showsFolders || !shown) return;
    this.showsFolders = on;
    if (!on) { docs.render(); return; }
    sideTabs.render([], null, shown);
    workspaceTabs.render(this.folders, shown, () => false);
    showWorkspacePage(shown);
  },

  leave(): void {
    const { before } = this;
    if (!before) return;
    this.show("end");
    this.before = null;
    toolbar.setBlocker(null);
    layOutPages(before.columns, before.even, before.scroll);
    viewer.goToPage(before.page, "instant");
  },
};

const tour: WelcomeTour = new WelcomeTour({
  texts: () => getTranslations(settingsModal.getSettings().language),
  openingMode: () => {
    const { openingMode, openingChosen } = loadSettings();
    return openingChosen ? openingMode : null;
  },
  chooseOpening: (mode) => settingsModal.setOpeningMode(mode),
  isDefaultReader: isDefaultPdfReader,
  setDefaultReader: async () => {
    await registerPdfHandler();
    await registerPrintVerb();
    await openDefaultAppsSettings();
    await welcomePrefs.refresh();
  },
  confirmsDefaultReader: !isMac && !isLinux,
  quickLookAvailable: async () => {
    const { available, enabled } = await quickLookState();
    return available && enabled;
  },
  readAloudAvailable: () => voicesDetected,
  canEdit: () => !toolbar.isReadOnly,
  stage: tourStage,
});

async function offerTour(): Promise<void> {
  if (navigator.webdriver || printingOnly || appWindow.label !== "main") return;
  await startupDone;
  if (!viewer.isLoaded() || openReader() || !toolbar.allowed()) return;
  if (document.querySelector(".modal-backdrop:not(.hidden)")) return;
  await tour.offer();
}

async function openExternally(paths: string[]): Promise<void> {
  await tour.closed;
  const mode = await openingChoice.modeFor(paths);
  for (const path of paths) {
    if (mode === "tabs") {
      await openPath(path);
      continue;
    }
    try { await openInNewWindow(path); } catch (err) { showToast(msg("msgNewWindowFailed", { err: errText(err) }), true); }
  }
}

async function openPictures(paths: string[]): Promise<void> {
  await docs.openFile(() => activeDoc.openPictures(paths));
}

function tabCloseLabel(t: { tabClose?: string }): string | undefined {
  return t.tabClose && (isMac ? macShortcuts(t.tabClose) : t.tabClose);
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => p.replace(/\\/g, "/");
  return isMac || navigator.userAgent.includes("Windows")
    ? norm(a).toLowerCase() === norm(b).toLowerCase()
    : norm(a) === norm(b);
}

async function detachTab(id: number, x: number, y: number): Promise<void> {
  await docs.settled();
  const tab = docs.active;
  if (!tab || !tab.loose || tab.id !== id || !shownDocument.isOpen() || !shownDocument.canLeave() || !toolbar.allowed()) {
    void tabDragEnd().catch(() => {});
    return;
  }
  let result: "merged" | "window" | "stayed";
  try {
    const reading = openReader()?.file;
    const { args, name } = reading ? { args: { filePath: reading, shouldPrint: false }, name: null } : await activeDoc.toTransfer();
    result = await moveTab(x, y, args, name, docs.count > 1);
  } catch (err) {
    void tabDragEnd().catch(() => {});
    showToast(msg("msgOpenFailed", { err: errText(err) }), true);
    return;
  }
  if (result === "stayed") return;
  if (!openReader()) activeDoc.markClean();
  tab.dirty = false;
  if (docs.count > 1 || audioExport.busy) {
    await docs.dropActive();
  } else {
    unregisterCloseGuard();
    await activeDoc.forgetRecovery();
    await appWindow.destroy();
  }
}

async function openTransferred(t: StartupArgs): Promise<void> {
  const file = t.filePath;
  if (!file) return;
  if (!t.unsaved && !t.dirty && !t.savePath) {
    const open = docs.showing(file);
    if (open) { await docs.switchTo(open.id, null); return; }
    if (await opensInReader(file)) { await openReading(file); return; }
  }
  await docs.openFile(() => activeDoc.openTransferred(t), fileNameOf(t.savePath ?? file));
}

void (async () => {
  try {
    await appWindow.listen<StartupArgs>("tab-received", ({ payload }) => {
      setTitleBarDropTarget(false);
      void openTransferred(payload);
    });
    await appWindow.listen<boolean>("tab-drag-hover", ({ payload }) => setTitleBarDropTarget(payload));
  } catch {
  }
})();

function docStem(): string {
  return exportFlow.docStem();
}

function openExport(): void {
  exportFlow.open();
}

let panStart: { x: number; y: number; left: number; top: number; id: number } | null = null;

function handActive(): boolean {
  return toolbar.pointerMode === "hand" && toolState.tool === "select" && !signaturePlacement.active;
}

function updateHandMode(): void {
  viewerScroll.classList.toggle("hand-mode", handActive());
  viewerScroll.classList.toggle("tool-active", toolState.tool !== "select" || signaturePlacement.active);
}

viewerScroll.addEventListener("pointerdown", (e) => {
  if (e.button !== 0 || !handActive()) return;
  if ((e.target as HTMLElement).closest("input, textarea, select, a, button, .page-mark")) return;
  e.preventDefault();
  panStart = { x: e.clientX, y: e.clientY, left: viewerScroll.scrollLeft, top: viewerScroll.scrollTop, id: e.pointerId };
  viewerScroll.setPointerCapture(e.pointerId);
  viewerScroll.classList.add("panning");
}, { capture: true });

viewerScroll.addEventListener("pointermove", (e) => {
  if (!panStart || e.pointerId !== panStart.id) return;
  viewerScroll.scrollLeft = panStart.left - (e.clientX - panStart.x);
  viewerScroll.scrollTop  = panStart.top  - (e.clientY - panStart.y);
});

const endPan = (e: PointerEvent) => {
  if (!panStart || e.pointerId !== panStart.id) return;
  panStart = null;
  viewerScroll.classList.remove("panning");
};
viewerScroll.addEventListener("pointerup", endPan);
viewerScroll.addEventListener("pointercancel", endPan);

function printSource(): PdfPrintSource {
  return new PdfPrintSource(viewer.document!, activeDoc.hasPendingEdits() ? () => activeDoc.materialize() : null);
}

function openAdjust(kind: "crop" | "straighten"): void {
  const doc = viewer.document;
  if (!doc || adjustView.isOpen) return;
  pdfReadAloud.player.stop();
  signaturePlacement.cancel();
  toolbar.search.close();
  appEl.classList.add("adjusting");
  adjustView.open(doc, { current: viewer.currentPage, selection: pageSidebar.selection, total: doc.numPages }, kind);
}

async function ocrPicture(path: string, page: number): Promise<string> {
  let picture = "";
  await viewer.renderFilePages(path, [page], 300, "image/png", async (data) => { picture = data; });
  return picture;
}

async function applyAdjust(settings: PageSetting[]): Promise<boolean> {
  const source = activeDoc.sourcePath;
  const doc = viewer.document;
  if (!source || !doc) return false;
  if (settings.length === 0) return true;
  const done = await activeDoc.applyPageTransform(async (input) => {
    const { crops, warps } = await buildPageAdjustments(doc, settings);
    const name = await basename(source);
    let out = input;
    if (crops.length > 0) {
      const tmp = await newTempPath(`adjust-${name}`);
      await adjustPages(out, tmp, crops);
      out = tmp;
    }
    if (warps.length > 0) {
      const bare = await newTempPath(`straighten-src-${name}`);
      await stripAnnotationStreams(out, bare);
      const pictures = await renderStraightenedPages(bare, warps);
      const tmp = await newTempPath(`straighten-${name}`);
      await straightenPages(out, tmp, pictures);
      out = tmp;
    }
    return out;
  }, { kind: "adjust", guarded: false });
  if (!done) return false;
  const pages = settings.map((s) => s.page);
  viewer.goToPage(pages[0], "instant");
  pageSidebar.setSelection(pages);
  showToast(pages.length === 1 ? msg("msgPageAdjusted") : msg("msgPagesAdjusted", { n: pages.length }));
  return true;
}

pageSidebar.onGoTo((page, instant) => viewer.goToPage(page, instant ? "instant" : "smooth"));
pageSidebar.onDestination((dest) => void viewer.goToDestination(dest));
pageSidebar.onBookmarkRemove((page) => activeDoc.removeBookmark(page));
pageSidebar.onBookmarkToggle(togglePdfBookmark);
pageSidebar.onBookmarkRename((page, name) => activeDoc.renameBookmark(page, name));
viewer.onBookmarkToggle(togglePdfBookmark);

pageSidebar.onVisibilityChange((visible) => {
  toolbar.updateSidebar(visible);
  openReader()?.panel.setOpen(visible);
});
toolbar.updateSidebar(pageSidebar.visible);

pageSidebar.onDelete(async (pages) => {
  const outcome = await activeDoc.deletePages(pages);
  if (outcome === "cannot-delete-all") showToast(msg("msgCannotDeleteAll"), true);
  else if (outcome === "done") showToast(msg("msgPagesDeleted", { n: pages.length }));
});

pageSidebar.onRotate(async (pages, quarterTurns) => {
  await activeDoc.rotatePages(pages, quarterTurns);
});

pageSidebar.onMove(async (pages, insertAt) => {
  await activeDoc.movePages(pages, insertAt);
});

pageSidebar.onInsertBlank(async (after) => {
  const ref = viewer.pageDimensions[Math.max(0, after - 1)] ?? { width: 595.28, height: 841.89 };
  if (await activeDoc.insertBlank(after, ref.width, ref.height)) showToast(msg("msgPagesUpdated"));
});

pageSidebar.onInsertImages(async (after) => {
  const paths = await openImagesDialog();
  if (await activeDoc.insertFiles(after, paths)) showToast(msg("msgPagesUpdated"));
});

pageSidebar.onInsertPdf(async (after) => {
  const paths = await openPagesDialog();
  if (await activeDoc.insertFiles(after, paths)) showToast(msg("msgPagesUpdated"));
});

pageSidebar.onExport((pages) => derivedFiles.exportPages(pages));

pageSidebar.onDragOut((pages, x, y) => derivedFiles.openInNewWindow(pages, x, y));

pageSidebar.onTabZone((over) => setTitleBarDropTarget(over));

pageSidebar.onDragToTab(async (pages) => {
  const file = await derivedFiles.pagesForNewTab(pages);
  if (file) await openTransferred({ filePath: file, shouldPrint: false, unsaved: true, unlocked: activeDoc.isUnlocked });
});

splitModal.onConfirm((req) => derivedFiles.split(req.ranges));

printModal.onConfirm(async (settings, source) => {
  if (!viewer.isLoaded() || !activeDoc.isOpen) return;
  if (isMicrosoftPrintToPdf(settings.printerName)) return derivedFiles.printToPdf(settings.pageRange);
  try {
    const sheet = await printerSheet(settings.printerName, settings.orientation);
    const pages = await renderForPrint(source, settings.pageRange, sheet, settings.scalePercent);
    await printPages(pages, settings.printerName, settings.copies, settings.orientation);
    showToast(msg("msgSentToPrinter"));
  } catch (err) {
    showToast(msg("msgPrintFailed", { err: errText(err) }), true);
  }
});

mountWelcomeDots(document.getElementById("welcome-screen")!);
mountWelcomeFit(document.getElementById("welcome-screen")!);

const welcomePrefs = new WelcomePrefs(document.getElementById("status-bar")!, {
  language: () => settingsModal.getSettings().language,
  setLanguage: (code) => settingsModal.setLanguage(code),
  t: () => getTranslations(settingsModal.getSettings().language),
  isDefault: () => isDefaultPdfReader(),
  setDefault: async (on) => {
    if (on) {
      await registerPdfHandler();
      await registerPrintVerb();
    } else {
      await unregisterPdfHandler();
    }
    await openDefaultAppsSettings();
  },
});
void welcomePrefs.refresh();
mountWelcomeCards(document.getElementById("welcome-screen")!);
mountWelcomeMotion(document.getElementById("welcome-screen")!);
const updateToast = new UpdateToast();
const updateBadge: UpdateBadge = new UpdateBadge(welcomePrefs.root, {
  t: () => getTranslations(settingsModal.getSettings().language),
  check: () => checkForUpdate(),
  install: async () => {
    await activeDoc.secureChanges();
    return installUpdate();
  },
  prepare: () => prepareUpdate(),
  notify: (text, isError) => showToast(text, isError),
  onReady: (status) => {
    const t = getTranslations(settingsModal.getSettings().language);
    updateToast.show(
      {
        message: (t.updateReadyToast ?? "EzReader {v} is ready to install.").replace("{v}", status.latest),
        restart: t.updateRestart ?? "Restart",
        later: t.updateLater ?? "Later",
      },
      () => void updateBadge.restartNow(),
    );
  },
});
void updateBadge.refresh();
settingsModal.onChange(() => {
  welcomePrefs.render();
  updateBadge.render();
});
window.addEventListener("focus", () => void welcomePrefs.refresh());

document.getElementById("welcome-open-btn")?.addEventListener("click", async () => {
  await openFile();
});

workbench.setRotateSource(() => viewer.isLoaded()
  ? { current: viewer.currentPage, selection: pageSidebar.selection, total: viewer.pageCount }
  : null);

toolbar.on(async (e) => {
  if (adjustView.isOpen) {
    await adjustView.finish();
    if (e.type === "adjust") return;
  }
  switch (e.type) {
    case "open":
      await openFile();
      break;

    case "add-folder":
      await addWorkspace();
      break;

    case "save":
      await activeDoc.save(false);
      break;

    case "save-as":
      await activeDoc.save(true);
      break;

    case "compress":
      await openCompress();
      break;

    case "watermark":
      await openWatermark();
      break;

    case "redact-search":
      await showRedactMatches(e.query);
      break;

    case "redact-all":
      await redactAll(e.target, e.hide);
      break;

    case "bookmark":
      togglePdfBookmark();
      break;

    case "find-fields":
      await goToFirstField();
      break;

    case "identify-copy":
      await openIdentify();
      break;

    case "rotate":
      if (viewer.isLoaded()) {
        const selected = pageSidebar.selection;
        const pages = e.pages ?? (selected.length > 0 ? selected : [viewer.currentPage]);
        await activeDoc.rotatePages(pages, e.quarterTurns);
      }
      break;

    case "pages":
      if (viewer.isLoaded() && viewer.document) {
        pageSidebar.focus();
      }
      break;

    case "toggle-sidebar":
      pageSidebar.toggle();
      break;

    case "split":
      if (viewer.isLoaded() && derivedFiles.allowed()) splitModal.open(viewer.pageCount);
      break;

    case "zoom-in":
    case "zoom-out":
      { const reader = openReader(); if (reader) { reader.zoomStep(e.type === "zoom-in" ? 1 : -1); break; } }
      await zoom.step(e.type === "zoom-in" ? 1 : -1);
      break;

    case "zoom-reset":
      { const reader = openReader(); if (reader) { reader.fitPage(); break; } }
      await applyDefaultZoom();
      break;

    case "zoom-wheel":
      { const reader = openReader(); if (reader) { reader.zoomBy(wheelFactor(e.px)); break; } }
      zoom.wheelBy(e.px, viewerCenter());
      break;

    case "zoom-set":
      { const reader = openReader(); if (reader) { reader.setZoom(e.scale / CSS_UNITS); break; } }
      await zoom.set(e.scale);
      break;

    case "fit-width":
    case "fit-height":
      await zoom.toggleFit(e.type);
      break;

    case "zoom-real":
      await zoom.actualSize();
      break;

    case "columns":
      if (epubReader.isOpen) { epubReader.setSpread(e.n === 1 ? "1" : e.even ? "2-even" : "2-odd"); break; }
      viewer.setColumns(e.n, e.even ?? false);
      if (e.n != null && viewer.scrollMode === "horizontal") viewer.setScrollMode("vertical");
      toolbar.updateLayout(viewer.columnCount, viewer.scrollMode, viewer.evenSpread);
      break;

    case "scroll-mode":
      viewer.setScrollMode(e.mode);
      toolbar.updateLayout(viewer.columnCount, viewer.scrollMode, viewer.evenSpread);
      break;

    case "info":
      if (infoPanel.isOpen) { infoPanel.close(); toolbar.setInfoOpen(false); }
      else if (epubReader.isOpen) showBookInfo();
      else await showInfo();
      break;

    case "export":
      openExport();
      break;

    case "ocr":
      ocrModal.open();
      break;

    case "tour":
      if (viewer.isLoaded()) await tour.start();
      break;

    case "password":
      await activeDoc.editPassword();
      break;

    case "theme":
      settingsModal.setTheme(e.dark ? "dark" : "light");
      break;

    case "toggle-theme":
      settingsModal.setTheme(document.documentElement.dataset["theme"] === "dark" ? "light" : "dark");
      break;

    case "rename":
      activeDoc.rename(e.stem);
      break;

    case "mode-change":
      workbench.setMode(e.mode);
      document.body.dataset["mode"] = e.mode;
      break;

    case "pointer-mode":
      updateHandMode();
      break;

    case "select-all-pages":
      if (viewer.isLoaded()) { pageSidebar.setVisible(true); pageSidebar.selectAll(); }
      break;

    case "insert-blank":
      pageSidebar.requestInsertBlank();
      break;

    case "insert-pdf":
      pageSidebar.requestInsertPdf();
      break;

    case "extract-pages":
      pageSidebar.requestExportSelection();
      break;

    case "tool-change":
      document.getElementById("viewer-scroll")!.classList.toggle("etext-mode", e.tool === "etext");
      updateHandMode();
      for (const pv of viewer.pageViews) pv.builtOverlay?.setTool(e.tool);
      if (e.tool !== "signature") signaturePlacement.cancel();
      void showRedactMatches(workbench.redactQuery);
      break;

    case "style-change":
      break;

    case "signature":
      sigModal.open();
      break;

    case "sign-certificate":
      if (!viewer.isLoaded() || !derivedFiles.allowed()) break;
      await signCertModal.open(viewer.currentPage, async (req) => {
        const signed = await derivedFiles.signedCopy(req, (text) => signCertModal.showError(text));
        if (signed) await openPath(signed);
        return signed !== null;
      });
      break;

    case "adjust":
      openAdjust(e.kind);
      break;

    case "image-browse":
      await browsePicture();
      break;

    case "stamp-create":
      if (stampStore.full) showToast(msg("msgStampsFull", { n: StampStore.MAX }), true);
      else await stampMaker.start();
      break;

    case "stamp-delete":
      stampStore.delete(e.id);
      refreshStamps();
      break;

    case "stamp-size":
      stampStore.setSize(e.id, e.size);
      break;

    case "insert-image":
      await insertPicture();
      break;

    case "insert-image-page":
      pageSidebar.requestInsertImages();
      break;

    case "find":
      if (viewer.isLoaded()) toolbar.search.open();
      break;

    case "signature-use": {
      const sig = sigStore.getAll().find((x) => x.id === e.id);
      if (sig) {
        sigStore.touch(sig.id);
        signaturePlacement.start(sig.imageDataUrl.split(",")[1] ?? sig.imageDataUrl, sig.vector);
        refreshSignatures();
        workbench.setActiveSignature(sig.id);
      }
      break;
    }

    case "signature-delete":
      sigStore.delete(e.id);
      refreshSignatures();
      break;

    case "present":
      await startPresentation();
      break;

    case "read-aloud":
      await (readers.find((r) => r.isOpen)?.readAloud ?? pdfReadAloud.player).toggle();
      break;

    case "fullscreen":
      await toggleFullscreen();
      break;

    case "draft-apply":
      activeDoc.annotations.apply();
      break;

    case "draft-discard":
      activeDoc.discardDraft();
      break;

    case "print":
      if (viewer.isLoaded()) printModal.open(printSource(), viewer.currentPage, { w: viewer.pageWidthPt, h: viewer.pageHeightPt });
      break;

    case "settings":
      settingsModal.open();
      break;

    case "undo":
      await activeDoc.undoRedo(false);
      break;

    case "redo":
      await activeDoc.undoRedo(true);
      break;

    case "duplicate":
      duplicateAnnotation();
      break;
  }
});

let fullscreen = false;

let maximizedBeforeFullscreen = false;
let boundsBeforeFullscreen: { x: number; y: number; width: number; height: number } | null = null;

async function coversMonitor(): Promise<boolean> {
  const monitor = await currentMonitor();
  if (!monitor) return true;
  const pos = await appWindow.outerPosition();
  const size = await appWindow.outerSize();
  const m = monitor.position, ms = monitor.size;
  if (pos.x === 0 && pos.y === 0 && size.width >= ms.width && size.height >= ms.height) {
    return true;
  }
  return pos.x <= m.x && pos.y <= m.y
    && pos.x + size.width >= m.x + ms.width
    && pos.y + size.height >= m.y + ms.height;
}

const nextFrames = () => new Promise<void>((resolve) => setTimeout(resolve, 150));

async function toggleFullscreen(on = !fullscreen): Promise<void> {
  try {
    if (on) {
      maximizedBeforeFullscreen = await appWindow.isMaximized();
      if (maximizedBeforeFullscreen) await appWindow.unmaximize();
      const pos = await appWindow.outerPosition();
      const size = await appWindow.outerSize();
      const before = { x: pos.x, y: pos.y, width: size.width, height: size.height };
      await setResizeBorder(false).catch(() => {});
      await appWindow.setFullscreen(true);
      await nextFrames();
      if (!(await appWindow.isFullscreen()) || !(await coversMonitor())) {
        const monitor = await currentMonitor();
        if (monitor) {
          boundsBeforeFullscreen = before;
          await appWindow.setPosition(new PhysicalPosition(monitor.position.x, monitor.position.y));
          await appWindow.setSize(new PhysicalSize(monitor.size.width, monitor.size.height));
          await appWindow.setFocus();
        }
      }
    } else {
      await appWindow.setFullscreen(false);
      const bounds = boundsBeforeFullscreen;
      boundsBeforeFullscreen = null;
      if (bounds) {
        await appWindow.setSize(new PhysicalSize(bounds.width, bounds.height));
        await appWindow.setPosition(new PhysicalPosition(bounds.x, bounds.y));
      }
      if (maximizedBeforeFullscreen) {
        maximizedBeforeFullscreen = false;
        await appWindow.maximize();
      }
      await setResizeBorder(true).catch(() => {});
    }
  } catch (err) {
    console.warn("full screen:", err);
  }
  fullscreen = on;
  document.body.classList.toggle("fullscreen", on);
}

let presentation: Presentation | null = null;

async function startPresentation(): Promise<void> {
  if (presentation || !viewer.isLoaded()) return;
  pdfReadAloud.player.stop();
  const t = getTranslations(settingsModal.getSettings().language);
  const wasFullscreen = fullscreen;
  presentation = new Presentation({
    pageCount: viewer.pageCount,
    render: (n, w, h) => viewer.renderPageToFit(n, w, h),
    onExit: (page) => {
      presentation = null;
      if (!wasFullscreen) void toggleFullscreen(false);
      viewer.goToPage(page, "instant");
    },
  }, viewer.currentPage, {
    prev: t.ttPagePrev,
    next: t.ttPageNext,
    exit: t.ttPresentExit ?? "Stop presenting (Esc)",
  });
  const p = presentation;
  if (wasFullscreen) { p.open(); return; }
  p.open({ hold: true });
  try {
    const monitor = await currentMonitor();
    if (monitor) {
      const s = monitor.scaleFactor || window.devicePixelRatio || 1;
      p.prefetch(monitor.size.width / s, monitor.size.height / s);
    }
  } catch {}
  try {
    await toggleFullscreen(true);
  } finally {
    await p.reveal();
  }
}

document.addEventListener("keydown", async (e) => {
  if (menuOwnsKey(e)) return;
  const typingHere = (document.activeElement as HTMLElement | null)?.matches?.("input, textarea, select, [contenteditable]") ?? false;
  const keysOwner = openReader() ?? pdfReadAloud.player;
  if (!typingHere && !e.defaultPrevented && document.querySelector(".modal-backdrop:not(.hidden)") === null && keysOwner.handleKey(e)) {
    e.preventDefault();
    e.stopImmediatePropagation();
    return;
  }
  const command = toolbar.commandForKey(e);
  if (typingInField() && !(command && inPageOrToolField() && FIELD_COMMANDS.has(command.type))) return;

  const ctrl  = e.ctrlKey || e.metaKey;
  const shift = e.shiftKey;

  if (command && command.type !== "zoom-in" && command.type !== "zoom-out") {
    e.preventDefault();
    toolbar.dispatch(command);
    return;
  }
  if (ctrl && !shift && !e.altKey && e.key.toLowerCase() === "b" && viewer.isLoaded()) {
    e.preventDefault();
    togglePdfBookmark(viewer.currentPage);
    return;
  }
  if (ctrl && !shift && !e.altKey && e.key.toLowerCase() === "c" && copyAnnotation()) {
    e.preventDefault();
    return;
  }
  if (ctrl && !shift && e.key.toLowerCase() === "w") {
    e.preventDefault();
    await closeActiveTab();
    return;
  }
  if (ctrl && (e.key === "Tab" || e.key === "PageDown" || e.key === "PageUp")) {
    e.preventDefault();
    const back = e.key === "PageUp" || (e.key === "Tab" && shift);
    await docs.step(back ? -1 : 1);
    return;
  }
  if (!ctrl && (e.key === "ArrowRight" || e.key === "PageDown")) {
    if (viewer.isLoaded()) { e.preventDefault(); viewer.nextPage(); }
    return;
  }
  if (!ctrl && (e.key === "ArrowLeft" || e.key === "PageUp")) {
    if (viewer.isLoaded()) { e.preventDefault(); viewer.prevPage(); }
    return;
  }
});

function refreshSignatures(): void {
  workbench.setSignatures(sigStore.getAll().map((s) => ({ id: s.id, dataUrl: s.imageDataUrl })));
}
refreshSignatures();

sigModal.onSignatureReady((imageData, vector) => {
  refreshSignatures();
  signaturePlacement.start(imageData, vector);
});

const ctxMenu = new ContextMenu();

function editableTarget(el: Element | null): boolean {
  return !!el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
}

function onSelectedText(x: number, y: number): boolean {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.toString().trim().length === 0) return false;
  for (let i = 0; i < sel.rangeCount; i++) {
    for (const r of Array.from(sel.getRangeAt(i).getClientRects())) {
      if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return true;
    }
  }
  return false;
}

function tabMenu(id: number): ContextItem[] {
  const t = getTranslations(settingsModal.getSettings().language);
  const active = docs.active?.id === id;
  const others = docs.files.filter((tab) => tab.id !== id).map((tab) => tab.id);
  return [
    { label: t.ctxNewWindow ?? "Open in a new window", disabled: docs.count < 2 || !toolbar.allowed(),
      run: () => void moveTabToNewWindow(id) },
    "sep",
    { label: t.ctxRename ?? "Rename…", shortcut: "F2", disabled: !active || !activeDoc.isOpen || !sideTabs.canRename,
      run: () => sideTabs.startRename(id) },
    "sep",
    { label: t.ctxCloseTab ?? "Close", shortcut: active ? "Ctrl+W" : undefined, run: () => void docs.close(id) },
    { label: t.ctxCloseOthers ?? "Close the others", disabled: others.length === 0,
      run: () => void (async () => { for (const o of others) await docs.close(o); })() },
  ];
}

async function moveTabToNewWindow(id: number): Promise<void> {
  if (docs.active?.id !== id) await docs.switchTo(id);
  if (docs.active?.id !== id) return;
  await detachTab(id, window.screenX + 80, window.screenY + 80);
}

function bookmarkMenuLabel(marked: boolean): string {
  const t = getTranslations(settingsModal.getSettings().language);
  const labels = bookmarkLabels(t);
  return (marked ? labels.remove : labels.add).replace(/\s*\([^)]*\)\s*$/, "");
}

function thumbMenu(page: number): ContextItem[] {
  const t = getTranslations(settingsModal.getSettings().language);
  const pages = pageSidebar.contextPages(page);
  const many = pages.length > 1;
  return [
    ...(!many ? [{
      label: bookmarkMenuLabel(activeDoc.isBookmarked(page)),
      shortcut: "Ctrl+B",
      run: () => togglePdfBookmark(page),
    }, "sep" as const] : []),
    { label: t.sbRotateLeft ?? "Rotate left", run: () => pageSidebar.requestRotate(pages, -1) },
    { label: t.ctxRotateRight ?? "Rotate right", run: () => pageSidebar.requestRotate(pages, 1) },
    "sep",
    { label: t.menuInsertBlank ?? "Insert blank page", run: () => pageSidebar.requestInsertBlankAfter(pages[pages.length - 1]!) },
    { label: t.ctxExtractPages ?? "Save as a new PDF…", run: () => pageSidebar.requestExport(pages) },
    "sep",
    { label: many ? fmt(t.sbDeleteCount ?? "Delete ({n})", { n: pages.length }) : (t.sbDelete ?? "Delete"), shortcut: "Del",
      danger: true, disabled: pages.length >= pageSidebar.pageCount, run: () => pageSidebar.requestDelete(pages) },
  ];
}

function pageMenu(withCopy: boolean, pageNum = viewer.currentPage): ContextItem[] {
  const t = getTranslations(settingsModal.getSettings().language);
  const hand = toolbar.pointerMode === "hand";
  return [
    ...(withCopy ? [{ label: t.ctxCopy ?? "Copy", shortcut: "Ctrl+C", run: () => void copySelectedText() }, "sep" as const] : []),
    { label: bookmarkMenuLabel(activeDoc.isBookmarked(pageNum)), shortcut: "Ctrl+B", run: () => togglePdfBookmark(pageNum) },
    "sep",
    { label: hand ? (t.ctxSelectText ?? "Select text") : (t.ctxHandTool ?? "Hand tool"),
      run: () => toolbar.setPointerMode(hand ? "select" : "hand") },
    "sep",
    { label: t.menuZoomIn ?? "Zoom in", shortcut: "Ctrl++", run: () => toolbar.dispatch({ type: "zoom-in" }) },
    { label: t.menuZoomOut ?? "Zoom out", shortcut: "Ctrl+-", run: () => toolbar.dispatch({ type: "zoom-out" }) },
    { label: t.menuFitWidth ?? "Fit to width", run: () => toolbar.dispatch({ type: "fit-width" }) },
    "sep",
    { label: t.menuPrintDialog ?? "Print…", shortcut: "Ctrl+P", run: () => toolbar.dispatch({ type: "print" }) },
  ];
}

function zoomMenu(): ContextItem[] {
  const t = getTranslations(settingsModal.getSettings().language);
  const level = (pct: number): ContextItem => ({
    label: `${pct} %`, run: () => toolbar.dispatch({ type: "zoom-set", scale: pct / 100 * CSS_UNITS }),
  });
  return [
    { label: t.menuFitWidth ?? "Fit to width", run: () => toolbar.dispatch({ type: "fit-width" }) },
    { label: t.menuFitHeight ?? "Fit to height", run: () => toolbar.dispatch({ type: "fit-height" }) },
    { label: t.ttRealSize ?? "Actual size (1:1)", run: () => toolbar.dispatch({ type: "zoom-real" }) },
    "sep",
    ...[50, 75, 100, 125, 150, 200, 300].map(level),
  ];
}

async function copySelectedText(): Promise<void> {
  const text = window.getSelection()?.toString() ?? "";
  if (text) await navigator.clipboard.writeText(text).catch(() => {});
}

document.addEventListener("contextmenu", (e: MouseEvent) => {
  const target = e.target as Element | null;
  if (editableTarget(target)) { ctxMenu.hide(); return; }
  e.preventDefault();
  let items: ContextItem[] = [];
  const tab = target?.closest<HTMLElement>(".side-tab[data-tab]");
  const thumb = target?.closest<HTMLElement>(".page-sidebar-thumb");
  if (target?.closest(".zoom-label") && viewer.isLoaded()) {
    items = zoomMenu();
  } else if (tab) {
    items = tabMenu(Number(tab.dataset["tab"]));
  } else if (thumb && viewer.isLoaded() && !activeDoc.busy) {
    items = thumbMenu(Number(thumb.dataset["page"]));
  } else if (target?.closest("#viewer-scroll .page-wrapper") && viewer.isLoaded()) {
    const wrapper = target.closest<HTMLElement>("#viewer-scroll .page-wrapper");
    const pageNum = Number(wrapper?.dataset["page"]) || viewer.currentPage;
    items = pageMenu(onSelectedText(e.clientX, e.clientY), pageNum);
  }
  ctxMenu.show(e.clientX, e.clientY, items);
});

window.addEventListener("keydown", async (e: KeyboardEvent) => {
  if (menuOwnsKey(e)) return;
  const command = toolbar.commandForKey(e);
  if (command?.type === "zoom-in" || command?.type === "zoom-out") {
    if (!viewer.isLoaded()) return;
    e.preventDefault();
    toolbar.dispatch(command);
    return;
  }
  const active = document.activeElement as HTMLElement | null;
  const typing = !!active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || active.isContentEditable);
  if (typing) return;
  if (e.key === "Enter" && workbench.isPending) {
    e.preventDefault();
    activeDoc.annotations.apply();
    return;
  }
  if (e.key !== "Escape") return;
  if (signaturePlacement.cancel()) {
    showToast(msg("msgSignatureCancelled"));
  } else if (workbench.isPending) {
    activeDoc.discardDraft();
  } else if (toolState.tool !== "select") {
    workbench.clearActiveTool();
  } else if (fullscreen) {
    await toggleFullscreen(false);
  }
});

function inkAround(wrapper: HTMLElement, r: DOMRect, background: RgbColor): RgbColor {
  const canvas = wrapper.querySelector<HTMLCanvasElement>(".page-canvas");
  const ctx = canvas?.getContext("2d", { willReadFrequently: true });
  if (!canvas || !ctx || r.width < 1 || r.height < 1) return { r: 0, g: 0, b: 0 };
  const box = canvas.getBoundingClientRect();
  const kx = canvas.width / box.width, ky = canvas.height / box.height;
  const x = Math.max(0, Math.floor((r.left - box.left) * kx)), y = Math.max(0, Math.floor((r.top - box.top) * ky));
  const w = Math.min(canvas.width - x, Math.ceil(r.width * kx)), h = Math.min(canvas.height - y, Math.ceil(r.height * ky));
  if (w < 1 || h < 1) return { r: 0, g: 0, b: 0 };
  try {
    return textColorFrom(ctx.getImageData(x, y, w, h).data, background);
  } catch {
    return { r: 0, g: 0, b: 0 };
  }
}

function backgroundAround(wrapper: HTMLElement, r: DOMRect): RgbColor {
  const white = { r: 255, g: 255, b: 255 };
  const canvas = wrapper.querySelector<HTMLCanvasElement>(".page-canvas");
  const ctx = canvas?.getContext("2d", { willReadFrequently: true });
  if (!canvas || !ctx || r.width < 1 || r.height < 1) return white;
  const box = canvas.getBoundingClientRect();
  const kx = canvas.width / box.width, ky = canvas.height / box.height;
  const x = Math.max(0, Math.floor((r.left - box.left) * kx)), y = Math.max(0, Math.floor((r.top - box.top) * ky));
  const w = Math.min(canvas.width - x, Math.ceil(r.width * kx)), h = Math.min(canvas.height - y, Math.ceil(r.height * ky));
  if (w < 1 || h < 1) return white;
  try {
    return backgroundColorFrom(ctx.getImageData(x, y, w, h).data);
  } catch {
    return white;
  }
}

document.getElementById("viewer-scroll")!.addEventListener("click", (e: MouseEvent) => {
  if (toolState.tool !== "etext") return;
  const wrapper = (e.target as HTMLElement).closest<HTMLElement>(".page-wrapper");
  const pv = wrapper && viewer.pageViews.find((p) => p.pageNum === Number(wrapper.dataset.page));
  if (!wrapper || !pv) return;
  if (pv.overlay.editTextAt(e.clientX, e.clientY)) { e.preventDefault(); return; }
  const span = (e.target as HTMLElement).closest<HTMLElement>(".page-text-layer span");
  if (!span || !span.dataset.pdf) return;
  e.preventDefault();
  window.getSelection()?.removeAllRanges();
  const [x, y, fontSize, width] = span.dataset.pdf.split(",").map(Number);
  const box = span.getBoundingClientRect();
  const background = backgroundAround(wrapper, box);
  const facts = span.dataset.font ? pv.fontFacts(span.dataset.font) : null;
  const font = matchPdfFont({ ...facts, generic: span.dataset.family }, installedFonts);
  const item: PageTextItem = {
    text: span.dataset.text ?? span.textContent ?? "",
    x, y, width, fontSize,
    family: font.fontFamily,
    background,
  };
  const style = {
    color: inkAround(wrapper, box, background), fontSize: Math.max(4, Math.round(fontSize * 2) / 2),
    bold: font.bold, italic: font.italic, underline: false,
    fontFamily: font.fontFamily, fontName: font.fontName,
  };
  workbench.adoptTextStyle(style);
  for (const p of viewer.pageViews) p.builtOverlay?.refreshStyle();
  pv.overlay.replaceText(item);
});

async function readPicture(path: string): Promise<Picture | null> {
  try {
    return await loadPictureFile(path);
  } catch (err) {
    showToast(msg("msgImageFailed", { err: errText(err) }), true);
    return null;
  }
}

async function placePicture(source: string | Picture, pv: PdfPageView, x: number, y: number): Promise<void> {
  const pic = typeof source === "string" ? await readPicture(source) : source;
  if (!pic) return;
  const page = pv.overlay.pageSizePt;
  const size = fitWithin(pic.width * 0.75, pic.height * 0.75, page.width * 0.6, page.height * 0.6);
  pv.overlay.placeImage(x, y, pic.data, size.width, size.height);
  if (toolState.tool !== "select") workbench.clearActiveTool();
}

async function placeInView(source: string | Picture): Promise<void> {
  const pv = viewer.pageViews.find((p) => p.pageNum === viewer.currentPage);
  if (!pv) return;
  const r = pv.overlay.screenRect;
  const view = document.getElementById("viewer-scroll")!.getBoundingClientRect();
  const top = Math.max(r.top, view.top), bottom = Math.min(r.bottom, view.bottom);
  await placePicture(source, pv, r.width / 2, (top + bottom) / 2 - r.top);
}

async function browsePicture(): Promise<void> {
  const path = await openImageDialog();
  if (path) await placeInView(path);
}

async function insertPicture(source?: Picture): Promise<void> {
  if (!viewer.isLoaded() || activeDoc.refuseIfProtected()) return;
  toolbar.setMode("annotate");
  if (toolbar.currentMode !== "annotate") return;
  if (source) await placeInView(source);
  else await browsePicture();
}

async function clipboardPicture(file: File): Promise<Picture | null> {
  try {
    const bmp = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    canvas.getContext("2d")!.drawImage(bmp, 0, 0);
    bmp.close();
    const data = canvas.toDataURL("image/png").split(",")[1] ?? "";
    return { data, width: canvas.width, height: canvas.height };
  } catch (err) {
    showToast(msg("msgImageFailed", { err: errText(err) }), true);
    return null;
  }
}

document.addEventListener("paste", async (e) => {
  const el = document.activeElement as HTMLElement | null;
  if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
  const item = Array.from(e.clipboardData?.items ?? []).find((i) => i.kind === "file" && i.type.startsWith("image/"));
  const file = item?.getAsFile();
  if (!viewer.isLoaded()) return;
  if (!file) {
    if (!clipboard.holds(e.clipboardData?.getData("text/plain") ?? "")) return;
    e.preventDefault();
    pasteAnnotation();
    return;
  }
  e.preventDefault();
  if (!toolbar.allowed()) return;
  const pic = await clipboardPicture(file);
  if (pic) await insertPicture(pic);
});

document.getElementById("viewer-scroll")!.addEventListener("mouseup", () => {
  if (toolState.tool !== "highlight" && toolState.tool !== "redact-text") return;
  setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const selectedText = sel.toString().trim();
    const rects: DOMRect[] = [];
    for (let i = 0; i < sel.rangeCount; i++) rects.push(...Array.from(sel.getRangeAt(i).getClientRects()));
    sel.removeAllRanges();
    const byPage = new Map<typeof viewer.pageViews[number], { left: number; top: number; right: number; bottom: number }[]>();
    const seen = new Set<string>();
    for (const r of rects) {
      if (r.width < 1 || r.height < 1) continue;
      const key = `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const pv = viewer.pageViews.find((p) => {
        const b = p.builtOverlay?.screenRect;
        return !!b && cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom;
      });
      if (!pv) continue;
      const b = pv.overlay.screenRect;
      const list = byPage.get(pv) ?? [];
      const next = { left: r.left - b.left, top: r.top - b.top, right: r.right - b.left, bottom: r.bottom - b.top };
      const same = list.find((o) => {
        const v = Math.min(o.bottom, next.bottom) - Math.max(o.top, next.top);
        return v > 0.5 * Math.min(o.bottom - o.top, next.bottom - next.top) && next.left <= o.right + 1 && next.right >= o.left - 1;
      });
      if (same) {
        same.left = Math.min(same.left, next.left); same.right = Math.max(same.right, next.right);
        same.top = Math.min(same.top, next.top); same.bottom = Math.max(same.bottom, next.bottom);
      } else list.push(next);
      byPage.set(pv, list);
    }
    for (const [pv, list] of byPage) {
      if (toolState.tool === "redact-text") pv.overlay.applyRedactText(list, selectedText);
      else pv.overlay.applyHighlight(list, toolState.highlightColor, toolState.highlightOpacity, toolState.highlightStyle);
    }
  }, 0);
});

const viewerScrollEl = document.getElementById("viewer-scroll")!;
const wheelScroller = isLinux ? new SmoothWheelScroller(viewerScrollEl) : null;

viewerScrollEl.addEventListener("wheel", async (e: WheelEvent) => {
  if (!e.ctrlKey) {
    if (e.defaultPrevented) return;
    if (wheelScroller && viewer.isLoaded()) {
      const { dx, dy, discrete } = normalizeWheelDelta({
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        shiftKey: e.shiftKey,
        horizontalMode: viewer.scrollMode === "horizontal",
        clientWidth: viewerScrollEl.clientWidth,
        clientHeight: viewerScrollEl.clientHeight,
      });
      if (dx === 0 && dy === 0) return;
      if (discrete || wheelScroller.isAnimating) {
        e.preventDefault();
        wheelScroller.scrollBy(dx, dy);
        return;
      }
    }
    if (viewer.scrollMode === "horizontal" && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? viewerScrollEl.clientWidth : 1;
      viewerScrollEl.scrollLeft += e.deltaY * lines;
    }
    return;
  }
  if (!e.ctrlKey || !viewer.isLoaded()) return;
  wheelScroller?.cancel();
  e.preventDefault();
  const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  zoom.wheelBy(px, { x: e.clientX, y: e.clientY });
}, { passive: false });

function viewerCenter(): { x: number; y: number } {
  const r = document.getElementById("viewer-scroll")!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

async function handleDrop(paths: string[], at: { x: number; y: number } | null, gap: number | null): Promise<void> {
  const pdfs = paths.filter((p) => p.toLowerCase().endsWith(".pdf"));
  const images = paths.filter(isImagePath);
  const books = paths.filter((p) => openKind(p) === "epub" || openKind(p) === null);
  if (books.length > 0) {
    for (const path of [...books, ...pdfs]) await openPath(path);
    return;
  }
  if (pdfs.length === 0 && images.length === 0) return;
  if (gap !== null && viewer.isLoaded()) {
    if (!toolbar.allowed()) return;
    if (images.length > 0) {
      if (await activeDoc.insertFiles(gap, images)) showToast(msg("msgPagesUpdated"));
    } else if (await activeDoc.insertFiles(gap, [pdfs[0]])) {
      showToast(msg("msgPagesUpdated"));
    }
    return;
  }
  if (images.length > 0 && at && viewer.isLoaded()) {
    const wrapper = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>(".page-wrapper");
    const pv = wrapper && viewer.pageViews.find((v) => v.pageNum === Number(wrapper.dataset.page));
    if (pv) {
      const r = pv.overlay.screenRect;
      await placePicture(images[0], pv, at.x - r.left, at.y - r.top);
      return;
    }
  }
  if (pdfs.length > 0) {
    for (const pdf of pdfs) await openPath(pdf);
  } else if (!viewer.isLoaded()) {
    await openPictures(images);
  } else {
    showToast(msg("msgDropImageOnPage"));
  }
}

(async () => {
  try {
    await appWindow.onDragDropEvent(async (event) => {
      if (tour.isOpen) return;
      const p = event.payload;
      const at = "position" in p ? { x: p.position.x / devicePixelRatio, y: p.position.y / devicePixelRatio } : null;
      const onTabs = !!at && sideTabs.contains(at.x, at.y);
      if (p.type === "over" || p.type === "enter") {
        document.body.classList.add("drag-over");
        sideTabs.setDropTarget(onTabs);
        if (onTabs) pageSidebar.hideExternalDrop();
        else if (at && viewer.isLoaded()) pageSidebar.externalDropAt(at.x, at.y);
      } else if (p.type === "leave") {
        document.body.classList.remove("drag-over");
        sideTabs.setDropTarget(false);
        pageSidebar.hideExternalDrop();
      } else if (p.type === "drop") {
        document.body.classList.remove("drag-over");
        sideTabs.setDropTarget(false);
        if (onTabs) { pageSidebar.hideExternalDrop(); await openInTabs(p.paths); return; }
        const gap = at && viewer.isLoaded() ? pageSidebar.externalDropAt(at.x, at.y) : null;
        pageSidebar.hideExternalDrop();
        await handleDrop(p.paths, at, gap);
      }
    });
  } catch {
  }
})();
