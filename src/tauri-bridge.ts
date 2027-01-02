import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toCommandError } from "./errors";
import type { Sheet } from "./print-layout";
import type { PrintPage } from "./print-source";
import type { Mat3, TextRun } from "./page-adjustment";
import type { TextDoc } from "./text-layout";
import type { DocFormat } from "./export-modal";
import type { OcrLanguage, OcrResult } from "./ocr-modal";
import type { FormFieldValue, StoredAnnotation } from "./models";
import { withDrawing } from "./strokes";
import type { AudioHost, AudioJob, SpokenRequest, VoiceHost, VoiceMessage } from "./speaker";
import type { FolderEntry, SavedFolder } from "./open-folder";
import type { RecoveredDocument, RecoveryState } from "./recovery";

export interface DisplayCopy {
  annotations: StoredAnnotation[];
  workingCopy: boolean;
}

export interface StartupArgs {
  filePath: string | null;
  extraFiles?: string[];
  shouldPrint: boolean;
  unsaved?: boolean;
  savePath?: string | null;
  dirty?: boolean;
  password?: string | null;
  unlocked?: boolean;
  newPassword?: string | null;
  page?: number;
}

export interface LeftBehind {
  id: string;
  name: string;
}

export interface QuickLookState {
  available: boolean;
  enabled: boolean;
}

export interface SplitRange {
  start: number;
  end: number;
}

export interface PrinterList {
  printers: string[];
  defaultPrinter: string;
}

export type UpdateChannel = "store" | "installer" | "appImage" | "dmg" | "other";

export interface UpdateStatus {
  current: string;
  latest: string;
  upToDate: boolean;
  channel: UpdateChannel;
}

export type UpdateOutcome = "restarting" | "opened" | "otherWindows";

export type UpdatePrepared = "ready" | "manual";

export type PageSlot =
  | { kind: "original"; page: number; rotation: number }
  | { kind: "blank"; width: number; height: number; rotation: number }
  | { kind: "imported"; path: string; page: number; rotation: number }
  | { kind: "image"; data: string; rotation: number };

export interface CompressResult {
  originalBytes: number;
  compressedBytes: number;
  reachedTarget: boolean;
}

export type CompressLevel = "lossless" | "balanced" | "maximum" | "target";

export interface CompressEstimate {
  originalBytes: number;
  losslessBytes: number;
  balancedBytes: number;
  maximumBytes: number;
}

export interface PagePicture {
  page: number;
  jpegBase64: string;
  widthPx: number;
  heightPx: number;
  view: [number, number, number, number];
}

export interface RedactMark {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  shape?: string;
  points?: [number, number][];
  text?: string;
}

export interface StraightenedPage extends PagePicture {
  map: Mat3;
  text: TextRun[];
}

export interface OcrPageWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrPageLayer {
  page: number;
  words: OcrPageWord[];
}

export interface CertificateSummary {
  id: string;
  subject: string;
  issuer: string;
  notAfter: string | null;
  source: string;
}

export interface PdfSignatureInfo {
  fieldName: string;
  signer: string;
  issuer: string;
  reason: string | null;
  location: string | null;
  signingTime: string | null;
  subFilter: string | null;
  thumbprint: string | null;
  isPades: boolean;
  coversWholeFile: boolean;
  digestMatches: boolean;
  status: "intact" | "modified" | "unknown";
}

export interface VisibleStamp {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SignPdfRequest {
  thumbprint?: string;
  p12Path?: string;
  password?: string;
  reason?: string;
  location?: string;
  visible?: VisibleStamp;
}

export interface PageAdjust {
  page: number;
  crop?: [number, number, number, number];
  flipH?: boolean;
  flipV?: boolean;
}

export interface BookTocInput {
  label: string;
  path: string;
  fragment: string;
  depth: number;
}

export interface BookPdfExportArgs {
  output: string;
  title: string;
  author: string;
  spine: string[];
  toc: BookTocInput[];
  chapters: string[];
}

export interface LoadedPicture {
  data: string;
  width: number;
  height: number;
}

export interface IpcCommands {
  open_pages_dialog: { args: undefined; result: string[] };
  open_documents_dialog: { args: undefined; result: string[] };
  open_document_dialog: { args: undefined; result: string | null };
  pictures_to_new_pdf: { args: { imagePaths: string[]; name: string }; result: string };
  save_pdf_dialog: { args: { currentPath: string }; result: string | null };
  rename_file: { args: { from: string; to: string }; result: void };
  saved_folders: { args: undefined; result: SavedFolder[] };
  pick_folder: { args: undefined; result: SavedFolder | null };
  save_folder: { args: { path: string }; result: SavedFolder | null };
  forget_folder: { args: { path: string }; result: void };
  list_folder: { args: { path: string }; result: FolderEntry[] };
  open_folder_file: { args: { path: string }; result: void };
  file_identity: { args: { path: string }; result: string | null };
  list_system_fonts: { args: Record<string, never>; result: string[] };
  list_pdf_fonts: { args: { filePath: string; password: string | null }; result: string[] };
  get_page_count: { args: { filePath: string }; result: number };
  save_annotated_pdf: {
    args: { inputPath: string; outputPath: string; annotations: ReturnType<typeof withDrawing>[]; formFields: FormFieldValue[] };
    result: void;
  };
  strip_annotation_streams: { args: { inputPath: string; outputPath: string }; result: boolean };
  open_for_display: { args: { filePath: string; workingPath: string }; result: DisplayCopy };
  inflate_raw: { args: Uint8Array; result: ArrayBuffer };
  can_print_html_to_pdf: { args: undefined; result: boolean };
  export_book_pdf: { args: BookPdfExportArgs & { progress: Channel<number> }; result: void };
  read_aloud_available: { args: undefined; result: boolean };
  start_voice: { args: { messages: Channel<VoiceMessage> }; result: void };
  say: { args: SpokenRequest & Record<string, unknown>; result: void };
  cancel_speech: { args: { through: number }; result: void };
  stop_voice: { args: undefined; result: void };
  export_audio: { args: { job: AudioJob; output: string; progress: Channel<number> }; result: number };
  stop_audio_export: { args: undefined; result: void };
  open_file_in_new_window: { args: { path: string }; result: void };
  get_startup_args: { args: undefined; result: StartupArgs };
  check_pdf_association: { args: undefined; result: boolean };
  quick_look_state: { args: undefined; result: QuickLookState };
  set_quick_look: { args: { enabled: boolean }; result: void };
  is_default_pdf_reader: { args: undefined; result: boolean };
  register_pdf_handler: { args: undefined; result: void };
  unregister_pdf_handler: { args: undefined; result: void };
  register_print_verb: { args: undefined; result: void };
  extract_pdf_pages: { args: { inputPath: string; outputPath: string; pages: number[] }; result: void };
  split_pdf: { args: { inputPath: string; outputDir: string; baseName: string; ranges: SplitRange[] }; result: string[] };
  pick_directory_dialog: { args: undefined; result: string | null };
  list_printers: { args: undefined; result: PrinterList };
  printer_sheet: { args: { printerName: string | null; orientation: string | null }; result: Sheet };
  print_pages: {
    args: {
      pages: PrintPage[];
      printerName: string | null;
      copies: number | null;
      orientation: string | null;
    };
    result: void;
  };
  open_default_apps_settings: { args: undefined; result: void };
  open_url: { args: { url: string }; result: void };
  check_for_update: { args: undefined; result: UpdateStatus };
  install_update: { args: undefined; result: UpdateOutcome };
  prepare_update: { args: undefined; result: UpdatePrepared };
  rearrange_pages: { args: { inputPath: string; outputPath: string; slots: PageSlot[] }; result: void };
  compress_pdf: {
    args: { inputPath: string; outputPath: string; level: CompressLevel; targetBytes: number | null };
    result: CompressResult;
  };
  export_flattened_pages: { args: { inputPath: string; outputPath: string; pages: number[] }; result: void };
  cancel_compression: { args: undefined; result: void };
  estimate_compression: { args: { inputPath: string }; result: CompressEstimate };
  straighten_pages: { args: { inputPath: string; outputPath: string; pages: StraightenedPage[] }; result: void };
  embed_ocr_text: { args: { inputPath: string; outputPath: string; layers: OcrPageLayer[] }; result: void };
  redact_pages: {
    args: {
      inputPath: string;
      outputPath: string;
      pages: PagePicture[];
      marks?: RedactMark[];
      terms?: string[];
    };
    result: number[];
  };
  watermark_pages: { args: { inputPath: string; outputPath: string; pages: PagePicture[] }; result: void };
  open_image_dialog: { args: undefined; result: string | null };
  open_stamp_dialog: { args: undefined; result: string | null };
  load_svg: { args: { path: string }; result: string };
  load_picture: { args: { path: string }; result: LoadedPicture };
  adjust_pages: { args: { inputPath: string; outputPath: string; pages: PageAdjust[] }; result: void };
  encrypt_pdf: { args: { inputPath: string; outputPath: string; password: string }; result: void };
  decrypt_pdf: { args: { inputPath: string; outputPath: string; password: string }; result: void };
  list_signing_certificates: { args: undefined; result: CertificateSummary[] };
  open_certificate_dialog: { args: undefined; result: string | null };
  inspect_pdf_signatures: { args: { filePath: string }; result: PdfSignatureInfo[] };
  sign_pdf_with_certificate: {
    args: { inputPath: string; outputPath: string; request: SignPdfRequest };
    result: PdfSignatureInfo;
  };
  open_images_dialog: { args: undefined; result: string[] };
  temp_tag: { args: undefined; result: string };
  existing_files: { args: { paths: string[] }; result: string[] };
  write_image_file: { args: { path: string; data: string }; result: void };
  convert_text: { args: { doc: TextDoc; format: DocFormat; output: string }; result: void };
  save_as_dialog: { args: { suggested: string; format: DocFormat | "mp3" }; result: string | null };
  ocr_languages: { args: undefined; result: OcrLanguage[] };
  ocr_image: { args: { data: string; language: string | null }; result: OcrResult };
  open_pages_in_new_window: {
    args: { inputPath: string; pages: number[]; name: string; unlocked: boolean; x: number; y: number };
    result: void;
  };
  extract_pages_to_temp: { args: { inputPath: string; pages: number[]; name: string }; result: string };
  tab_drag_hover: { args: { x: number; y: number }; result: boolean };
  tab_drag_end: { args: undefined; result: void };
  move_tab: {
    args: { x: number; y: number; tab: StartupArgs; name: string | null; allowNew: boolean };
    result: "merged" | "window" | "stayed";
  };
  save_recovery: {
    args: { key: string; base: string | null; name: string; savePath: string | null; state: RecoveryState };
    result: void;
  };
  clear_recovery: { args: { key: string }; result: void };
  list_recoveries: { args: undefined; result: LeftBehind[] };
  restore_recovery: { args: { id: string }; result: RecoveredDocument };
  discard_recovery: { args: { id: string }; result: void };
  set_resize_border: { args: { visible: boolean }; result: void };
}

export type IpcStubAnswers = {
  [K in keyof IpcCommands]?: (args: IpcCommands[K]["args"]) => IpcCommands[K]["result"];
};

export type IpcTransport = <K extends keyof IpcCommands>(
  cmd: K,
  args?: IpcCommands[K]["args"],
) => Promise<IpcCommands[K]["result"]>;

const tauriTransport: IpcTransport = (cmd, args) =>
  invoke(cmd, args as unknown as Record<string, unknown> | undefined);

let activeTransport: IpcTransport = tauriTransport;

export function setIpcTransport(transport: IpcTransport | null): void {
  activeTransport = transport ?? tauriTransport;
}

async function call<K extends keyof IpcCommands>(
  cmd: K,
  ...rest: IpcCommands[K]["args"] extends undefined ? [] : [args: IpcCommands[K]["args"]]
): Promise<IpcCommands[K]["result"]> {
  try {
    return await activeTransport(cmd, rest[0]);
  } catch (e) {
    throw toCommandError(e);
  }
}

export async function openPagesDialog(): Promise<string[]> {
  return call("open_pages_dialog");
}

export async function openDocumentsDialog(): Promise<string[]> {
  return call("open_documents_dialog");
}

export async function openDocumentDialog(): Promise<string | null> {
  return call("open_document_dialog");
}

export async function picturesToNewPdf(imagePaths: string[], name: string): Promise<string> {
  return call("pictures_to_new_pdf", { imagePaths, name });
}

export async function savePdfDialog(currentPath: string): Promise<string | null> {
  return call("save_pdf_dialog", { currentPath });
}

export async function renameFile(from: string, to: string): Promise<void> {
  return call("rename_file", { from, to });
}

export async function fileIdentity(path: string): Promise<string | null> {
  return call("file_identity", { path });
}

export async function listSystemFonts(): Promise<string[]> {
  return call("list_system_fonts", {});
}

export async function listPdfFonts(filePath: string, password: string | null): Promise<string[]> {
  return call("list_pdf_fonts", { filePath, password });
}

export async function getPageCount(filePath: string): Promise<number> {
  return call("get_page_count", { filePath });
}

export async function saveAnnotatedPdf(
  inputPath: string,
  outputPath: string,
  annotations: StoredAnnotation[],
  formFields: FormFieldValue[] = [],
): Promise<void> {
  return call("save_annotated_pdf", { inputPath, outputPath, annotations: annotations.map(withDrawing), formFields });
}

export async function stripAnnotationStreams(inputPath: string, outputPath: string): Promise<boolean> {
  return call("strip_annotation_streams", { inputPath, outputPath });
}

export async function openForDisplay(filePath: string, workingPath: string): Promise<DisplayCopy> {
  return call("open_for_display", { filePath, workingPath });
}

export async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await call("inflate_raw", data));
}

export async function canPrintHtmlToPdf(): Promise<boolean> {
  return call("can_print_html_to_pdf");
}

export async function exportBookPdf(request: BookPdfExportArgs, done: (n: number) => void): Promise<void> {
  const progress = new Channel<number>();
  progress.onmessage = done;
  return call("export_book_pdf", { ...request, progress });
}

export const voiceHost: VoiceHost = {
  readAloudAvailable: () => call("read_aloud_available"),
  startVoice: (onMessage) => {
    const messages = new Channel<VoiceMessage>();
    messages.onmessage = onMessage;
    return call("start_voice", { messages });
  },
  say: (request) => call("say", { ...request }),
  cancelSpeech: (through) => call("cancel_speech", { through }),
  stopVoice: () => call("stop_voice"),
};

export const audioHost: AudioHost = {
  exportAudio: (job, output, onProgress) => {
    const progress = new Channel<number>();
    progress.onmessage = onProgress;
    return call("export_audio", { job, output, progress });
  },
  stopAudioExport: () => call("stop_audio_export"),
};

export async function openFileInNewWindow(path: string): Promise<void> {
  return call("open_file_in_new_window", { path });
}

export async function getStartupArgs(): Promise<StartupArgs> {
  return call("get_startup_args");
}

export async function checkPdfAssociation(): Promise<boolean> {
  return call("check_pdf_association");
}

export async function quickLookState(): Promise<QuickLookState> {
  return call("quick_look_state");
}

export async function setQuickLook(enabled: boolean): Promise<void> {
  return call("set_quick_look", { enabled });
}

export async function isDefaultPdfReader(): Promise<boolean> {
  return call("is_default_pdf_reader");
}

export async function registerPdfHandler(): Promise<void> {
  return call("register_pdf_handler");
}

export async function unregisterPdfHandler(): Promise<void> {
  return call("unregister_pdf_handler");
}

export async function registerPrintVerb(): Promise<void> {
  return call("register_print_verb");
}

export async function extractPdfPages(inputPath: string, outputPath: string, pages: number[]): Promise<void> {
  return call("extract_pdf_pages", { inputPath, outputPath, pages });
}

export async function splitPdf(
  inputPath: string,
  outputDir: string,
  baseName: string,
  ranges: SplitRange[],
): Promise<string[]> {
  return call("split_pdf", { inputPath, outputDir, baseName, ranges });
}

export async function pickDirectoryDialog(): Promise<string | null> {
  return call("pick_directory_dialog");
}

export async function listPrinters(): Promise<PrinterList> {
  return call("list_printers");
}

export async function printerSheet(printerName?: string, orientation?: string): Promise<Sheet> {
  return call("printer_sheet", { printerName: printerName ?? null, orientation: orientation ?? null });
}

export async function printPages(
  pages: PrintPage[],
  printerName?: string,
  copies?: number,
  orientation?: string,
): Promise<void> {
  return call("print_pages", {
    pages,
    printerName: printerName ?? null,
    copies: copies ?? null,
    orientation: orientation ?? null,
  });
}

export async function openDefaultAppsSettings(): Promise<void> {
  return call("open_default_apps_settings");
}

export async function openUrl(url: string): Promise<void> {
  return call("open_url", { url });
}

export async function checkForUpdate(): Promise<UpdateStatus> {
  return call("check_for_update");
}

export async function installUpdate(): Promise<UpdateOutcome> {
  return call("install_update");
}

export async function prepareUpdate(): Promise<UpdatePrepared> {
  return call("prepare_update");
}

export async function rearrangePages(inputPath: string, outputPath: string, slots: PageSlot[]): Promise<void> {
  return call("rearrange_pages", { inputPath, outputPath, slots });
}

export async function compressPdf(
  inputPath: string,
  outputPath: string,
  level: CompressLevel,
  targetBytes?: number,
): Promise<CompressResult> {
  return call("compress_pdf", { inputPath, outputPath, level, targetBytes: targetBytes ?? null });
}

export async function exportFlattenedPages(inputPath: string, outputPath: string, pages: number[]): Promise<void> {
  return call("export_flattened_pages", { inputPath, outputPath, pages });
}

export async function cancelCompression(): Promise<void> {
  return call("cancel_compression");
}

export async function onCompressProgress(cb: (share: number) => void): Promise<() => void> {
  return listen<number>("compress-progress", (e) => cb(e.payload));
}

export async function estimateCompression(inputPath: string): Promise<CompressEstimate> {
  return call("estimate_compression", { inputPath });
}

export async function straightenPages(inputPath: string, outputPath: string, pages: StraightenedPage[]): Promise<void> {
  return call("straighten_pages", { inputPath, outputPath, pages });
}

export async function embedOcrText(inputPath: string, outputPath: string, layers: OcrPageLayer[]): Promise<void> {
  return call("embed_ocr_text", { inputPath, outputPath, layers });
}

export async function redactPages(
  inputPath: string,
  outputPath: string,
  pages: PagePicture[],
  marks?: RedactMark[],
  terms?: string[],
): Promise<number[]> {
  return call("redact_pages", {
    inputPath,
    outputPath,
    pages,
    ...(marks ? { marks } : {}),
    ...(terms ? { terms } : {}),
  });
}

export async function watermarkPages(inputPath: string, outputPath: string, pages: PagePicture[]): Promise<void> {
  return call("watermark_pages", { inputPath, outputPath, pages });
}

export async function savedFolders(): Promise<SavedFolder[]> {
  return call("saved_folders");
}

export async function pickFolder(): Promise<SavedFolder | null> {
  return call("pick_folder");
}

export async function saveFolder(path: string): Promise<SavedFolder | null> {
  return call("save_folder", { path });
}

export async function forgetFolder(path: string): Promise<void> {
  return call("forget_folder", { path });
}

export async function listFolder(path: string): Promise<FolderEntry[]> {
  return call("list_folder", { path });
}

export async function openFolderFile(path: string): Promise<void> {
  return call("open_folder_file", { path });
}

export async function openImageDialog(): Promise<string | null> {
  return call("open_image_dialog");
}

export async function openStampDialog(): Promise<string | null> {
  return call("open_stamp_dialog");
}

export async function loadSvgFile(path: string): Promise<string> {
  return call("load_svg", { path });
}

export async function loadPictureFile(path: string): Promise<LoadedPicture> {
  return call("load_picture", { path });
}

export async function adjustPages(inputPath: string, outputPath: string, pages: PageAdjust[]): Promise<void> {
  return call("adjust_pages", { inputPath, outputPath, pages });
}

export async function encryptPdf(inputPath: string, outputPath: string, password: string): Promise<void> {
  return call("encrypt_pdf", { inputPath, outputPath, password });
}

export async function decryptPdf(inputPath: string, outputPath: string, password: string): Promise<void> {
  return call("decrypt_pdf", { inputPath, outputPath, password });
}

export async function listSigningCertificates(): Promise<CertificateSummary[]> {
  return call("list_signing_certificates");
}

export async function openCertificateDialog(): Promise<string | null> {
  return call("open_certificate_dialog");
}

export async function inspectPdfSignatures(filePath: string): Promise<PdfSignatureInfo[]> {
  return call("inspect_pdf_signatures", { filePath });
}

export async function signPdfWithCertificate(
  inputPath: string,
  outputPath: string,
  request: SignPdfRequest,
): Promise<PdfSignatureInfo> {
  return call("sign_pdf_with_certificate", { inputPath, outputPath, request });
}

export async function openImagesDialog(): Promise<string[]> {
  return call("open_images_dialog");
}

export async function tempTag(): Promise<string> {
  return call("temp_tag");
}

export async function existingFiles(paths: string[]): Promise<string[]> {
  return call("existing_files", { paths });
}

export async function writeImageFile(path: string, data: string): Promise<void> {
  return call("write_image_file", { path, data });
}

export async function convertText(doc: TextDoc, format: DocFormat, output: string): Promise<void> {
  return call("convert_text", { doc, format, output });
}

export async function saveAsDialog(suggested: string, format: DocFormat | "mp3"): Promise<string | null> {
  return call("save_as_dialog", { suggested, format });
}

export async function ocrLanguages(): Promise<OcrLanguage[]> {
  return call("ocr_languages");
}

export async function ocrImage(data: string, language: string): Promise<OcrResult> {
  return call("ocr_image", { data, language: language || null });
}

export async function openPagesInNewWindow(
  inputPath: string,
  pages: number[],
  name: string,
  unlocked: boolean,
  x: number,
  y: number,
): Promise<void> {
  return call("open_pages_in_new_window", { inputPath, pages, name, unlocked, x, y });
}

export async function extractPagesToTemp(inputPath: string, pages: number[], name: string): Promise<string> {
  return call("extract_pages_to_temp", { inputPath, pages, name });
}

export async function tabDragHover(x: number, y: number): Promise<boolean> {
  return call("tab_drag_hover", { x, y });
}

export async function tabDragEnd(): Promise<void> {
  return call("tab_drag_end");
}

export async function moveTab(
  x: number,
  y: number,
  tab: StartupArgs,
  name: string | null,
  allowNew: boolean,
): Promise<"merged" | "window" | "stayed"> {
  return call("move_tab", { x, y, tab, name, allowNew });
}

export async function saveRecovery(
  key: string,
  base: string | null,
  name: string,
  savePath: string | null,
  state: RecoveryState,
): Promise<void> {
  return call("save_recovery", { key, base, name, savePath, state });
}

export async function clearRecovery(key: string): Promise<void> {
  return call("clear_recovery", { key });
}

export async function listRecoveries(): Promise<LeftBehind[]> {
  return call("list_recoveries");
}

export async function restoreRecovery(id: string): Promise<RecoveredDocument> {
  return call("restore_recovery", { id });
}

export async function discardRecovery(id: string): Promise<void> {
  return call("discard_recovery", { id });
}

export async function setResizeBorder(visible: boolean): Promise<void> {
  return call("set_resize_border", { visible });
}
