import type { DocumentSession } from "./document-session";
import type { IdentifyModal } from "./identify-modal";
import type { Messages } from "./messages";
import type { DotReading } from "./watermark";
import { identifyCopy } from "./watermark-identify";
import type { CopyRecord } from "./watermark-registry";

export const PAGES_TO_READ = 3;

export interface IdentifyDeps {
  session: Pick<DocumentSession, "isOpen" | "materialize">;
  modal: Pick<IdentifyModal, "open" | "set" | "isOpen">;
  messages: Pick<Messages, "errText">;
  pageCount(): number;
  read(input: string, pages: number[]): Promise<DotReading[]>;
  records(): CopyRecord[];
  key(): Uint8Array;
  formatDate(iso: string): string;
}

export function setUpIdentify(d: IdentifyDeps): () => Promise<void> {
  return async () => {
    if (!d.session.isOpen || d.modal.isOpen) return;
    d.modal.open();
    const records = d.records();
    if (records.length === 0) {
      d.modal.set({ kind: "empty" });
      return;
    }
    try {
      const pages = Array.from({ length: Math.min(PAGES_TO_READ, d.pageCount()) }, (_, i) => i + 1);
      const readings = await d.read(await d.session.materialize(), pages);
      const match = await identifyCopy(readings, records, d.key(), (done, total) => d.modal.set({ kind: "searching", done, total }));
      d.modal.set(match ? { kind: "found", match, madeAt: d.formatDate(match.record.madeAt) } : { kind: "none" });
    } catch (err) {
      d.modal.set({ kind: "failed", error: d.messages.errText(err) });
    }
  };
}
