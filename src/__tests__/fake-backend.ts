import { vi } from "vitest";
import type { Backend, Feedback, SettingsHost } from "../backend";
import type { PdfSignatureInfo, SplitRange } from "../tauri-bridge";
import type { TextDoc } from "../text-layout";

export function fakeBackend(answers: { savePath?: string | null; dir?: string | null; existing?: string[] } = {}) {
  const written = new Map<string, string>();
  const backend: Backend = {
    savePdfDialog: vi.fn(async () => (answers.savePath === undefined ? "/out/saved.pdf" : answers.savePath)),
    saveAsDialog: vi.fn(async (suggested: string) => (answers.savePath === undefined ? `/out/${suggested}` : answers.savePath)),
    pickDirectory: vi.fn(async () => (answers.dir === undefined ? "/out" : answers.dir)),
    existingFiles: vi.fn(async (paths: string[]) => paths.filter((p) => answers.existing?.includes(p))),
    writeImageFile: vi.fn(async (path: string, data: string) => { written.set(path, data); }),
    extractPages: vi.fn(async () => {}),
    extractPagesToTemp: vi.fn(async () => "/tmp/pages.pdf"),
    openPagesInNewWindow: vi.fn(async () => {}),
    splitPdf: vi.fn(async (_input: string, dir: string, stem: string, ranges: SplitRange[]) => ranges.map((_, i) => `${dir}/${stem}-${i + 1}.pdf`)),
    signPdf: vi.fn(async (): Promise<PdfSignatureInfo> => ({
      fieldName: "EzSig", signer: "Alice", issuer: "CA", reason: "", location: "", signingTime: "", subFilter: "",
      thumbprint: "", isPades: true, coversWholeFile: true, digestMatches: true, status: "intact",
    })),
    exportFlattenedPages: vi.fn(async () => {}),
    extractText: vi.fn(async (): Promise<TextDoc> => ({ title: "t", pages: [] })),
    convertText: vi.fn(async () => {}),
    estimateCompression: vi.fn(async () => ({ originalBytes: 2_097_152, losslessBytes: 2e6, balancedBytes: 1e6, maximumBytes: 5e5 })),
    compress: vi.fn(async () => ({ originalBytes: 2_097_152, compressedBytes: 1_048_576, reachedTarget: true })),
    cancelCompression: vi.fn(async () => {}),
    onCompressProgress: vi.fn(async () => () => {}),
  };
  return { backend, written };
}

export function fakeSettingsHost(overrides: Partial<SettingsHost> = {}) {
  const host: SettingsHost = {
    checkPdfAssociation: vi.fn(async () => false),
    registerPdfHandler: vi.fn(async () => {}),
    unregisterPdfHandler: vi.fn(async () => {}),
    registerPrintVerb: vi.fn(async () => {}),
    openDefaultAppsSettings: vi.fn(async () => {}),
    quickLookState: vi.fn(async () => ({ available: false, enabled: false })),
    setQuickLook: vi.fn(async () => {}),
    ...overrides,
  };
  return host;
}

export function fakeFeedback(yes = true) {
  const toasts: { text: string; isError: boolean }[] = [];
  const ui: Feedback = {
    notify: (text, isError = false) => { toasts.push({ text, isError }); },
    ask: vi.fn(async () => yes),
  };
  return { ui, toasts };
}
