import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { matchOffsets } from "./pdf-viewer";
import { hasRealText } from "./live-text";

export interface SearchMatch {
  page: number;
  index: number;
}

export type ScannedPageFallback = (page: PDFPageProxy) => Promise<string[] | null>;

export class DocSearch {
  private doc: PDFDocumentProxy | null = null;
  private texts: (string[] | undefined)[] = [];
  private generation = 0;
  private fallback: ScannedPageFallback | null = null;

  setFallback(fn: ScannedPageFallback | null): void {
    this.fallback = fn;
  }

  reset(doc: PDFDocumentProxy | null): void {
    this.doc = doc;
    this.texts = [];
    this.generation++;
  }

  async find(query: string, onProgress?: (done: number, total: number) => void): Promise<SearchMatch[] | null> {
    const gen = ++this.generation;
    const doc = this.doc;
    const needle = query.trim().toLocaleLowerCase();
    if (!doc || !needle) return [];
    const total = doc.numPages;
    const matches: SearchMatch[] = [];
    for (let p = 1; p <= total; p++) {
      let items = this.texts[p - 1];
      if (!items) {
        try {
          const page = await doc.getPage(p);
          const content = await page.getTextContent();
          if (hasRealText(content.items)) {
            items = content.items.flatMap((it) => ("str" in it && it.str ? [it.str] : []));
          } else if (this.fallback) {
            const ocr = await this.fallback(page);
            items = ocr && ocr.length > 0 ? ocr : content.items.flatMap((it) => ("str" in it && it.str ? [it.str] : []));
          } else {
            items = content.items.flatMap((it) => ("str" in it && it.str ? [it.str] : []));
          }
        } catch {
          items = [];
        }
        if (gen !== this.generation || doc !== this.doc) return null;
        this.texts[p - 1] = items;
      }
      let index = 0;
      for (const str of items) {
        for (let n = matchOffsets(str, needle).length; n > 0; n--) matches.push({ page: p, index: index++ });
      }
      if (p % 25 === 0) {
        onProgress?.(p, total);
        await new Promise((r) => setTimeout(r, 0));
        if (gen !== this.generation || doc !== this.doc) return null;
      }
    }
    return matches;
  }
}
