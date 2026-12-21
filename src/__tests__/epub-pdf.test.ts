// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { bookToPdf, printableHtml } from "../epub-pdf";
import type { Book, BookInfo, Chapter } from "../epub-book";
import type { BookPdfExportArgs } from "../tauri-bridge";

const info: BookInfo = {
  title: "Livre",
  author: "A",
  language: "fr",
  spine: ["c0.xhtml", "c1.xhtml"],
  toc: [
    { label: "Premier", path: "c0.xhtml", fragment: "", depth: 0 },
    { label: "La forêt profonde", path: "c0.xhtml", fragment: "s2", depth: 1 },
    { label: "Second", path: "c1.xhtml", fragment: "", depth: 0 },
  ],
};

describe("EPUB to PDF", () => {
  it("makes a standalone page with nothing active and no links", () => {
    const body = new DOMParser().parseFromString(
      `<body><h1>Un</h1><p><a href="#" data-ez-target="c1.xhtml#x">lien</a><img src="data:image/png;base64,AA=="/></p></body>`,
      "text/html",
    ).body;
    const chapter: Chapter = { path: "c0.xhtml", language: "fr", bodyClass: "chap", styles: ["h1 { color: red }"], body };
    const html = printableHtml(chapter, "Livre");
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain(`<meta charset="utf-8">`);
    expect(html).toContain("default-src 'none'");
    expect(html).toContain("h1 { color: red }");
    expect(html).toContain(`<body class="chap">`);
    expect(html).toContain(`<a>lien</a>`);
    expect(html).toContain(`src="data:image/png;base64,AA=="`);
    expect(html.indexOf("default-src")).toBeLessThan(html.indexOf("<style>"));
  });

  it("prepares every spine chapter and dispatches one export request with progress", async () => {
    const book: Book = {
      info,
      async chapter(index) {
        const body = new DOMParser().parseFromString(`<body><h1>Ch ${index + 1}</h1></body>`, "text/html").body;
        return { path: info.spine[index]!, language: "fr", bodyClass: "", styles: [], body };
      },
    };
    let captured: BookPdfExportArgs | null = null;
    const seen: [number, number][] = [];
    await bookToPdf(
      book,
      "/out/livre.pdf",
      async (req, done) => {
        captured = req;
        done(1);
        done(2);
      },
      (done, total) => seen.push([done, total]),
    );
    expect(seen).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(captured).toMatchObject({
      output: "/out/livre.pdf",
      title: "Livre",
      author: "A",
      spine: ["c0.xhtml", "c1.xhtml"],
      toc: info.toc,
    });
    expect(captured!.chapters).toHaveLength(2);
    expect(captured!.chapters[0]).toContain("<h1>Ch 1</h1>");
    expect(captured!.chapters[1]).toContain("<h1>Ch 2</h1>");
  });
});
