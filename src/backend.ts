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
  onCompressProgress,
  openDefaultAppsSettings,
  pickDirectoryDialog,
  quickLookState,
  registerPdfHandler,
  registerPrintVerb,
  saveAsDialog,
  savePdfDialog,
  setQuickLook,
  unregisterPdfHandler,
  writeImageFile,
  type CompressEstimate,
  type CompressLevel,
  type CompressResult,
  type QuickLookState,
} from "./tauri-bridge";

export interface Backend {
  savePdfDialog(suggested: string): Promise<string | null>;
  saveAsDialog(suggested: string, format: DocFormat): Promise<string | null>;
  pickDirectory(): Promise<string | null>;

  existingFiles(paths: string[]): Promise<string[]>;
  writeImageFile(path: string, data: string): Promise<void>;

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
