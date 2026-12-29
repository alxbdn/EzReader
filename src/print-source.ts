import type { PDFDocumentProxy } from "pdfjs-dist";
import { drawPlacedPage, openPdfFile, shownPageSize } from "./pdf-file-render";
import { partOnPaper, placePage, printPixelsPerPoint, type Rect, type Sheet, type Size } from "./print-layout";

export interface PrintPage extends Rect {
  jpeg: string;
}

export interface PrintSource {
  readonly pageCount: number;
  pageSize(page: number): Promise<Size>;
  draw(page: number, placed: Rect, part: Rect, pixelsPerPoint: number): Promise<HTMLCanvasElement>;
  dispose(): Promise<void>;
}

export class PdfPrintSource implements PrintSource {
  private copy: Promise<PDFDocumentProxy> | null = null;

  constructor(private readonly shown: PDFDocumentProxy, private readonly editedCopy: (() => Promise<string>) | null) {}

  get pageCount(): number { return this.shown.numPages; }

  async pageSize(page: number): Promise<Size> {
    return shownPageSize(await (await this.document()).getPage(page));
  }

  async draw(page: number, placed: Rect, part: Rect, pixelsPerPoint: number): Promise<HTMLCanvasElement> {
    return drawPlacedPage(await (await this.document()).getPage(page), placed, part, pixelsPerPoint);
  }

  async dispose(): Promise<void> {
    const copy = this.copy;
    this.copy = null;
    await copy?.then((doc) => doc.loadingTask.destroy(), () => undefined);
  }

  private document(): Promise<PDFDocumentProxy> {
    if (!this.editedCopy) return Promise.resolve(this.shown);
    return this.copy ??= this.editedCopy().then(openPdfFile);
  }
}

export async function renderForPrint(source: PrintSource, pages: number[], sheet: Sheet, scalePercent: number | null): Promise<PrintPage[]> {
  const out: PrintPage[] = [];
  for (const page of pages) {
    const size = await source.pageSize(page);
    const placed = placePage(size, sheet, scalePercent);
    const part = partOnPaper(placed, sheet);
    const canvas = await source.draw(page, placed, part, printPixelsPerPoint(size, placed));
    out.push({ jpeg: canvas.toDataURL("image/jpeg", 0.92).split(",")[1]!, ...part });
    canvas.width = canvas.height = 0;
  }
  return out;
}
