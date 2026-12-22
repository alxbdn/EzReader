import type { PDFDocumentProxy } from "pdfjs-dist";
import type { DocSearch, SearchMatch } from "./doc-search";

export interface PdfSearchView {
  currentPage(): number;
  highlight(query: string, match: SearchMatch | null, scroll: boolean): void;
  showHits(hitsPerPage: Map<number, number>): void;
  setStatus(text: string, nothingFound?: boolean): void;
  text(key: "searching" | "none"): string;
}

export class PdfSearch {
  private doc: PDFDocumentProxy | null = null;
  private query = "";
  private matches: SearchMatch[] = [];
  private index = -1;

  constructor(private readonly finder: DocSearch, private readonly view: PdfSearchView) {}

  async load(doc: PDFDocumentProxy, query: string): Promise<void> {
    this.doc = doc;
    this.finder.reset(doc);
    await this.search(query, false);
  }

  clear(): void {
    this.doc = null;
    this.matches = [];
    this.index = -1;
    this.finder.reset(null);
  }

  async search(query: string, scroll = true): Promise<void> {
    this.query = query;
    this.matches = [];
    this.index = -1;
    if (!query) {
      this.finder.reset(this.doc);
      this.view.highlight("", null, false);
      this.view.showHits(new Map());
      this.view.setStatus("");
      return;
    }
    this.view.setStatus(this.view.text("searching"));
    const found = await this.finder.find(query, (done, total) =>
      this.view.setStatus(`${Math.round((done / total) * 100)}%`));
    if (!found) return;
    this.matches = found;
    const hits = new Map<number, number>();
    for (const { page } of found) hits.set(page, (hits.get(page) ?? 0) + 1);
    this.view.showHits(hits);
    if (found.length === 0) {
      this.view.highlight(query, null, false);
      this.view.setStatus(this.view.text("none"), true);
      return;
    }
    const from = found.findIndex((m) => m.page >= this.view.currentPage());
    this.index = Math.max(0, from);
    this.showCurrent(scroll);
  }

  step(dir: 1 | -1): void {
    const total = this.matches.length;
    if (total === 0) return;
    this.index = (this.index + dir + total) % total;
    this.showCurrent(true);
  }

  private showCurrent(scroll: boolean): void {
    this.view.highlight(this.query, this.matches[this.index]!, scroll);
    this.view.setStatus(`${this.index + 1} / ${this.matches.length}`);
  }
}
