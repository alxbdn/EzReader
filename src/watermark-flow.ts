import type { Backend, Feedback } from "./backend";
import type { DocumentSession } from "./document-session";
import type { Messages } from "./messages";
import type { PagePreview, SeedSource, WatermarkModal, WatermarkRequest } from "./watermark-modal";
import { watermarkSeed } from "./watermark";
import { pageFileName } from "./export-modal";
import { fileNameOf } from "./file-paths";
import type { CopyRecord } from "./watermark-registry";

export interface WatermarkDeps {
  session: Pick<DocumentSession, "isOpen" | "sourcePath" | "materialize">;
  modal: Pick<WatermarkModal, "open" | "onConfirm" | "isOpen" | "close" | "startRunning" | "setProgress" | "finishRunning" | "copyLabel">;
  refuse(): boolean;
  messages: Messages;
  ui: Feedback;
  backend: Pick<Backend, "savePdfDialog" | "pickDirectory" | "existingFiles" | "writeImageFile">;
  renderPreview(input: string, widthPx: number, page: number): Promise<HTMLCanvasElement>;
  burn(input: string, output: string, o: WatermarkRequest, copyLabel: string, seeds: SeedSource, onProgress: (done: number, total: number) => void): Promise<void>;
  burnImages(input: string, o: WatermarkRequest, copyLabel: string, seeds: SeedSource, write: (page: number, jpegBase64: string) => Promise<void>, onProgress: (done: number, total: number) => void): Promise<void>;
  fingerprint(input: string): Promise<string>;
  key(): Uint8Array;
  remember(record: CopyRecord): void;
  now(): Date;
  today(): string;
  pages(): { current: number; total: number };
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

export function setUpWatermark(d: WatermarkDeps): () => Promise<void> {
  const { msg, errText } = d.messages;
  let input: Promise<string> | null = null;
  let seeds: SeedSource | null = null;
  let fingerprint: Promise<string> | null = null;

  const run = async (o: WatermarkRequest, file: string, work: () => Promise<string>): Promise<void> => {
    d.modal.startRunning();
    try {
      const done = await work();
      d.remember({
        fingerprint: await fingerprint!,
        code: o.code,
        text: o.text.trim(),
        date: o.date,
        pages: o.pages,
        file,
        madeAt: d.now().toISOString(),
      });
      d.modal.finishRunning();
      d.modal.close();
      d.ui.notify(done);
    } catch (err) {
      d.modal.finishRunning();
      d.ui.notify(msg("msgWatermarkFailed", { err: errText(err) }), true);
    }
  };

  d.modal.onConfirm(async (o) => {
    const source = d.session.sourcePath;
    const file = input, pageSeeds = seeds;
    if (!source || !file || !pageSeeds || !fingerprint || o.pages.length === 0) return;
    const onProgress = (done: number, total: number) => d.modal.setProgress(done, total);
    if (o.format === "jpeg") {
      const dir = await d.backend.pickDirectory();
      if (!dir) return;
      const paths = watermarkedImagePaths(dir, source, msg("msgWmFileSuffix"), o.pages, d.pages().total);
      const existing = await d.backend.existingFiles(paths);
      if (existing.length > 0 && !await d.ui.ask(msg("msgOverwrite", { n: String(existing.length) }), msg("msgOverwriteTitle"))) return;
      const pathOf = new Map(o.pages.map((n, i) => [n, paths[i]]));
      await run(o, paths.length === 1 ? fileNameOf(paths[0]) : `${fileNameOf(paths[0])} … ${fileNameOf(paths[paths.length - 1])}`, async () => {
        await d.burnImages(await file, o, d.modal.copyLabel, pageSeeds, (page, data) => d.backend.writeImageFile(pathOf.get(page)!, data), onProgress);
        return paths.length === 1 ? msg("msgExportedOne") : msg("msgExportedMany", { n: String(paths.length) });
      });
      return;
    }
    const out = await d.backend.savePdfDialog(watermarkedName(source, msg("msgWmFileSuffix")));
    if (!out) return;
    await run(o, fileNameOf(out), async () => {
      await d.burn(await file, out, o, d.modal.copyLabel, pageSeeds, onProgress);
      return msg("msgWatermarked", { name: fileNameOf(out) });
    });
  });

  return async () => {
    if (!d.session.isOpen || d.modal.isOpen || d.refuse()) return;
    const file = d.session.materialize();
    input = file;
    const key = d.key();
    const print = file.then((f) => d.fingerprint(f));
    print.catch(() => {});
    fingerprint = print;
    seeds = async (page, code) => watermarkSeed(key, await print, page, code);
    const preview: PagePreview = async (w, page) => d.renderPreview(await file, w, page);
    d.modal.open(preview, d.today(), d.pages(), seeds);
  };
}
