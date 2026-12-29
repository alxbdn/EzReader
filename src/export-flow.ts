import type { AudioExport } from "./audio-export";
import type { Backend, Feedback } from "./backend";
import type { DocumentSession } from "./document-session";
import { docFileName, isDocFormat, pageFileName, type ExportModal, type ExportRequest } from "./export-modal";
import { textLength } from "./text-layout";
import type { Messages } from "./messages";
import { fileNameOf, withFileName } from "./file-paths";

export interface OpenBook {
  readonly stem: string;
  readonly pageCount: number;
  readonly hasText: boolean;
  readonly canConvert: boolean;
  toPdf(): Promise<void>;
}

export interface ExportDeps {
  session: Pick<DocumentSession, "isOpen" | "saveTarget" | "materialize">;
  viewer: {
    isLoaded(): boolean;
    readonly pageCount: number;
    renderFilePages(path: string, pages: number[], dpi: number, type: string, write: (data: string) => Promise<void>): Promise<void>;
  };
  modal: ExportModal;
  audio?: () => AudioExport | null;
  book?: () => OpenBook | null;
  pendingRename(): string | null;
  messages: Messages;
  ui: Feedback;
  backend: Pick<Backend,
    "savePdfDialog" | "saveAsDialog" | "pickDirectory" | "existingFiles" | "writeImageFile"
    | "exportFlattenedPages" | "extractText" | "convertText">;
}

export interface ExportFlow {
  open(): void;
  docStem(): string;
}

export function setUpExport(d: ExportDeps): ExportFlow {
  const { msg, errText } = d.messages;
  const { backend, ui } = d;

  const docStem = (): string => {
    const current = d.session.saveTarget;
    const name = d.pendingRename() ?? (current ? fileNameOf(current) : "document.pdf");
    return name.replace(/\.pdf$/i, "");
  };

  const run = async (req: ExportRequest): Promise<void> => {
    try {
      const book = d.book?.();
      if (book) return await (req.kind === "audio" ? d.audio?.()?.run(req.pages, req.choice, book.stem) : book.toPdf());
      if (req.kind === "book") return;
      if (!d.session.isOpen || !d.viewer.isLoaded()) return;
      if (req.kind === "audio") return await d.audio?.()?.run(req.pages, req.choice, docStem());
      if (isDocFormat(req.format)) {
        const input = await d.session.materialize({ annotations: false });
        const doc = await backend.extractText(input, req.pages, docStem());
        if (textLength(doc) === 0) {
          ui.notify(msg("msgNoTextFound"), true);
          return;
        }
        const out = await backend.saveAsDialog(docFileName(docStem(), req.format), req.format);
        if (!out) return;
        await backend.convertText(doc, req.format, out);
        ui.notify(msg("msgConverted", { name: fileNameOf(out) }));
        return;
      }
      if (req.format === "pdf") {
        const current = d.session.saveTarget!;
        const rename = d.pendingRename();
        const out = await backend.savePdfDialog(rename ? withFileName(current, rename) : current);
        if (!out) return;
        const input = await d.session.materialize({ annotations: req.annotations });
        await backend.exportFlattenedPages(input, out, req.pages);
        ui.notify(msg("msgPdfSaved"));
        return;
      }
      const dir = await backend.pickDirectory();
      if (!dir) return;
      const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
      const base = dir.endsWith(sep) ? dir : dir + sep;
      const paths = req.pages.map((n) => base + pageFileName(docStem(), n, d.viewer.pageCount, req.format as "png" | "jpeg"));
      const existing = await backend.existingFiles(paths);
      if (existing.length > 0 && !await ui.ask(msg("msgOverwrite", { n: existing.length }), msg("msgOverwriteTitle"))) return;
      const input = await d.session.materialize({ annotations: req.annotations });
      let i = 0;
      await d.viewer.renderFilePages(input, req.pages, req.dpi, req.format === "jpeg" ? "image/jpeg" : "image/png", async (data) => {
        await backend.writeImageFile(paths[i++], data);
      });
      ui.notify(paths.length === 1 ? msg("msgExportedOne") : msg("msgExportedMany", { n: paths.length }));
    } catch (err) {
      ui.notify(msg("msgExportFailed", { err: errText(err) }), true);
    }
  };

  d.modal.onExport((req) => void run(req));

  return {
    open: () => {
      const book = d.book?.();
      const audio = d.audio?.();
      if (book && audio && book.hasText) d.modal.openBook(book, audio);
      else if (book) void book.toPdf();
      else if (d.viewer.isLoaded()) d.modal.open(d.viewer.pageCount, docStem(), audio);
    },
    docStem,
  };
}
