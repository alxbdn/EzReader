import type { Backend, Feedback } from "./backend";
import type { ActiveDocument } from "./document-session";
import type { MessageKey, Messages } from "./messages";
import { formatPageRange } from "./page-range";
import type { SignPdfRequest, SplitRange } from "./tauri-bridge";

export interface DerivedFilesDeps {
  doc: Pick<ActiveDocument, "isOpen" | "isUnlocked" | "sourcePath" | "refuseIfProtected" | "materialize" | "runBusy">;
  docStem(): string;
  messages: Messages;
  ui: Feedback;
  backend: Pick<Backend,
    "savePdfDialog" | "pickDirectory" | "extractPages" | "extractPagesToTemp" | "openPagesInNewWindow" | "splitPdf" | "signPdf">;
}

export class DerivedFiles {
  constructor(private readonly d: DerivedFilesDeps) {}

  allowed(): boolean {
    return this.d.doc.isOpen && !this.d.doc.refuseIfProtected();
  }

  async exportPages(pages: number[]): Promise<void> {
    if (!this.allowed()) return;
    const out = await this.d.backend.savePdfDialog(`${this.d.docStem()} (pages).pdf`);
    if (!out) return;
    await this.write("msgExportFailed", async (input) => {
      await this.d.backend.extractPages(input, out, pages);
      this.report("msgPagesExported", { n: pages.length });
    });
  }

  async printToPdf(pages: number[]): Promise<void> {
    if (!this.allowed()) return;
    const out = await this.d.backend.savePdfDialog(this.d.doc.sourcePath ?? `${this.d.docStem()}.pdf`);
    if (!out) return;
    await this.write("msgPrintFailed", async (input) => {
      await this.d.backend.extractPages(input, out, pages);
      this.report("msgPdfSaved");
    });
  }

  async split(ranges: SplitRange[]): Promise<void> {
    if (!this.allowed()) return;
    const dir = await this.d.backend.pickDirectory();
    if (!dir) return;
    await this.write("splitFailedToast", async (input) => {
      const created = await this.d.backend.splitPdf(input, dir, this.d.docStem(), ranges);
      this.report("splitDoneToast", { n: created.length, dir });
    });
  }

  async openInNewWindow(pages: number[], x: number, y: number): Promise<void> {
    if (!this.allowed()) return;
    await this.write("msgNewWindowFailed", (input) =>
      this.d.backend.openPagesInNewWindow(input, pages, this.pagesName(pages), this.d.doc.isUnlocked, x, y));
  }

  async pagesForNewTab(pages: number[]): Promise<string | null> {
    if (!this.allowed()) return null;
    return this.write("msgOpenFailed", (input) =>
      this.d.backend.extractPagesToTemp(input, pages, this.pagesName(pages)));
  }

  async signedCopy(request: SignPdfRequest, onError: (text: string) => void): Promise<string | null> {
    if (!this.allowed()) return null;
    const out = await this.d.backend.savePdfDialog(`${this.d.docStem()} (signed).pdf`);
    if (!out) return null;
    return this.run(async (input) => {
      await this.d.backend.signPdf(input, out, request);
      this.report("msgSignedSaved");
      return out;
    }, onError);
  }

  private pagesName(pages: number[]): string {
    const key = pages.length === 1 ? "nwPageOne" : "nwPageMany";
    return `${this.d.messages.msg(key, { name: this.d.docStem(), pages: formatPageRange(pages) })}.pdf`;
  }

  private report(key: MessageKey, vars?: Record<string, string | number>): void {
    this.d.ui.notify(this.d.messages.msg(key, vars));
  }

  private write<T>(failed: MessageKey, act: (input: string) => Promise<T>): Promise<T | null> {
    return this.run(act, (err) => this.d.ui.notify(this.d.messages.msg(failed, { err }), true));
  }

  private async run<T>(act: (input: string) => Promise<T>, onError: (text: string) => void): Promise<T | null> {
    const made = await this.d.doc.runBusy(async () => {
      try {
        return await act(await this.d.doc.materialize());
      } catch (err) {
        onError(this.d.messages.errText(err));
        return null;
      }
    });
    return made ?? null;
  }
}
