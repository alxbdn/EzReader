import { describe, expect, it } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { DocSearch } from "../doc-search";
import { PdfSearch } from "../pdf-search";

function documentWith(pages: string[]): PDFDocumentProxy {
  return {
    numPages: pages.length,
    getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: pages[n - 1] }] }) }),
  } as unknown as PDFDocumentProxy;
}

function harness(page = 1) {
  const seen = { page, status: "", nothing: false, match: null as { page: number; index: number } | null, scroll: false, hits: new Map<number, number>() };
  const search = new PdfSearch(new DocSearch(), {
    currentPage: () => seen.page,
    highlight: (_query, match, scroll) => { seen.match = match; seen.scroll = scroll; },
    showHits: (hits) => { seen.hits = hits; },
    setStatus: (text, nothing = false) => { seen.status = text; seen.nothing = nothing; },
    text: (key) => key,
  });
  return { seen, search };
}

const PAGES = ["a cat", "no match here", "cat and cat", "a cat"];

describe("PdfSearch", () => {
  it("starts at the current page and wraps in both directions", async () => {
    const { seen, search } = harness(3);
    await search.load(documentWith(PAGES), "");
    await search.search("cat");
    expect(seen.status).toBe("2 / 4");
    expect(seen.match?.page).toBe(3);
    expect(seen.scroll).toBe(true);
    expect([...seen.hits]).toEqual([[1, 1], [3, 2], [4, 1]]);
    search.step(1);
    search.step(1);
    expect(seen.status).toBe("4 / 4");
    search.step(1);
    expect(seen.status).toBe("1 / 4");
    search.step(-1);
    expect(seen.status).toBe("4 / 4");
  });

  it("starts again from the first match when none follows the current page", async () => {
    const { seen, search } = harness(2);
    await search.load(documentWith(["cat", "dog"]), "");
    await search.search("cat");
    expect(seen.match?.page).toBe(1);
  });

  it("says when nothing is found and then ignores stepping", async () => {
    const { seen, search } = harness();
    await search.load(documentWith(PAGES), "");
    await search.search("zebra");
    expect(seen).toMatchObject({ status: "none", nothing: true, match: null });
    search.step(1);
    expect(seen.status).toBe("none");
  });

  it("does not step through the matches of an earlier query while it searches", async () => {
    const { seen, search } = harness();
    await search.load(documentWith(PAGES), "");
    await search.search("cat");
    const running = search.search("match");
    search.step(1);
    expect(seen.status).toBe("searching");
    await running;
    expect(seen.status).toBe("1 / 1");
  });

  it("lets the latest query win and clears with an empty one", async () => {
    const { seen, search } = harness();
    await search.load(documentWith(PAGES), "");
    await Promise.all([search.search("cat"), search.search("match")]);
    expect(seen.status).toBe("1 / 1");
    await search.search("");
    expect(seen).toMatchObject({ status: "", match: null });
    expect(seen.hits.size).toBe(0);
  });

  it("repeats the query on a new document without moving the page", async () => {
    const { seen, search } = harness();
    await search.load(documentWith(["cat"]), "cat");
    expect(seen).toMatchObject({ status: "1 / 1", scroll: false });
    search.clear();
    search.step(1);
    expect(seen.status).toBe("1 / 1");
  });
});
