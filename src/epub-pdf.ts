import { DataUrls, type Chapter, type Book } from "./epub-book";
import { BASE_CSS } from "./epub-pages";
import type { BookPdfExportArgs } from "./tauri-bridge";

export const PRINT_CSS = `
html { font-size: 11pt !important; background: #fff !important; color: #000 !important; }
body { margin: 0 !important; padding: 0 !important; max-width: none !important; background: #fff !important; color: #000 !important; }
img, svg, figure, table { break-inside: avoid; }
img { max-width: 100% !important; max-height: 100vh; height: auto; }
h1, h2, h3, h4, h5, h6 { break-after: avoid; }
p { orphans: 2; widows: 2; }
a { color: inherit; text-decoration: none; }
`;

const PRINT_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";

export type BookPdfExporter = (request: BookPdfExportArgs, done: (n: number) => void) => Promise<void>;

export function printableHtml(chapter: Chapter, title: string): string {
  const doc = document.implementation.createHTMLDocument(title);
  doc.documentElement.lang = chapter.language;
  const meta = (attrs: Record<string, string>) => {
    const m = doc.createElement("meta");
    for (const [k, v] of Object.entries(attrs)) m.setAttribute(k, v);
    doc.head.prepend(m);
  };
  meta({ "http-equiv": "Content-Security-Policy", content: PRINT_CSP });
  meta({ charset: "utf-8" });
  for (const css of [BASE_CSS, ...chapter.styles, PRINT_CSS]) {
    const s = doc.createElement("style");
    s.textContent = css;
    doc.head.append(s);
  }
  if (chapter.bodyClass) doc.body.className = chapter.bodyClass;
  for (const node of Array.from(chapter.body.childNodes)) doc.body.append(doc.importNode(node, true));
  for (const a of Array.from(doc.querySelectorAll("a"))) {
    a.removeAttribute("href");
    a.removeAttribute("data-ez-target");
    a.removeAttribute("data-ez-external");
  }
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

export async function bookToPdf(
  book: Book,
  output: string,
  exportPdf: BookPdfExporter,
  progress: (done: number, total: number) => void,
): Promise<void> {
  const { info } = book;
  const urls = new DataUrls();
  const total = info.spine.length;
  const chapters: string[] = [];
  for (let i = 0; i < total; i++) chapters.push(printableHtml(await book.chapter(i, urls), info.title));
  await urls.revokeAll();
  progress(0, total);
  await exportPdf(
    { output, title: info.title, author: info.author, spine: info.spine, toc: info.toc, chapters },
    (n) => progress(n, total),
  );
}
