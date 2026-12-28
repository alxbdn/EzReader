import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfSpeech, type ScanReader } from "./pdf-speech";
import { type PagesOnScreen, PdfSpokenView } from "./pdf-spoken-view";
import { ReadAloudBar, type ReadAloudDeps } from "./read-aloud-bar";

export interface SpokenPdf extends PagesOnScreen {
  readonly document: PDFDocumentProxy | null;
}

export interface PdfReadAloudDeps extends Omit<ReadAloudDeps, "source"> {
  pdf: SpokenPdf;
  scroller: HTMLElement;
  readScan: ScanReader;
  canRead(): boolean;
  canPick(): boolean;
}

export class PdfReadAloud {
  readonly bar: ReadAloudBar;
  private readonly view: PdfSpokenView;
  private speech: PdfSpeech | null = null;

  constructor(private readonly deps: PdfReadAloudDeps) {
    this.view = new PdfSpokenView(deps.pdf, deps.scroller);
    this.bar = new ReadAloudBar({ ...deps, source: () => this.open() });
    this.bar.el.classList.add("over-pages");
    deps.scroller.after(this.bar.el);
    deps.scroller.addEventListener("click", (e) => void this.pick(e));
  }

  redraw(): void {
    this.view.redraw();
  }

  private open(): PdfSpeech | null {
    const { document } = this.deps.pdf;
    this.speech = document && this.deps.canRead() ? new PdfSpeech(document, this.view, this.deps.readScan) : null;
    return this.speech;
  }

  private async pick(e: MouseEvent): Promise<void> {
    const { speech } = this;
    if (!speech || !this.bar.active || !this.deps.canPick()) return;
    if ((e.target as Element).closest("a, button, input, select, textarea, label, [contenteditable='true']")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const spot = this.view.spot(e);
    const sentence = spot && await speech.at(spot.page, spot.x, spot.y);
    if (sentence && speech === this.speech) this.bar.reading.readFrom(sentence);
  }
}
