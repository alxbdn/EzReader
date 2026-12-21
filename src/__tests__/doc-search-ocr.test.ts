import { describe, expect, it, vi } from "vitest";
import { DocSearch } from "../doc-search";
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";

describe("DocSearch scanned-page OCR fallback", () => {
  it("falls back to OCR words on image-only pages and skips OCR on real-text pages", async () => {
    const pages: Record<number, { str: string }[]> = {
      1: [{ str: "Native digital text on page one" }],
      2: [],
    };
    const fakeDoc = {
      numPages: 2,
      async getPage(n: number) {
        return {
          pageNumber: n,
          async getTextContent() {
            return { items: pages[n] ?? [] };
          },
        } as unknown as PDFPageProxy;
      },
    } as unknown as PDFDocumentProxy;

    const fallback = vi.fn(async (page: PDFPageProxy) => (page.pageNumber === 2 ? ["Facture", "Été", "2026"] : null));
    const search = new DocSearch();
    search.setFallback(fallback);
    search.reset(fakeDoc);

    const hits = await search.find("été");
    expect(hits).toEqual([{ page: 2, index: 0 }]);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(fallback.mock.calls[0][0].pageNumber).toBe(2);
  });
});
