import type { Backend, Feedback } from "./backend";
import type { DocumentSession } from "./document-session";
import { pageFileName } from "./export-modal";
import { fileNameOf } from "./file-paths";
import type { IdentifyModal } from "./identify-modal";
import type { Messages } from "./messages";
import type { PagePicture } from "./tauri-bridge";
import { copyScore, drawWatermark, recipientCode, watermarkSeed, type DotReading, type WatermarkSeed } from "./watermark";
import type { PagePreview, SeedSource, WatermarkModal, WatermarkRequest } from "./watermark-modal";

const KEY_STORAGE = "ezreader.watermarkKey";
const REGISTRY_STORAGE = "ezreader.watermarkCopies";
const REGISTRY_LIMIT = 2000;

export const MATCH_THRESHOLD = 7;
export const PAGES_TO_READ = 3;

export type LedgerStorage = Pick<globalThis.Storage, "getItem" | "setItem">;

export interface CopyRecord {
  fingerprint: string;
  code: string | null;
  recipient?: string | null;
  text: string;
  date: string | null;
  pages: number[];
  file: string;
  madeAt: string;
}

export interface CopyMatch {
  record: CopyRecord;
  page: number;
  score: number;
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function fromBase64(text: string): Uint8Array | null {
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

export function watermarkKey(storage: LedgerStorage = localStorage): Uint8Array {
  let stored: string | null = null;
  try { stored = storage.getItem(KEY_STORAGE); } catch {}
  const existing = stored ? fromBase64(stored) : null;
  if (existing) return existing;
  const fresh = crypto.getRandomValues(new Uint8Array(32));
  try { storage.setItem(KEY_STORAGE, toBase64(fresh)); } catch {}
  return fresh;
}

function isRecord(r: unknown): r is CopyRecord {
  const o = r as CopyRecord;
  return !!o && typeof o.fingerprint === "string" && typeof o.text === "string" && Array.isArray(o.pages) && typeof o.file === "string";
}

export class CopyLedger {
  constructor(private readonly storage: LedgerStorage = localStorage) {}

  key(): Uint8Array {
    return watermarkKey(this.storage);
  }

  list(): CopyRecord[] {
    try {
      const raw = JSON.parse(this.storage.getItem(REGISTRY_STORAGE) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter(isRecord) : [];
    } catch {
      return [];
    }
  }

  add(record: CopyRecord): void {
    const all = [...this.list(), record].slice(-REGISTRY_LIMIT);
    try { this.storage.setItem(REGISTRY_STORAGE, JSON.stringify(all)); } catch {}
  }
}

export function distinctCopies(records: CopyRecord[]): CopyRecord[] {
  const byCopy = new Map<string, CopyRecord>();
  for (const r of records) {
    const key = `${r.fingerprint}\u0000${r.code ?? ""}`;
    const known = byCopy.get(key);
    byCopy.set(key, known ? { ...r, pages: [...new Set([...known.pages, ...r.pages])].sort((a, b) => a - b) } : r);
  }
  return [...byCopy.values()].reverse();
}

export function pagesLeftToRead(records: CopyRecord[], read: number[], total: number): number[] {
  const seen = new Set(read);
  for (const { pages } of distinctCopies(records)) {
    const inside = pages.filter((page) => page <= total);
    if (inside.length > 0 && !inside.some((page) => seen.has(page))) seen.add(inside[0]!);
  }
  return [...seen].slice(read.length);
}

async function scoreCopy(record: CopyRecord, page: number, reading: DotReading, key: Uint8Array): Promise<CopyMatch> {
  const seed = await watermarkSeed(key, record.fingerprint, page, record.code);
  return { record, page, score: copyScore(reading, seed.copy) };
}

export async function identifySamePage(reading: DotReading, page: number, records: CopyRecord[], key: Uint8Array): Promise<CopyMatch | null> {
  for (const record of distinctCopies(records)) {
    if (!record.pages.includes(page)) continue;
    const match = await scoreCopy(record, page, reading, key);
    if (match.score >= MATCH_THRESHOLD) return match;
  }
  return null;
}

export async function identifyCopy(
  readings: DotReading[],
  records: CopyRecord[],
  key: Uint8Array,
  onProgress?: (done: number, total: number) => void,
): Promise<CopyMatch | null> {
  const copies = distinctCopies(records);
  let best: CopyMatch | null = null;
  const consider = async (record: CopyRecord, page: number, reading: DotReading) => {
    const match = await scoreCopy(record, page, reading, key);
    if (!best || match.score > best.score) best = match;
    return match.score >= MATCH_THRESHOLD;
  };

  for (const record of copies) {
    for (const [i, reading] of readings.entries()) {
      const page = record.pages[i];
      if (page !== undefined && await consider(record, page, reading)) return best;
    }
  }

  const total = copies.reduce((n, r) => n + r.pages.length, 0);
  let done = 0;
  for (const record of copies) {
    for (const page of record.pages) {
      for (const reading of readings) {
        if (await consider(record, page, reading)) return best;
      }
      onProgress?.(++done, total);
    }
  }
  const found = best as CopyMatch | null;
  return found && found.score >= MATCH_THRESHOLD ? found : null;
}

export function watermarkedName(source: string, suffix: string): string {
  return source.replace(/(\.pdf)?$/i, `-${suffix}.pdf`);
}

export function watermarkedImagePaths(dir: string, source: string, suffix: string, pages: number[], total: number): string[] {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  const base = dir.endsWith(sep) ? dir : dir + sep;
  const stem = fileNameOf(watermarkedName(source, suffix)).replace(/\.pdf$/i, "");
  return pages.map((n) => base + pageFileName(stem, n, total, "jpeg"));
}

async function seedsFor(pages: number[], code: string | null, seeds: SeedSource): Promise<Map<number, WatermarkSeed>> {
  return new Map(await Promise.all(pages.map(async (page) => [page, await seeds(page, code)] as const)));
}

export interface CopyTrackingPdfPort {
  renderPreview(input: string, widthPx: number, page: number): Promise<HTMLCanvasElement>;
  renderWatermarkedPages(
    input: string,
    draw: (ctx: CanvasRenderingContext2D, page: number) => void,
    dpi: number,
    onProgress: (done: number, total: number) => void,
    pages: number[],
  ): Promise<PagePicture[]>;
  renderWatermarkedImages(
    input: string,
    draw: (ctx: CanvasRenderingContext2D, page: number) => void,
    write: (page: number, jpegBase64: string) => Promise<void>,
    dpi: number,
    onProgress: (done: number, total: number) => void,
    pages: number[],
  ): Promise<void>;
  watermarkPages(input: string, output: string, pages: PagePicture[]): Promise<void>;
  fingerprint(input: string): Promise<string>;
  readDots(input: string, pages: number[]): Promise<DotReading[]>;
}

export interface CopyTrackingDeps {
  session: Pick<DocumentSession, "isOpen" | "sourcePath" | "materialize">;
  watermarkModal: Pick<WatermarkModal, "open" | "onConfirm" | "onIdentify" | "isOpen" | "close" | "startRunning" | "setProgress" | "finishRunning">;
  identifyModal: Pick<IdentifyModal, "open" | "set" | "isOpen">;
  refuse(): boolean;
  messages: Messages;
  ui: Feedback;
  backend: Pick<Backend, "savePdfDialog" | "pickDirectory" | "existingFiles" | "writeImageFile">;
  pdf: CopyTrackingPdfPort;
  storage?: LedgerStorage;
  now?: () => Date;
  today(): string;
  formatDate(iso: string): string;
  pages(): { current: number; total: number };
}

export function setUpCopyTracking(d: CopyTrackingDeps): {
  openWatermark: () => Promise<void>;
  openIdentify: () => Promise<void>;
} {
  const { msg, errText } = d.messages;
  const ledger = new CopyLedger(d.storage);
  const now = d.now ?? (() => new Date());
  let input: Promise<string> | null = null;
  let seeds: SeedSource | null = null;
  let fingerprint: Promise<string> | null = null;

  const run = async (o: WatermarkRequest, file: string, work: () => Promise<string>): Promise<void> => {
    d.watermarkModal.startRunning();
    try {
      const done = await work();
      ledger.add({
        fingerprint: await fingerprint!,
        code: o.code,
        recipient: o.recipient,
        text: o.text.trim(),
        date: o.date,
        pages: o.pages,
        file,
        madeAt: now().toISOString(),
      });
      d.watermarkModal.finishRunning();
      d.watermarkModal.close();
      d.ui.notify(done);
    } catch (err) {
      d.watermarkModal.finishRunning();
      d.ui.notify(msg("msgWatermarkFailed", { err: errText(err) }), true);
    }
  };

  d.watermarkModal.onConfirm(async (o) => {
    const source = d.session.sourcePath;
    const file = input;
    const pageSeeds = seeds;
    if (!source || !file || !pageSeeds || !fingerprint || o.pages.length === 0) return;
    const onProgress = (done: number, total: number) => d.watermarkModal.setProgress(done, total);
    if (o.format === "jpeg") {
      const dir = await d.backend.pickDirectory();
      if (!dir) return;
      const paths = watermarkedImagePaths(dir, source, msg("msgWmFileSuffix"), o.pages, d.pages().total);
      const existing = await d.backend.existingFiles(paths);
      if (existing.length > 0 && !await d.ui.ask(msg("msgOverwrite", { n: String(existing.length) }), msg("msgOverwriteTitle"))) return;
      const pathOf = new Map(o.pages.map((n, i) => [n, paths[i]]));
      await run(o, paths.length === 1 ? fileNameOf(paths[0]) : `${fileNameOf(paths[0])} … ${fileNameOf(paths[paths.length - 1])}`, async () => {
        const seedByPage = await seedsFor(o.pages, o.code, pageSeeds);
        await d.pdf.renderWatermarkedImages(
          await file,
          (ctx, page) => drawWatermark(ctx, o, seedByPage.get(page)!),
          (page, data) => d.backend.writeImageFile(pathOf.get(page)!, data),
          300,
          onProgress,
          o.pages,
        );
        return paths.length === 1 ? msg("msgExportedOne") : msg("msgExportedMany", { n: String(paths.length) });
      });
      return;
    }
    const out = await d.backend.savePdfDialog(watermarkedName(source, msg("msgWmFileSuffix")));
    if (!out) return;
    await run(o, fileNameOf(out), async () => {
      const seedByPage = await seedsFor(o.pages, o.code, pageSeeds);
      const rendered = await d.pdf.renderWatermarkedPages(
        await file,
        (ctx, page) => drawWatermark(ctx, o, seedByPage.get(page)!),
        300,
        onProgress,
        o.pages,
      );
      await d.pdf.watermarkPages(await file, out, rendered);
      return msg("msgWatermarked", { name: fileNameOf(out) });
    });
  });

  const openWatermark = async (): Promise<void> => {
    if (!d.session.isOpen || d.watermarkModal.isOpen || d.refuse()) return;
    const file = d.session.materialize();
    input = file;
    const key = ledger.key();
    const print = file.then((f) => d.pdf.fingerprint(f));
    print.catch(() => {});
    fingerprint = print;
    seeds = async (page, code) => watermarkSeed(key, await print, page, code);
    const preview: PagePreview = async (w, page) => d.pdf.renderPreview(await file, w, page);
    d.watermarkModal.open(preview, d.today(), d.pages(), seeds, (recipient) => recipientCode(key, recipient));
  };

  const openIdentify = async (): Promise<void> => {
    if (!d.session.isOpen || d.identifyModal.isOpen) return;
    d.identifyModal.open();
    const records = ledger.list();
    if (records.length === 0) {
      d.identifyModal.set({ kind: "empty" });
      return;
    }
    try {
      const { total } = d.pages();
      const file = await d.session.materialize();
      const key = ledger.key();
      const pages = Array.from({ length: Math.min(PAGES_TO_READ, total) }, (_, i) => i + 1);
      const readings = await d.pdf.readDots(file, pages);
      let match = await identifyCopy(readings, records, key, (done, all) => d.identifyModal.set({ kind: "searching", done, total: all }));
      for (const page of pagesLeftToRead(records, pages, total)) {
        if (match) break;
        const [reading] = await d.pdf.readDots(file, [page]);
        if (reading) match = await identifySamePage(reading, page, records, key);
      }
      d.identifyModal.set(match ? { kind: "found", match, madeAt: d.formatDate(match.record.madeAt) } : { kind: "none" });
    } catch (err) {
      d.identifyModal.set({ kind: "failed", error: errText(err) });
    }
  };

  d.watermarkModal.onIdentify(() => { void openIdentify(); });

  return { openWatermark, openIdentify };
}
