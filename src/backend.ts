import type { DocFormat } from "./export-modal";
import { extractText } from "./text-extract";
import type { TextDoc } from "./text-layout";
import {
  cancelCompression,
  checkPdfAssociation,
  compressPdf,
  convertText,
  estimateCompression,
  existingFiles,
  exportFlattenedPages,
  extractPagesToTemp,
  extractPdfPages,
  onCompressProgress,
  openDefaultAppsSettings,
  openPagesInNewWindow,
  pickDirectoryDialog,
  quickLookState,
  registerPdfHandler,
  registerPrintVerb,
  saveAsDialog,
  savePdfDialog,
  setQuickLook,
  signPdfWithCertificate,
  splitPdf,
  unregisterPdfHandler,
  writeImageFile,
  type CompressEstimate,
  type CompressLevel,
  type CompressResult,
  type QuickLookState,
  type PdfSignatureInfo,
  type SignPdfRequest,
  type SplitRange,
} from "./tauri-bridge";

export interface Backend {
  savePdfDialog(suggested: string): Promise<string | null>;
  saveAsDialog(suggested: string, format: DocFormat | "mp3"): Promise<string | null>;
  pickDirectory(): Promise<string | null>;

  existingFiles(paths: string[]): Promise<string[]>;
  writeImageFile(path: string, data: string): Promise<void>;

  extractPages(input: string, output: string, pages: number[]): Promise<void>;
  extractPagesToTemp(input: string, pages: number[], name: string): Promise<string>;
  openPagesInNewWindow(input: string, pages: number[], name: string, unlocked: boolean, x: number, y: number): Promise<void>;
  splitPdf(input: string, dir: string, stem: string, ranges: SplitRange[]): Promise<string[]>;
  signPdf(input: string, output: string, request: SignPdfRequest): Promise<PdfSignatureInfo>;
  exportFlattenedPages(input: string, output: string, pages: number[]): Promise<void>;
  extractText(path: string, pages: number[], title: string): Promise<TextDoc>;
  convertText(doc: TextDoc, format: DocFormat, output: string): Promise<void>;
  estimateCompression(input: string): Promise<CompressEstimate>;
  compress(input: string, output: string, level: CompressLevel, targetBytes?: number): Promise<CompressResult>;
  cancelCompression(): Promise<void>;
  onCompressProgress(cb: (share: number) => void): Promise<() => void>;
}

export interface SettingsHost {
  checkPdfAssociation(): Promise<boolean>;
  registerPdfHandler(): Promise<void>;
  unregisterPdfHandler(): Promise<void>;
  registerPrintVerb(): Promise<void>;
  openDefaultAppsSettings(): Promise<void>;
  quickLookState(): Promise<QuickLookState>;
  setQuickLook(enabled: boolean): Promise<void>;
}

export interface Feedback {
  notify(text: string, isError?: boolean): void;
  ask(text: string, title?: string): Promise<boolean>;
}

export const tauriBackend: Backend = {
  savePdfDialog,
  saveAsDialog,
  pickDirectory: pickDirectoryDialog,
  existingFiles,
  writeImageFile,
  extractPages: extractPdfPages,
  extractPagesToTemp,
  openPagesInNewWindow,
  splitPdf,
  signPdf: signPdfWithCertificate,
  exportFlattenedPages,
  extractText,
  convertText,
  estimateCompression,
  compress: compressPdf,
  cancelCompression,
  onCompressProgress,
};

export const tauriSettingsHost: SettingsHost = {
  checkPdfAssociation,
  registerPdfHandler,
  unregisterPdfHandler,
  registerPrintVerb,
  openDefaultAppsSettings,
  quickLookState,
  setQuickLook,
};
