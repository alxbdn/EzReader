// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EpubBook, EpubError, ResourceUrls, type BookInfo, type TocEntry } from "../epub-book";
import {
  chapterBreaks, clampSlot, decodePosition, encodePosition, fitScale, pageForPosition, pagesLabel, positionForPage,
  stepZoom, MAX_ZOOM, MIN_ZOOM, MIN_FIT, ROW_GAP, TEXT_ROOM, fitRatio, nextFit, rowPlan,
  FLOAT_TABLE_MAX_WIDTH, FLOAT_TABLE_MAX_HEIGHT, FLOAT_TABLE_MIN_TEXT, shouldFloatTable,
  MIN_BAR_GAP, MAX_BAR_GAP, barGap,
} from "../epub-pages";
import { completeToc } from "../epub-toc";
import { blocksAfter, floatBox, followingTextLength, leadPicture, rowTables, topChain } from "../epub-reader";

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

function randomStarts(r: () => number): { starts: number[]; count: number } {
  const n = 1 + int(r, 40);
  const starts: number[] = [];
  let at = 0;
  for (let i = 0; i < n; i++) {
    starts.push(at);
    at += int(r, 6);
  }
  return { starts, count: Math.max(1, at + int(r, 4)) };
}

describe("EPUB pagination fuzz", () => {
  it("brings every page back through a saved position", () => {
    const r = rng(1);
    for (let run = 0; run < 2000; run++) {
      const { starts, count } = randomStarts(r);
      const page = int(r, count);
      const at = decodePosition(encodePosition(positionForPage(starts, count, page)))!;
      expect(at.fraction).toBeGreaterThanOrEqual(0);
      expect(at.fraction).toBeLessThanOrEqual(1);
      expect(pageForPosition(starts, count, at.section, at.fraction)).toBe(page);
    }
  });

  it("always shows a page that exists, starting a spread on an even slot", () => {
    const r = rng(2);
    for (let run = 0; run < 2000; run++) {
      const slots = 1 + int(r, 500);
      const pages = pick(r, [1, 2] as const);
      const slot = clampSlot(int(r, 1200) - 600, slots, pages);
      expect(slot).toBeGreaterThanOrEqual(0);
      expect(slot).toBeLessThan(slots);
      if (pages === 2) expect(slot % 2).toBe(0);
      const lead = pages === 2 ? int(r, 2) : 0;
      expect(pagesLabel(slot, lead, pages, Math.max(1, slots - lead))).toMatch(/^\d+(–\d+)? \/ \d+$/);
    }
  });

  it("keeps zoom and fit inside their limits", () => {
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

  it("shrinks text only between the floor and full size, and always fits what it shrinks", () => {
    const r = rng(8);
    for (let run = 0; run < 2000; run++) {
      const height = r() < 0.05 ? pick(r, [0, -1, Number.NaN, Infinity]) : r() * TEXT_ROOM * 2.5;
      const ratio = fitRatio(height);
      if (ratio === null) { expect(height * MIN_FIT).toBeGreaterThan(TEXT_ROOM); continue; }
      expect(ratio).toBeGreaterThanOrEqual(MIN_FIT);
      expect(ratio).toBeLessThanOrEqual(1);
      if (Number.isFinite(height) && height > 0) expect(height * ratio).toBeLessThanOrEqual(TEXT_ROOM + 0.001);
      let steps = 0;
      for (let z: number | null = ratio; z !== null; z = nextFit(z)) { expect(z).toBeGreaterThanOrEqual(MIN_FIT); steps++; }
      expect(steps).toBeLessThan(20);
    }
  });

  it("only puts tables on one row when they fit across the page", () => {
    const r = rng(11);
    for (let run = 0; run < 2000; run++) {
      const width = r() < 0.05 ? pick(r, [0, -0.5, Number.NaN, Infinity]) : r() * 1.2;
      const plan = rowPlan(width);
      if (!plan) continue;
      expect(plan.zoom).toBeGreaterThan(0.85);
      expect(plan.zoom).toBeLessThanOrEqual(1);
      expect(plan.perRow * width * plan.zoom + (plan.perRow - 1) * ROW_GAP).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("floats a table and pads a left bar only within their bounds", () => {
    const r = rng(12);
    for (let run = 0; run < 2000; run++) {
      const width = r() < 0.05 ? pick(r, [0, -1, Number.NaN, Infinity]) : r() * 1.2;
      const height = r() < 0.05 ? pick(r, [0, -1, Number.NaN, Infinity]) : r() * TEXT_ROOM * 1.5;
      const chars = int(r, 400);
      if (shouldFloatTable(width, height, chars)) {
        expect(width).toBeGreaterThan(0);
        expect(width).toBeLessThanOrEqual(FLOAT_TABLE_MAX_WIDTH);
        expect(height).toBeGreaterThan(0);
        expect(height).toBeLessThanOrEqual(TEXT_ROOM * FLOAT_TABLE_MAX_HEIGHT);
        expect(chars).toBeGreaterThanOrEqual(FLOAT_TABLE_MIN_TEXT);
      }
      const gap = r() < 0.05 ? pick(r, [-10, Number.NaN, Infinity]) : r() * 40 - 10;
      const sib = r() < 0.5 ? undefined : r() * 60;
      const padded = barGap(gap, sib);
      if (padded !== null) {
        expect(gap).toBeLessThan(MIN_BAR_GAP);
        expect(padded).toBeGreaterThanOrEqual(MIN_BAR_GAP);
        expect(padded).toBeLessThanOrEqual(MAX_BAR_GAP);
      }
    }
  });

  it("breaks pages only at sections that exist", () => {
    const r = rng(4);
    for (let run = 0; run < 500; run++) {
      const n = 1 + int(r, 30);
      const spine = Array.from({ length: n }, (_, i) => `s${i}.xhtml`);
      const toc: TocEntry[] = Array.from({ length: int(r, 40) }, () => ({ label: "x", path: pick(r, [...spine, "missing.xhtml"]), fragment: "", depth: int(r, 3) }));
      const info: BookInfo = { title: "", author: "", language: "en", spine, toc };
      const flags = () => Array.from({ length: n }, () => r() < 0.3);
      for (const b of chapterBreaks(info, flags(), flags())) {
        expect(b).toBeGreaterThan(0);
        expect(b).toBeLessThan(n);
      }
    }
  });
});

const TAGS = ["table", "table", "p", "div", "span", "h1", "h2", "h3", "h4", "img", "svg", "section", "a", "b", "i", "figure"];
const TEXTS = ["", " ", "1", "Chapter one", "CHAPTER ONE", "Chapítulo", "***", " ", "x".repeat(200), "Émile", "第1章", "🙂"];

function randomTree(r: () => number, parent: Element, depth: number): void {
  const kids = int(r, depth > 3 ? 2 : 5);
  for (let i = 0; i < kids; i++) {
    if (r() < 0.35) { parent.append(pick(r, TEXTS)); continue; }
    const el = parent.ownerDocument.createElement(pick(r, TAGS));
    if (r() < 0.2) el.id = pick(r, ["top", "s", "ez-toc-0", "later"]);
    parent.append(el);
    if (el.localName !== "img") randomTree(r, el, depth + 1);
  }
}

describe("EPUB contents and pictures fuzz", () => {
  it("never fails on odd headings and gives every new entry a target", () => {
    const r = rng(5);
    for (let run = 0; run < 400; run++) {
      const sections = Array.from({ length: 1 + int(r, 6) }, (_, i) => {
        const root = document.createElement("section");
        randomTree(r, root, 0);
        if (r() < 0.3) root.append(Array.from({ length: 1600 }, () => "w").join(" "));
        return { path: `s${i}`, root };
      });
      const toc: TocEntry[] = Array.from({ length: int(r, 5) }, () => ({
        label: pick(r, TEXTS), path: pick(r, sections).path, fragment: pick(r, ["", "top", "s"]), depth: r() < 0.8 ? 0 : 1,
      }));
      const out = completeToc(toc, sections);
      expect(out.length).toBeGreaterThanOrEqual(toc.length);
      for (const e of out.slice()) {
        expect(e.depth).toBeGreaterThanOrEqual(0);
        expect(e.depth).toBeLessThanOrEqual(2);
        if (toc.includes(e)) continue;
        const section = sections.find((s) => s.path === e.path)!;
        expect(section.root.querySelector(`[id="${CSS.escape(e.fragment)}"]`)).not.toBeNull();
      }
    }
  });

  it("walks the top of a section and what follows an element without leaving it", () => {
    const r = rng(9);
    for (let run = 0; run < 1000; run++) {
      const root = document.createElement("section");
      randomTree(r, root, 0);
      const chain = topChain(root);
      chain.forEach((el, i) => expect(el.parentElement).toBe(i === 0 ? root : chain[i - 1]));
      const all = Array.from(root.querySelectorAll("*"));
      if (all.length === 0) continue;
      const el = pick(r, all);
      for (const b of blocksAfter(el, root)) {
        expect(root.contains(b)).toBe(true);
        expect(el.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(b.contains(el)).toBe(false);
      }
    }
  });

  it("keeps every table and all text when it groups tables in rows", () => {
    const r = rng(10);
    for (let run = 0; run < 1000; run++) {
      const root = document.createElement("section");
      randomTree(r, root, 0);
      const tables = root.querySelectorAll("table").length;
      const text = root.textContent;
      rowTables(root);
      expect(root.querySelectorAll("table").length).toBe(tables);
      expect(root.textContent?.replace(/\s/g, "")).toBe(text?.replace(/\s/g, ""));
      for (const row of Array.from(root.querySelectorAll(".ez-row"))) {
        expect(row.children.length).toBeGreaterThanOrEqual(2);
        for (const c of Array.from(row.children)) expect(c.localName).toBe("table");
      }
      for (const table of Array.from(root.querySelectorAll("table"))) {
        const box = floatBox(table, root);
        expect(root.contains(box)).toBe(true);
        expect(box).not.toBe(root);
        expect(box.contains(table)).toBe(true);
        expect(followingTextLength(box, null)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("finds a lead picture only when nothing is written before it", () => {
    const r = rng(6);
    for (let run = 0; run < 1000; run++) {
      const root = document.createElement("section");
      randomTree(r, root, 0);
      const block = leadPicture(root);
      if (!block) continue;
      expect(root.contains(block)).toBe(true);
      const pic = block.matches("img, svg") ? block : block.querySelector("img, svg");
      expect(pic).not.toBeNull();
      const range = document.createRange();
      range.setStartBefore(root.firstChild!);
      range.setEndBefore(pic!);
      expect(range.toString().trim()).toBe("");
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
        for (let i = 0; i < book.info.spine.length; i++) await book.chapter(i, new NoUrls()).catch((e: unknown) => { if (!(e instanceof Error)) throw e; });
      } catch (e) {
        expect(e).toBeInstanceOf(EpubError);
      }
    }
  });
});
