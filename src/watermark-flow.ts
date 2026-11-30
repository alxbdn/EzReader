import type { Backend, Feedback } from "./backend";
import type { DocumentSession } from "./document-session";
import type { Messages } from "./messages";
import type { PagePreview, SeedSource, WatermarkModal, WatermarkRequest } from "./watermark-modal";
import { watermarkSeed } from "./watermark";

export interface WatermarkDeps {
  session: Pick<DocumentSession, "isOpen" | "sourcePath" | "materialize">;
  modal: Pick<WatermarkModal, "open" | "onConfirm" | "isOpen" | "close" | "startRunning" | "setProgress" | "finishRunning" | "copyLabel">;
  refuse(): boolean;
  messages: Messages;
  ui: Feedback;
  backend: Pick<Backend, "savePdfDialog">;
  renderPreview(input: string, widthPx: number, page: number): Promise<HTMLCanvasElement>;
  burn(input: string, output: string, o: WatermarkRequest, copyLabel: string, seeds: SeedSource, onProgress: (done: number, total: number) => void): Promise<void>;
  fingerprint(input: string): Promise<string>;
  key(): Uint8Array;
  today(): string;
  pages(): { current: number; total: number };
}

export function watermarkedName(source: string, suffix: string): string {
  return source.replace(/(\.pdf)?$/i, `-${suffix}.pdf`);
}

export function setUpWatermark(d: WatermarkDeps): () => Promise<void> {
  const { msg, errText } = d.messages;
  let input: Promise<string> | null = null;
  let seeds: SeedSource | null = null;

  d.modal.onConfirm(async (o) => {
    const source = d.session.sourcePath;
    if (!source || !input || !seeds || o.pages.length === 0) return;
    const out = await d.backend.savePdfDialog(watermarkedName(source, msg("msgWmFileSuffix")));
    if (!out) return;
    d.modal.startRunning();
    try {
      await d.burn(await input, out, o, d.modal.copyLabel, seeds, (done, total) => d.modal.setProgress(done, total));
      d.modal.finishRunning();
      d.modal.close();
      d.ui.notify(msg("msgWatermarked", { name: out.split(/[\\/]/).pop() ?? out }));
    } catch (err) {
      d.modal.finishRunning();
      d.ui.notify(msg("msgWatermarkFailed", { err: errText(err) }), true);
    }
  });

  return async () => {
    if (!d.session.isOpen || d.modal.isOpen || d.refuse()) return;
    const file = d.session.materialize();
    input = file;
    const key = d.key();
    const fingerprint = file.then((f) => d.fingerprint(f));
    fingerprint.catch(() => {});
    seeds = async (page, code) => watermarkSeed(key, await fingerprint, page, code);
    const preview: PagePreview = async (w, page) => d.renderPreview(await file, w, page);
    d.modal.open(preview, d.today(), d.pages(), seeds);
  };
}
