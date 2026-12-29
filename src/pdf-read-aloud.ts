import type { PDFDocumentProxy } from "pdfjs-dist";
import { PdfSpeech, type ScanReader } from "./pdf-speech";
import { type PagesOnScreen, PdfSpokenView } from "./pdf-spoken-view";
import { ReadAloudPlayer, type ReadAloudDeps } from "./read-aloud-player";

export interface SpokenPdf extends PagesOnScreen {
  readonly document: PDFDocumentProxy | null;
}

export interface PdfReadAloudDeps extends Omit<ReadAloudDeps, "source" | "room"> {
  pdf: SpokenPdf;
  scroller: HTMLElement;
  place: HTMLElement;
  readScan: ScanReader;
  canRead(): boolean;
  canPick(): boolean;
}

export class PdfReadAloud {
  readonly player: ReadAloudPlayer;
  private readonly view: PdfSpokenView;
  private speech: PdfSpeech | null = null;

  constructor(private readonly deps: PdfReadAloudDeps) {
    this.view = new PdfSpokenView(deps.pdf, deps.scroller);
    this.player = new ReadAloudPlayer({ ...deps, source: () => this.open(), room: () => deps.scroller });
    deps.place.append(this.player.el);
    deps.scroller.addEventListener("click", (e) => void this.pick(e));
  }

  redraw(): void {
    this.view.redraw();
  }

  textOnScreen(): PdfSpeech | null {
    const { document } = this.deps.pdf;
    return document && new PdfSpeech(document, this.view, this.deps.readScan);
  }

  textOf(document: PDFDocumentProxy, readScan: ScanReader): PdfSpeech {
    return new PdfSpeech(document, this.view, readScan);
  }

  private open(): PdfSpeech | null {
    const { document } = this.deps.pdf;
    this.speech = document && this.deps.canRead() ? new PdfSpeech(document, this.view, this.deps.readScan) : null;
    return this.speech;
  }

  private async pick(e: MouseEvent): Promise<void> {
    const { speech } = this;
    if (!speech || !this.player.active || !this.deps.canPick()) return;
    if ((e.target as Element).closest("a, button, input, select, textarea, label, [contenteditable='true']")) return;
    if (window.getSelection()?.isCollapsed === false) return;
    const spot = this.view.spot(e);
    const sentence = spot && await speech.at(spot.page, spot.x, spot.y);
    if (sentence && speech === this.speech) this.player.reading.readFrom(sentence);
  }
}
