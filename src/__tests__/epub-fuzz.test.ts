// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EpubBook, EpubError, ResourceUrls, type BookInfo, type Chapter, type TocEntry } from "../epub-book";
import {
  A4, MAX_ZOOM, MIN_ZOOM, PaginatedBook, decodePosition, encodePosition, fitScale, stepZoom,
} from "../epub-pages";
import type { Spread } from "../view-controls";

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const int = (r: () => number, n: number) => Math.floor(r() * n);
const pick = <T>(r: () => number, xs: readonly T[]): T => xs[int(r, xs.length)]!;

function storedZip(files: Record<string, string>): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = enc.encode(content);
    const n = enc.encode(name);
    const local = new Uint8Array(30 + n.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, n.length, true);
    local.set(n, 30);
    local.set(data, 30 + n.length);
    const cd = new Uint8Array(46 + n.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, n.length, true);
    cv.setUint32(42, offset, true);
    cd.set(n, 46);
    locals.push(local);
    central.push(cd);
    offset += local.length;
  }
  const size = central.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, size, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + 22);
  let p = 0;
  for (const part of [...locals, ...central, end]) { out.set(part, p); p += part.length; }
  return out;
}

function sampleBook(): Uint8Array {
  return storedZip({
    mimetype: "application/epub+zip",
    "META-INF/container.xml": `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    "OEBPS/content.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Fuzz</dc:title><dc:language>en</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`,
    "OEBPS/nav.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="a.xhtml">A</a><ol><li><a href="a.xhtml#s">S</a></li></ol></li><li><a href="b.xhtml">B</a></li></ol></nav></body></html>`,
    "OEBPS/a.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>A</h1><p id="s">Text <b>bold</b>.</p></body></html>`,
    "OEBPS/b.xhtml": `<html xmlns="http://www.w3.org/1999/xhtml"><body><p><img src="x.png"/></p><h2>B</h2></body></html>`,
  });
}

class NoUrls extends ResourceUrls {
  override get(path: string): Promise<string> { return Promise.resolve(`blob:${path}`); }
}

const TAGS = ["table", "table", "p", "div", "span", "h1", "h2", "h3", "h4", "img", "svg", "section", "a", "b", "i", "figure", "blockquote"];
const TEXTS = ["", " ", "1", "Chapter one", "CHAPTER ONE", "Chapítulo", "***", "\u00a0", "x".repeat(200), "Émile", "第1章", "🙂"];
const SPREADS: readonly Spread[] = ["1", "2-odd", "2-even"];

function randomTree(r: () => number, parent: Element, depth: number): void {
  const kids = int(r, depth > 3 ? 2 : 5);
  for (let i = 0; i < kids; i++) {
    if (r() < 0.35) { parent.append(pick(r, TEXTS)); continue; }
    const el = parent.ownerDocument.createElement(pick(r, TAGS));
    if (r() < 0.2) el.id = pick(r, ["top", "s", "ez-toc-0", "later"]);
    if (r() < 0.15) (el as HTMLElement).style.borderLeft = "3px solid #333";
    parent.append(el);
    if (el.localName !== "img") randomTree(r, el, depth + 1);
  }
}

function assignColumnSlots(doc: Document, r: () => number, lead: number): void {
  let slot = lead;
  const setLeft = (el: Element, s: number) => {
    const box = {
      x: s * A4.width + 76,
      y: 76,
      left: s * A4.width + 76,
      top: 76,
      width: 500,
      height: 120,
      right: s * A4.width + 576,
      bottom: 196,
      toJSON: () => ({}),
    } as DOMRect;
    const list = Object.assign([box], { item: (i: number) => (i === 0 ? box : null) }) as unknown as DOMRectList;
    el.getClientRects = () => list;
    el.getBoundingClientRect = () => box;
  };
  for (const section of Array.from(doc.querySelectorAll(".ez-section"))) {
    setLeft(section, slot);
    slot += int(r, 4);
  }
  const last = doc.querySelector(".ez-last");
  if (last) setLeft(last, Math.max(lead, slot + int(r, 3)));
}

describe("PaginatedBook fuzz", () => {
  it("keeps zoom and fit within bounds", () => {
    const r = rng(3);
    let z = 1;
    for (let run = 0; run < 2000; run++) {
      z = stepZoom(z, pick(r, [1, -1] as const));
      expect(z).toBeGreaterThanOrEqual(MIN_ZOOM);
      expect(z).toBeLessThanOrEqual(MAX_ZOOM);
      const fit = fitScale({ width: int(r, 5000) - 100, height: int(r, 5000) - 100 }, pick(r, [1, 2] as const));
      expect(Number.isFinite(fit)).toBe(true);
      expect(fit).toBeGreaterThan(0);
      expect(fit).toBeLessThanOrEqual(MAX_ZOOM);
    }
  });

  it("mounts arbitrary chapter trees, preserves text and tables, and navigates cleanly across spreads", () => {
    const r = rng(5);
    for (let run = 0; run < 250; run++) {
      const count = 1 + int(r, 5);
      const spine = Array.from({ length: count }, (_, i) => `s${i}.xhtml`);
      const chapters: Chapter[] = spine.map((path) => {
        const doc = document.implementation.createHTMLDocument();
        randomTree(r, doc.body, 0);
        if (r() < 0.25) doc.body.append(Array.from({ length: 1600 }, () => "w").join(" "));
        return { path, language: "en", bodyClass: "", styles: [], body: doc.body, picture: r() < 0.1 };
      });
      const expectedTables = chapters.reduce((sum, c) => sum + c.body.querySelectorAll("table").length, 0);
      const expectedChars = chapters.map((c) => (c.body.textContent ?? "").replace(/\s/g, "")).join("");

      const toc: TocEntry[] = Array.from({ length: int(r, 5) }, () => ({
        label: pick(r, TEXTS),
        path: pick(r, [...spine, "missing.xhtml"]),
        fragment: pick(r, ["", "top", "s"]),
        depth: r() < 0.8 ? 0 : 1,
      }));
      const info: BookInfo = { title: "Fuzz", author: "", language: "en", spine, toc };
      const spread = pick(r, SPREADS);
      const doc = document.implementation.createHTMLDocument();
      const book = new PaginatedBook();
      book.populate(doc, info, chapters, { spread, clean: r() < 0.5 });
      assignColumnSlots(doc, r, spread === "2-even" ? 1 : 0);
      book.relayout(spread);

      expect(doc.querySelectorAll(".ez-section table").length).toBe(expectedTables);
      const mountedChars = Array.from(doc.querySelectorAll(".ez-section"))
        .map((s) => (s.textContent ?? "").replace(/\s/g, ""))
        .join("");
      expect(mountedChars).toBe(expectedChars);
      for (const row of Array.from(doc.querySelectorAll(".ez-row"))) {
        expect(row.children.length).toBeGreaterThanOrEqual(2);
      }

      expect(book.pageCount).toBeGreaterThanOrEqual(1);
      expect(book.pagesLabel).toMatch(/^\d+(–\d+)? \/ \d+$/);

      const targetPage = int(r, book.pageCount);
      book.showPage(targetPage);
      expect(book.visiblePages).toContain(targetPage);
      const pos = decodePosition(encodePosition(book.currentPosition!))!;
      expect(pos.fraction).toBeGreaterThanOrEqual(0);
      expect(pos.fraction).toBeLessThanOrEqual(1);
      book.restore(pos);
      expect(book.firstVisiblePage).toBeGreaterThanOrEqual(0);
      expect(book.firstVisiblePage).toBeLessThan(book.pageCount);

      book.turn(pick(r, [1, -1] as const));
      expect(book.pagesLabel).toMatch(/^\d+(–\d+)? \/ \d+$/);

      for (const e of book.toc) {
        expect(e.depth).toBeGreaterThanOrEqual(0);
        expect(e.depth).toBeLessThanOrEqual(2);
        if (!toc.includes(e)) {
          const sec = Array.from(doc.querySelectorAll<HTMLElement>(".ez-section")).find((s) => s.dataset["ezPath"] === e.path)!;
          expect(sec.querySelector(`[id="${CSS.escape(e.fragment)}"]`)).not.toBeNull();
        }
      }
    }
  });
});

describe("EPUB file fuzz", () => {
  it("opens a damaged book or refuses it with a clear error", async () => {
    const r = rng(7);
    const base = sampleBook();
    for (let run = 0; run < 300; run++) {
      const bytes = base.slice(0, r() < 0.2 ? int(r, base.length) : base.length);
      for (let i = 0, n = 1 + int(r, 12); i < n && bytes.length > 0; i++) bytes[int(r, bytes.length)] = int(r, 256);
      try {
        const book = await EpubBook.open(bytes);
        for (let i = 0; i < book.info.spine.length; i++) {
          await book.chapter(i, new NoUrls()).catch((e: unknown) => {
            if (!(e instanceof Error)) throw e;
          });
        }
      } catch (e) {
        expect(e).toBeInstanceOf(EpubError);
      }
    }
  });
});
