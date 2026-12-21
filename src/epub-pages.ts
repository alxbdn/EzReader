import type { BookInfo, Chapter, TocEntry } from "./epub-book";
import type { Spread } from "./view-controls";

export const A4 = { width: 794, height: 1123 } as const;
export const CHAPTER_DROP = 80;
export const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;
export const MIN_ZOOM = ZOOMS[0];
export const MAX_ZOOM = ZOOMS[ZOOMS.length - 1]!;

export type Zoom = number | "fit";

export interface ReadingPosition {
  section: number;
  fraction: number;
}

export const BASE_CSS = `
html { font-family: Georgia, "Iowan Old Style", "Palatino Linotype", Cambria, serif; line-height: 1.6; }
img, svg, video { max-width: 100%; }
img { height: auto; }
`;

const PAGE_MARGIN = 76;
const STAGE_PADDING = 24;
const TEXT_ROOM = A4.height - 2 * PAGE_MARGIN;
const LOW_HEADING = 0.75;
const MIN_FIT = 0.8;
const FIT_STEP = 0.02;
const ROW_GAP = 0.02;
const ROW_STRETCH = 0.05;
const FLOAT_TABLE_MAX_WIDTH = 0.45;
const FLOAT_TABLE_MAX_HEIGHT = 0.6;
const FLOAT_TABLE_MIN_TEXT = 60;
const MIN_BAR_GAP = 10;
const DEFAULT_BAR_GAP = 12;
const MAX_BAR_GAP = 28;
const MAX_PASSES = 24;
const MAX_MATCHES = 1000;
const HEADINGS = "h1, h2, h3, h4";
const TOC_HEADINGS = "h1, h2, h3";
const LONG_SECTION_WORDS = 1500;
const MAX_TOC_ADDED = 2000;

const READER_CSS = `
html {
  width: var(--ez-vw) !important; height: var(--ez-h) !important; margin: 0 !important; padding: 0 !important;
  overflow: hidden !important; background: #fff !important; color: #1a1a1a;
  font-size: 100% !important; -webkit-text-size-adjust: none; color-scheme: light;
}
body {
  box-sizing: border-box !important;
  width: var(--ez-vw) !important; max-width: none !important; height: var(--ez-h) !important; min-height: 0 !important; max-height: var(--ez-h) !important;
  display: block !important; margin: 0 !important; padding: var(--ez-m) !important;
  column-width: calc(var(--ez-w) - 2 * var(--ez-m)) !important; column-count: auto !important; column-gap: calc(2 * var(--ez-m)) !important; column-fill: auto !important;
  background: transparent !important; position: static !important; overflow: visible !important;
  overflow-wrap: break-word; orphans: 2; widows: 2;
}
.ez-section { display: block; }
.ez-section.ez-break { break-before: column !important; }
:where(.ez-section *) { break-before: auto !important; break-after: auto !important; page-break-before: auto !important; page-break-after: auto !important; }
.ez-section :is(h1, h2, h3, h4, h5, h6) { break-after: avoid !important; break-inside: avoid; }
.ez-section :is(img, svg, video) { max-width: 100% !important; max-height: calc(var(--ez-h) - 2 * var(--ez-m)) !important; object-fit: contain; break-inside: avoid; }
.ez-section pre { white-space: pre-wrap !important; }
.ez-section table { max-width: 100%; }
.ez-section .ez-fit { zoom: var(--ez-fit); }
.ez-section .ez-top, .ez-section .ez-push { margin-top: 0 !important; }
.ez-section .ez-push { break-before: column !important; }
.ez-section.ez-chapter { padding-top: var(--ez-drop, 0px); }
.ez-section .ez-row.ez-row-on { display: flex; flex-wrap: wrap; align-items: flex-start; column-gap: 2%; }
.ez-section .ez-row.ez-row-on > table { margin-left: 0; margin-right: 0; flex: 0 0 auto; }
.ez-section .ez-row.ez-row-on > table.ez-shrunk { zoom: var(--ez-cell); width: var(--ez-cell-w) !important; }
.ez-section .ez-float { float: right !important; margin: 0 0 .75em 1.5em !important; break-inside: avoid; }
.ez-section .ez-float-wrap { box-sizing: border-box; width: var(--ez-float-w) !important; max-width: 100%; }
.ez-section .ez-float-wrap table { width: 100% !important; margin: 0 !important; }
.ez-section.ez-has-float :is(h1, h2, hr, .ez-row) { clear: both; }
.ez-section.ez-has-float::after { content: ""; display: block; clear: both; }
.ez-section .ez-bar-pad { padding-left: var(--ez-bar-pad) !important; box-sizing: border-box; }
.ez-section .ez-bar-unindent { text-indent: 0 !important; }
.ez-section .ez-bar-dedup { border-left: none !important; }
.ez-section .ez-leadpic { display: block; break-after: column !important; text-align: center; text-indent: 0; }
.ez-section .ez-leadpic :is(img, svg) { display: block; margin: 0 auto; }
.ez-lead { display: none; }
html.ez-lead-on .ez-lead { display: block; height: 1px; break-after: column !important; }
.ez-pad { display: block; height: 1px; break-before: column !important; }
.ez-last { display: block; height: 0; }
a { color: inherit; text-decoration-color: #888; text-underline-offset: 2px; }
a[data-ez-target], a[data-ez-external] { cursor: pointer; }
::highlight(ez-hit) { background-color: #fde68a; color: inherit; }
::highlight(ez-hit-on) { background-color: #fb923c; color: inherit; }
html.ez-pictures { --ez-m: 0px; }
html.ez-pictures .ez-section { text-align: center; }
html.ez-pictures .ez-section :is(img, svg) { display: block; margin: 0 auto; max-height: var(--ez-h) !important; }
`;

const CLEAN_CSS = `
.ez-section { font-size: 1rem !important; line-height: 1.6 !important; }
.ez-section :where(*):not(code, pre, kbd, samp, tt) { font-family: Georgia, "Iowan Old Style", "Palatino Linotype", Cambria, serif !important; }
.ez-section :is(p, li, dd, blockquote) { font-size: 1em !important; line-height: 1.6 !important; }
.ez-section p { text-align: justify !important; text-indent: 1.2em !important; margin: 0 0 .25em !important; hyphens: auto; }
.ez-section :is(h1, h2, h3, h4, h5, h6) + p, .ez-section p:has(img, svg) { text-indent: 0 !important; }
.ez-section p:has(img, svg) { text-align: center !important; }
.ez-section h1 { font-size: 1.7em !important; line-height: 1.25 !important; margin: 0 0 .8em !important; text-align: left !important; }
.ez-section h2 { font-size: 1.35em !important; line-height: 1.3 !important; margin: 1.4em 0 .6em !important; text-align: left !important; }
.ez-section h3 { font-size: 1.15em !important; line-height: 1.3 !important; margin: 1.2em 0 .5em !important; text-align: left !important; }
.ez-section :is(h4, h5, h6) { font-size: 1em !important; margin: 1em 0 .4em !important; text-align: left !important; }
.ez-section blockquote { margin: .8em 1.5em !important; }
`;

export function parseZoom(stored: string | null): Zoom {
  const n = Number(stored);
  return stored && Number.isFinite(n) && n >= MIN_ZOOM && n <= MAX_ZOOM ? n : "fit";
}

export function parseSpread(stored: string | null): Spread {
  return stored === "2-odd" || stored === "2-even" ? stored : "1";
}

export function fitScale(room: { width: number; height: number }, pages: 1 | 2): number {
  const w = (room.width - 2 * STAGE_PADDING) / (A4.width * pages);
  const h = (room.height - 2 * STAGE_PADDING) / A4.height;
  return Math.min(MAX_ZOOM, Math.max(0.1, Math.min(w, h)));
}

export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir === 1) return ZOOMS.find((z) => z > current + 0.005) ?? MAX_ZOOM;
  return [...ZOOMS].reverse().find((z) => z < current - 0.005) ?? MIN_ZOOM;
}

export function encodePosition(p: ReadingPosition): string {
  return `${p.section}:${Math.min(1, Math.max(0, p.fraction)).toFixed(4)}`;
}

export function decodePosition(raw: string | null | undefined): ReadingPosition | null {
  const m = /^(\d+):([\d.]+)$/.exec(raw ?? "");
  return m ? { section: Number(m[1]), fraction: Number(m[2]) || 0 } : null;
}

function perView(spread: Spread): 1 | 2 {
  return spread === "1" ? 1 : 2;
}

function leadPages(spread: Spread): number {
  return spread === "2-even" ? 1 : 0;
}

function viewStart(slot: number, pages: 1 | 2): number {
  return pages === 2 ? slot - (slot % 2) : slot;
}

function clampSlot(slot: number, slots: number, pages: 1 | 2): number {
  return viewStart(Math.min(Math.max(0, slot), Math.max(0, slots - 1)), pages);
}

function sectionAt(starts: readonly number[], page: number): number {
  let found = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i]! <= page) found = i;
  return found;
}

function sectionSpan(starts: readonly number[], count: number, section: number): [number, number] {
  const first = starts[section] ?? 0;
  return [first, Math.max(first, (starts[section + 1] ?? count) - 1)];
}

function pageForPosition(starts: readonly number[], count: number, section: number, fraction: number): number {
  if (starts.length === 0) return 0;
  const s = Math.min(Math.max(0, section), starts.length - 1);
  const [first, end] = sectionSpan(starts, count, s);
  return Math.min(Math.max(0, count - 1), Math.round(first + Math.min(1, Math.max(0, fraction)) * (end - first)));
}

function positionForPage(starts: readonly number[], count: number, page: number): ReadingPosition {
  const section = sectionAt(starts, page);
  const [first, end] = sectionSpan(starts, count, section);
  return { section, fraction: end > first ? (page - first) / (end - first) : 0 };
}

function formatPagesLabel(firstSlot: number, lead: number, pages: 1 | 2, count: number): string {
  const shown = Array.from({ length: pages }, (_, i) => firstSlot + i - lead).filter((p) => p >= 0 && p < count);
  if (shown.length === 0) return `0 / ${count}`;
  const a = shown[0]! + 1;
  const b = shown[shown.length - 1]! + 1;
  return a === b ? `${a} / ${count}` : `${a}–${b} / ${count}`;
}

function chapterBreaks(info: BookInfo, pictures: readonly boolean[], startsWithH1: readonly boolean[]): Set<number> {
  const out = new Set<number>();
  for (const entry of info.toc) {
    if (entry.depth !== 0) continue;
    const at = info.spine.indexOf(entry.path);
    if (at > 0) out.add(at);
  }
  if (out.size === 0) startsWithH1.forEach((h1, i) => { if (h1 && i > 0) out.add(i); });
  pictures.forEach((p, i) => {
    if (!p) return;
    if (i > 0) out.add(i);
    if (i + 1 < pictures.length) out.add(i + 1);
  });
  return out;
}

function headingTooLow(top: number, room: number = TEXT_ROOM): boolean {
  return top > room * LOW_HEADING && top < room;
}

function fitRatio(height: number, room: number = TEXT_ROOM): number | null {
  if (!(height > 0) || height <= room) return 1;
  const ratio = Math.floor((room / height) * 100) / 100;
  return ratio >= MIN_FIT ? ratio : null;
}

function nextFit(current: number): number | null {
  const next = Math.round((current - FIT_STEP) * 100) / 100;
  return next >= MIN_FIT ? next : null;
}

function rowPlan(width: number): { perRow: 2 | 3; zoom: number } | null {
  if (!(width > 0)) return null;
  if (width <= (1 - 2 * ROW_GAP) / 3) return { perRow: 3, zoom: 1 };
  const half = (1 - ROW_GAP) / 2;
  if (width <= half) return { perRow: 2, zoom: 1 };
  if (width <= half + ROW_STRETCH) return { perRow: 2, zoom: Math.floor((half / width) * 100) / 100 };
  return null;
}

function shouldFloatTable(widthRatio: number, height: number, followingText: number, room: number = TEXT_ROOM): boolean {
  if (!(widthRatio > 0) || widthRatio > FLOAT_TABLE_MAX_WIDTH) return false;
  if (!(height > 0) || height > room * FLOAT_TABLE_MAX_HEIGHT) return false;
  return followingText >= FLOAT_TABLE_MIN_TEXT;
}

function barGap(current: number, siblingGap?: number): number | null {
  if (!Number.isFinite(current) || current >= MIN_BAR_GAP) return null;
  if (siblingGap !== undefined && Number.isFinite(siblingGap) && siblingGap >= MIN_BAR_GAP) {
    return Math.min(MAX_BAR_GAP, Math.round(siblingGap));
  }
  return DEFAULT_BAR_GAP;
}

interface TocSection {
  path: string;
  root: Element;
}

function normalizeToc(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

function headingText(h: Element): string {
  return (h.textContent ?? "").replace(/\s+/g, " ").trim();
}

function usableHeading(text: string): boolean {
  return text.length > 0 && text.length <= 120 && /[\p{L}\p{N}]/u.test(text);
}

function wordCount(root: Element): number {
  return (root.textContent ?? "").split(/\s+/).filter(Boolean).length;
}

function completeToc(toc: readonly TocEntry[], sections: readonly TocSection[]): TocEntry[] {
  if (toc.some((e) => e.depth > 0)) return [...toc];
  let added = 0;
  let nextId = 0;
  const idFor = (h: Element): string => {
    if (!h.id) h.id = `ez-toc-${nextId++}`;
    return h.id;
  };
  const headings = (s: TocSection) => Array.from(s.root.querySelectorAll(TOC_HEADINGS))
    .map((h) => ({ h, text: headingText(h) }))
    .filter(({ text }) => usableHeading(text));

  if (toc.length === 0) {
    const levels = [...new Set(sections.flatMap((s) => headings(s).map(({ h }) => h.localName)))].sort();
    const out: TocEntry[] = [];
    for (const s of sections) {
      for (const { h, text } of headings(s)) {
        if (added++ >= MAX_TOC_ADDED) return out;
        out.push({ label: text, path: s.path, fragment: idFor(h), depth: Math.min(2, levels.indexOf(h.localName)) });
      }
    }
    return out;
  }

  const byPath = new Map<string, TocEntry[]>();
  for (const e of toc) byPath.set(e.path, [...(byPath.get(e.path) ?? []), e]);
  const out: TocEntry[] = [];
  const placed = new Set<string>();
  for (const s of sections) {
    const own = byPath.get(s.path) ?? [];
    placed.add(s.path);
    out.push(...own);
    if (own.length === 0 || wordCount(s.root) < LONG_SECTION_WORDS) continue;
    const labels = new Set(own.map((e) => normalizeToc(e.label)));
    const fragments = new Set(own.map((e) => e.fragment).filter(Boolean));
    for (const { h, text } of headings(s)) {
      if (labels.has(normalizeToc(text)) || (h.id && fragments.has(h.id))) continue;
      if (added++ >= MAX_TOC_ADDED) break;
      out.push({ label: text, path: s.path, fragment: idFor(h), depth: 1 });
    }
  }
  for (const e of toc) if (!placed.has(e.path)) out.push(e);
  return out;
}

const hasContent = (el: Element) =>
  (el.textContent ?? "").trim() !== "" || el.matches("img, svg") || el.querySelector("img, svg") !== null;

function leadPicture(body: Element): Element | null {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let pic: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      if ((n.nodeValue ?? "").trim()) return null;
      continue;
    }
    if ((n as Element).matches("img, svg")) {
      pic = n as Element;
      break;
    }
  }
  if (!pic || !(body.textContent ?? "").trim()) return null;
  let block = pic;
  while (block.parentElement && block.parentElement !== body && !(block.parentElement.textContent ?? "").trim()) {
    block = block.parentElement;
  }
  return block;
}

function topChain(root: Element): Element[] {
  const chain: Element[] = [];
  for (let el = Array.from(root.children).find(hasContent); el; el = Array.from(el.children).find(hasContent)) {
    chain.push(el);
  }
  return chain;
}

function blocksAfter(el: Element, root: Element): Element[] {
  const out: Element[] = [];
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    for (let next = n.nextElementSibling; next; next = next.nextElementSibling) out.push(next);
  }
  return out;
}

function rowTables(root: Element): number {
  let rows = 0;
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.parentElement?.classList.contains("ez-row")) continue;
    const run = [table];
    for (let n = table.nextSibling; n; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE && !(n.nodeValue ?? "").trim()) continue;
      if (n.nodeType === Node.ELEMENT_NODE && (n as Element).localName === "table") {
        run.push(n as HTMLTableElement);
        continue;
      }
      break;
    }
    if (run.length < 2) continue;
    const row = root.ownerDocument.createElement("div");
    row.className = "ez-row";
    table.before(row);
    row.append(...run);
    rows++;
  }
  return rows;
}

const FLOAT_WRAPPERS = new Set(["div", "figure", "aside", "p"]);
const FLOAT_STOP = "h1, h2, hr, table, .ez-row, .ez-leadpic";

function floatBox(table: Element, section: Element): HTMLElement {
  let box: Element = table;
  while (box.parentElement && box.parentElement !== section) {
    const parent = box.parentElement;
    if (!FLOAT_WRAPPERS.has(parent.localName)) break;
    const hasText = Array.from(parent.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim() !== "");
    if (hasText || parent.children.length !== 1) break;
    box = parent;
  }
  return box as HTMLElement;
}

function followingTextLength(box: Element, view: Window | null): number {
  let total = 0;
  for (let s = box.nextElementSibling; s; s = s.nextElementSibling) {
    if (s.matches(FLOAT_STOP) || s.querySelector("table, .ez-row, .ez-leadpic") !== null) break;
    if (view) {
      const cs = view.getComputedStyle(s);
      if ((cs.clear && cs.clear !== "none") || /flex|grid|table/.test(cs.display)) break;
    }
    total += (s.textContent ?? "").trim().length;
  }
  return total;
}

const BAR_SKIP_TAGS = new Set(["svg", "img", "hr", "br", "table", "thead", "tbody", "tfoot", "tr", "colgroup", "col"]);
const BAR_DISPLAYS = new Set(["block", "flow-root", "list-item", "flex", "grid", "table-cell"]);

function hasVisibleLeftBorder(el: HTMLElement, cs: CSSStyleDeclaration): boolean {
  if (BAR_SKIP_TAGS.has(el.localName) || cs.direction === "rtl" || !BAR_DISPLAYS.has(cs.display)) return false;
  if (el.localName === "td" || el.localName === "th") {
    const table = el.closest("table");
    if (!table || Array.from(table.rows).some((r) => r.cells.length > 1)) return false;
  }
  if (!((parseFloat(cs.borderLeftWidth) || 0) > 0)) return false;
  if (cs.borderLeftStyle === "none" || cs.borderLeftStyle === "hidden") return false;
  return cs.borderLeftColor !== "rgba(0, 0, 0, 0)" && cs.borderLeftColor !== "transparent";
}

function isLeftBarOnly(cs: CSSStyleDeclaration): boolean {
  if (!((parseFloat(cs.borderRightWidth) || 0) > 0)) return true;
  if (cs.borderRightStyle === "none" || cs.borderRightStyle === "hidden") return true;
  return cs.borderRightColor === "rgba(0, 0, 0, 0)" || cs.borderRightColor === "transparent";
}

function hasDirectText(el: Element): boolean {
  return Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim() !== "");
}

function blockChildren(el: Element, view: Window, allowMedia: boolean): HTMLElement[] {
  return Array.from(el.children).filter((c): c is HTMLElement => {
    if (c.namespaceURI !== "http://www.w3.org/1999/xhtml") return false;
    if (!(allowMedia ? hasContent(c) : (c.textContent ?? "").trim() !== "")) return false;
    return !/^inline/.test(view.getComputedStyle(c).display);
  });
}

function rectAt(el: Element, x: number): DOMRect {
  const rects = Array.from(el.getClientRects());
  return rects.find((r) => x >= r.left - 2 && x < r.right + 2) ?? rects[0] ?? el.getBoundingClientRect();
}

function contentGap(el: HTMLElement, bar: HTMLElement, barBw: number, view: Window, depth = 0): number {
  const cs = view.getComputedStyle(el);
  const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
  const edge = rectAt(bar, r.left).left + barBw;
  const own =
    r.left +
    (parseFloat(cs.borderLeftWidth) || 0) +
    (parseFloat(cs.paddingLeft) || 0) +
    Math.min(0, parseFloat(cs.textIndent) || 0) -
    edge;
  if (depth >= 3 || hasDirectText(el)) return own;
  const kids = blockChildren(el, view, true);
  if (kids.length === 0) return own;
  return Math.min(...kids.map((k) => contentGap(k, bar, barBw, view, depth + 1)));
}

function barNeighbors(el: HTMLElement): Element[] {
  if (el.localName === "td" || el.localName === "th") {
    const tr = el.parentElement;
    return [tr?.previousElementSibling?.firstElementChild, tr?.nextElementSibling?.firstElementChild].filter(
      (n): n is Element => Boolean(n),
    );
  }
  return [el.previousElementSibling, el.nextElementSibling].filter((n): n is Element => Boolean(n));
}

function adjacentBarGap(el: HTMLElement, elLeft: number, view: Window): number | undefined {
  for (const n of barNeighbors(el)) {
    if (n.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    const html = n as HTMLElement;
    const ncs = view.getComputedStyle(html);
    if (!hasVisibleLeftBorder(html, ncs)) continue;
    const nr = html.getClientRects()[0] ?? html.getBoundingClientRect();
    if (Math.abs(nr.left - elLeft) > 2) continue;
    const g = contentGap(html, html, parseFloat(ncs.borderLeftWidth) || 0, view);
    if (g >= MIN_BAR_GAP) return g;
  }
  return undefined;
}

export interface MountBookOptions {
  spread: Spread;
  clean: boolean;
  marks?: readonly string[];
  position?: ReadingPosition | null;
}

export class PaginatedBook {
  private doc: Document | null = null;
  private sections: HTMLElement[] = [];
  private tocEntries: TocEntry[] = [];
  private tocPages: number[] = [];
  private starts: number[] = [];
  private count = 0;
  private slot = 0;
  private lead = 0;
  private currentSpread: Spread = "1";
  private marks: ReadingPosition[] = [];
  private matches: Range[] = [];
  private matchIndex = -1;

  get isMounted(): boolean { return this.doc !== null; }
  get toc(): readonly TocEntry[] { return this.tocEntries; }
  get pageCount(): number { return this.count; }
  get spread(): Spread { return this.currentSpread; }
  get pagesPerView(): 1 | 2 { return perView(this.currentSpread); }
  get pagesLabel(): string { return formatPagesLabel(this.slot, this.lead, this.pagesPerView, this.count); }
  get canTurnPrev(): boolean { return this.slot > 0; }
  get canTurnNext(): boolean { return this.slot + this.pagesPerView < this.count + this.lead; }
  get firstVisiblePage(): number { return Math.min(Math.max(0, this.count - 1), Math.max(0, this.slot - this.lead)); }

  get visiblePages(): number[] {
    return Array.from({ length: this.pagesPerView }, (_, i) => this.slot + i - this.lead).filter(
      (p) => p >= 0 && p < this.count,
    );
  }

  get currentPosition(): ReadingPosition | null {
    if (!this.doc || this.starts.length === 0) return null;
    return positionForPage(this.starts, this.count, this.firstVisiblePage);
  }

  get activeTocIndex(): number {
    return this.tocIndexAt(this.firstVisiblePage);
  }

  get markedPages(): ReadonlySet<number> {
    return new Set(this.marks.map((m) => pageForPosition(this.starts, this.count, m.section, m.fraction)));
  }

  get isCurrentPageMarked(): boolean {
    return this.doc !== null && this.count > 0 && this.markedPages.has(this.firstVisiblePage);
  }

  get encodedMarks(): string[] {
    return this.marks.map(encodePosition);
  }

  populate(
    doc: Document,
    info: BookInfo,
    chapters: readonly Chapter[],
    options: { spread: Spread; clean: boolean; marks?: readonly string[] },
  ): void {
    this.doc = doc;
    this.currentSpread = options.spread;
    this.matches = [];
    this.matchIndex = -1;
    this.marks = (options.marks ?? [])
      .map((raw) => decodePosition(raw))
      .filter((m): m is ReadingPosition => m !== null);

    doc.head.replaceChildren();
    doc.body.replaceChildren();
    doc.documentElement.lang = info.language;
    const addStyle = (css: string) => {
      const s = doc.createElement("style");
      s.textContent = css;
      doc.head.append(s);
    };
    addStyle(BASE_CSS);
    for (const css of new Set(chapters.flatMap((c) => c.styles))) addStyle(css);
    addStyle(READER_CSS);
    if (options.clean) addStyle(CLEAN_CSS);

    const pictures = chapters.map((c) => c.picture === true);
    const startsWithH1 = chapters.map((c) => c.body.querySelector("h1, h2, h3, h4, h5, h6, p")?.localName === "h1");
    const breaks = chapterBreaks(info, pictures, startsWithH1);
    doc.documentElement.classList.toggle("ez-pictures", pictures.length > 0 && pictures.every(Boolean));

    const leadPics = chapters.map((c, i) => !pictures[i] && leadPicture(c.body) !== null);
    leadPics.forEach((has, i) => {
      if (has && i > 0) breaks.add(i);
    });

    const leadEl = doc.createElement("div");
    leadEl.className = "ez-lead";
    doc.body.append(leadEl);

    this.sections = chapters.map((chapter, i) => {
      const section = doc.createElement("section");
      section.className = ["ez-section", chapter.bodyClass, breaks.has(i) ? "ez-break" : ""].filter(Boolean).join(" ");
      section.dataset["ezPath"] = chapter.path;
      section.dataset["ezIndex"] = String(i);
      section.lang = chapter.language;
      for (const node of Array.from(chapter.body.childNodes)) section.append(doc.importNode(node, true));
      rowTables(section);
      if (leadPics[i]) leadPicture(section)?.classList.add("ez-leadpic");
      else if ((i === 0 || breaks.has(i)) && !pictures[i]) {
        section.classList.add("ez-chapter");
        for (const el of topChain(section)) el.classList.add("ez-top");
      }
      doc.body.append(section);
      return section;
    });

    const last = doc.createElement("div");
    last.className = "ez-last";
    doc.body.append(last);

    this.tocEntries = completeToc(
      info.toc,
      this.sections.map((root) => ({ path: root.dataset["ezPath"] ?? "", root })),
    );
  }

  mount(doc: Document, info: BookInfo, chapters: readonly Chapter[], options: MountBookOptions): void {
    this.populate(doc, info, chapters, options);
    this.relayout(options.spread, options.position ?? null);
  }

  clear(): void {
    this.doc = null;
    this.sections = [];
    this.tocEntries = [];
    this.tocPages = [];
    this.starts = [];
    this.count = 0;
    this.slot = 0;
    this.lead = 0;
    this.matches = [];
    this.matchIndex = -1;
  }

  relayout(spread: Spread = this.currentSpread, position?: ReadingPosition | null): void {
    const d = this.doc;
    if (!d?.body) return;
    const saved = position === undefined ? this.currentPosition : position;
    this.currentSpread = spread;
    const pages = perView(spread);
    this.lead = leadPages(spread);
    const html = d.documentElement;
    html.style.setProperty("--ez-m", `${PAGE_MARGIN}px`);
    html.style.setProperty("--ez-h", `${A4.height}px`);
    html.style.setProperty("--ez-vw", `${A4.width * pages}px`);
    html.style.setProperty("--ez-w", `${A4.width}px`);
    html.style.setProperty("--ez-drop", `${CHAPTER_DROP}px`);
    html.classList.toggle("ez-lead-on", this.lead > 0);

    for (const pad of Array.from(d.querySelectorAll(".ez-pad"))) pad.remove();
    if (!html.classList.contains("ez-pictures")) {
      this.arrangeRows(d);
      this.floatNarrowTables(d);
      this.padLeftBars(d);
      this.keepHeadings(d);
      this.fitPictureSections(d);
    }
    if (pages === 2) {
      for (const section of this.sections) {
        if (!section.querySelector(".ez-leadpic") || !section.classList.contains("ez-break")) continue;
        if (this.slotOf(section) % 2 === 1) {
          const pad = d.createElement("div");
          pad.className = "ez-pad";
          section.before(pad);
        }
      }
    }
    this.measure();
    if (saved) this.showPage(pageForPosition(this.starts, this.count, saved.section, saved.fraction));
    else this.showPage(0);
  }

  turn(dir: 1 | -1): boolean {
    const before = this.slot;
    this.showSlot(this.slot + dir * this.pagesPerView);
    return this.slot !== before;
  }

  showPage(page: number): void {
    this.showSlot(page + this.lead);
  }

  restore(at: ReadingPosition | null): void {
    this.showPage(at ? pageForPosition(this.starts, this.count, at.section, at.fraction) : 0);
  }

  goTo(path: string, fragment = ""): boolean {
    const page = this.targetPage(path, fragment);
    if (page === null) return false;
    this.showPage(page);
    return true;
  }

  tocIndexAt(page: number): number {
    let best = -1;
    let bestPage = -1;
    this.tocPages.forEach((p, i) => {
      if (p >= 0 && p <= page && p >= bestPage) {
        best = i;
        bestPage = p;
      }
    });
    return best;
  }

  toggleMark(): { added: boolean; page: number } | null {
    if (!this.doc || this.count === 0) return null;
    const page = this.firstVisiblePage;
    if (this.markedPages.has(page)) {
      this.removeMarksOn(page);
      return { added: false, page };
    }
    this.marks.push(positionForPage(this.starts, this.count, page));
    return { added: true, page };
  }

  removeMarksOn(page: number): void {
    this.marks = this.marks.filter((m) => pageForPosition(this.starts, this.count, m.section, m.fraction) !== page);
  }

  ribbonOffsets(scale: number): { left: number; width: number; height: number }[] {
    if (!this.doc) return [];
    const marked = this.markedPages;
    return this.visiblePages
      .filter((page) => marked.has(page))
      .map((page) => {
        const slot = page + this.lead - this.slot;
        return {
          left: ((slot + 1) * A4.width - 64) * scale,
          width: 22 * scale,
          height: 40 * scale,
        };
      });
  }

  search(query: string): { index: number; total: number } {
    const d = this.doc;
    this.matches = [];
    this.matchIndex = -1;
    if (!d) return { index: -1, total: 0 };
    if (!query) {
      this.paintMatches();
      return { index: -1, total: 0 };
    }
    const needle = query.toLocaleLowerCase();
    const walker = d.createTreeWalker(d.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && this.matches.length < MAX_MATCHES; node = walker.nextNode()) {
      const hay = (node.nodeValue ?? "").toLocaleLowerCase();
      for (let i = hay.indexOf(needle); i >= 0 && this.matches.length < MAX_MATCHES; i = hay.indexOf(needle, i + needle.length)) {
        const r = d.createRange();
        r.setStart(node, i);
        r.setEnd(node, i + needle.length);
        this.matches.push(r);
      }
    }
    if (this.matches.length === 0) {
      this.paintMatches();
      return { index: -1, total: 0 };
    }
    const here = this.firstVisiblePage;
    const next = this.matches.findIndex((r) => this.rangePage(r) >= here);
    return this.selectMatch(next < 0 ? 0 : next);
  }

  stepMatch(dir: 1 | -1): { index: number; total: number } {
    if (this.matches.length === 0) return { index: -1, total: 0 };
    return this.selectMatch((this.matchIndex + dir + this.matches.length) % this.matches.length);
  }

  private selectMatch(i: number): { index: number; total: number } {
    this.matchIndex = i;
    this.paintMatches();
    const r = this.matches[i];
    if (r) this.showPage(this.rangePage(r));
    return { index: i, total: this.matches.length };
  }

  private showSlot(slot: number): void {
    if (!this.doc) return;
    const pages = this.pagesPerView;
    this.slot = clampSlot(slot, Math.max(1, this.count) + this.lead, pages);
    const w = this.doc.defaultView;
    if (w && typeof w.scrollTo === "function") {
      try {
        w.scrollTo({ left: this.slot * A4.width, top: 0, behavior: "instant" as ScrollBehavior });
      } catch {}
    }
  }

  private targetPage(path: string, fragment: string): number | null {
    const index = this.sections.findIndex((s) => s.dataset["ezPath"] === path);
    if (index < 0) return null;
    const section = this.sections[index]!;
    const el = fragment ? section.querySelector(`[id="${CSS.escape(fragment)}"], [name="${CSS.escape(fragment)}"]`) : null;
    return el ? this.pageOf(el) : (this.starts[index] ?? 0);
  }

  private viewOf(d: Document): Window | null {
    return d.defaultView ?? (typeof window !== "undefined" ? window : null);
  }

  private arrangeRows(d: Document): void {
    const rows = Array.from(d.querySelectorAll<HTMLElement>(".ez-row"));
    for (const row of rows) {
      row.classList.remove("ez-row-on");
      delete row.dataset["perRow"];
      for (const t of Array.from(row.children) as HTMLElement[]) {
        t.classList.remove("ez-shrunk");
        t.style.removeProperty("--ez-cell");
      }
    }
    const widths = rows.map((row) => {
      const room = row.getBoundingClientRect().width;
      return room > 0 ? Math.max(...Array.from(row.children).map((t) => t.getBoundingClientRect().width)) / room : 0;
    });
    rows.forEach((row, i) => {
      const plan = rowPlan(widths[i]!);
      if (!plan) return;
      row.classList.add("ez-row-on");
      row.dataset["perRow"] = String(plan.perRow);
      if (plan.zoom === 1) return;
      for (const t of Array.from(row.children) as HTMLElement[]) {
        t.classList.add("ez-shrunk");
        t.style.setProperty("--ez-cell", String(plan.zoom));
        t.style.setProperty("--ez-cell-w", `${Math.floor(widths[i]! * plan.zoom * 1000) / 10}%`);
      }
    });
  }

  private floatNarrowTables(d: Document): void {
    const view = this.viewOf(d);
    if (!view) return;
    for (const el of Array.from(d.querySelectorAll<HTMLElement>(".ez-float"))) {
      el.classList.remove("ez-float", "ez-float-wrap");
      el.style.removeProperty("--ez-float-w");
    }
    for (const s of Array.from(d.querySelectorAll(".ez-has-float"))) s.classList.remove("ez-has-float");
    const seen = new Set<HTMLElement>();
    const plan: { box: HTMLElement; table: HTMLTableElement; section: Element; width: number }[] = [];
    for (const table of Array.from(d.querySelectorAll<HTMLTableElement>(".ez-section table"))) {
      if (table.closest(".ez-row") || table.parentElement?.closest("table")) continue;
      const section = table.closest(".ez-section");
      if (!section) continue;
      const box = floatBox(table, section);
      if (seen.has(box)) continue;
      seen.add(box);
      const parent = box.parentElement;
      if (!parent) continue;
      const parentCs = view.getComputedStyle(parent);
      if (/flex|grid/.test(parentCs.display)) continue;
      const boxCs = view.getComputedStyle(box);
      if (boxCs.float !== "none" && boxCs.float !== "") continue;
      if (table.getClientRects().length !== 1) continue;
      const tr = table.getBoundingClientRect();
      const pr = rectAt(parent, tr.left);
      const pLeft = pr.left + (parseFloat(parentCs.borderLeftWidth) || 0) + (parseFloat(parentCs.paddingLeft) || 0);
      const pRight = pr.right - (parseFloat(parentCs.borderRightWidth) || 0) - (parseFloat(parentCs.paddingRight) || 0);
      const room = pRight - pLeft;
      if (!(room > 0)) continue;
      const leftGap = tr.left - pLeft;
      const rightGap = pRight - tr.right;
      if (leftGap > 16 && Math.abs(leftGap - rightGap) <= 4) continue;
      if (!shouldFloatTable(tr.width / room, tr.height, followingTextLength(box, view))) continue;
      const extra =
        box === table
          ? 0
          : (parseFloat(boxCs.borderLeftWidth) || 0) +
            (parseFloat(boxCs.paddingLeft) || 0) +
            (parseFloat(boxCs.borderRightWidth) || 0) +
            (parseFloat(boxCs.paddingRight) || 0);
      plan.push({ box, table, section, width: Math.ceil(tr.width + extra) });
    }
    for (const { box, table, section, width } of plan) {
      box.classList.add("ez-float");
      section.classList.add("ez-has-float");
      if (box !== table) {
        box.classList.add("ez-float-wrap");
        box.style.setProperty("--ez-float-w", `${width}px`);
      }
    }
  }

  private padLeftBars(d: Document): void {
    const view = this.viewOf(d);
    if (!view) return;
    for (const el of Array.from(d.querySelectorAll<HTMLElement>(".ez-bar-pad"))) {
      el.classList.remove("ez-bar-pad");
      el.style.removeProperty("--ez-bar-pad");
    }
    for (const el of Array.from(d.querySelectorAll(".ez-bar-unindent"))) el.classList.remove("ez-bar-unindent");
    for (const el of Array.from(d.querySelectorAll(".ez-bar-dedup"))) el.classList.remove("ez-bar-dedup");
    const edits = new Map<HTMLElement, { pad: number | null; unindent: boolean }>();
    const dedup = new Set<HTMLElement>();
    const queue = (el: HTMLElement, pad: number | null, unindent: boolean) => {
      const prev = edits.get(el);
      const nextPad = prev?.pad != null && pad != null ? Math.max(prev.pad, pad) : (pad ?? prev?.pad ?? null);
      edits.set(el, { pad: nextPad, unindent: Boolean(prev?.unindent || unindent) });
    };
    for (const el of Array.from(d.querySelectorAll<HTMLElement>(".ez-section *"))) {
      if (dedup.has(el)) continue;
      const cs = view.getComputedStyle(el);
      if (cs.borderLeftStyle === "none" || cs.borderLeftWidth === "0px" || cs.borderLeftWidth === "") continue;
      if (!hasVisibleLeftBorder(el, cs)) continue;
      const barOnly = isLeftBarOnly(cs);
      if (barOnly ? !hasContent(el) : !(el.textContent ?? "").trim()) continue;
      const er = el.getClientRects()[0] ?? el.getBoundingClientRect();
      if (!(er.width > 0 && er.height > 0)) continue;
      const bw = parseFloat(cs.borderLeftWidth) || 0;
      const elPad = parseFloat(cs.paddingLeft) || 0;
      let host: HTMLElement = el;
      for (let depth = 0; depth < 3; depth++) {
        if (hasDirectText(host)) break;
        const inner = blockChildren(host, view, barOnly);
        if (inner.length !== 1) break;
        const only = inner[0]!;
        if (hasVisibleLeftBorder(only, view.getComputedStyle(only))) break;
        host = only;
      }
      const kids = hasDirectText(host) ? [] : blockChildren(host, view, barOnly);
      if (kids.length === 0) {
        const hcs = host === el ? cs : view.getComputedStyle(host);
        const indent = parseFloat(hcs.textIndent) || 0;
        const gap = contentGap(host, el, bw, view);
        const target = barGap(gap, adjacentBarGap(el, er.left, view));
        if (target === null) continue;
        const unindent = indent < 0;
        const effective = unindent ? gap - indent : gap;
        if (unindent) queue(host, null, true);
        if (effective < target) queue(el, Math.ceil(elPad + (target - effective)), false);
        continue;
      }
      const entries = kids.map((k) => {
        const kcs = view.getComputedStyle(k);
        const kr = k.getClientRects()[0] ?? k.getBoundingClientRect();
        const kEdge = rectAt(el, kr.left).left + bw;
        let droppedBw = 0;
        if (barOnly && hasVisibleLeftBorder(k, kcs) && isLeftBarOnly(kcs) && Math.abs(kr.left - kEdge) <= 2) {
          dedup.add(k);
          droppedBw = parseFloat(kcs.borderLeftWidth) || 0;
        }
        return { k, gap: contentGap(k, el, bw, view) - droppedBw };
      });
      const good = entries.filter((e) => e.gap >= MIN_BAR_GAP).map((e) => e.gap);
      const tight = entries.filter((e) => e.gap < MIN_BAR_GAP);
      if (tight.length === 0) continue;
      if (good.length === 0 && elPad < MIN_BAR_GAP && tight.every((e) => e.gap >= 0)) {
        const minGap = Math.min(...tight.map((e) => e.gap));
        const target = barGap(minGap, adjacentBarGap(el, er.left, view));
        if (target !== null) queue(el, Math.ceil(elPad + (target - minGap)), false);
        continue;
      }
      const refGap = good.length > 0 ? Math.min(...good) : Math.max(elPad, DEFAULT_BAR_GAP);
      for (const { k, gap } of tight) {
        const kcs = view.getComputedStyle(k);
        const kPad = parseFloat(kcs.paddingLeft) || 0;
        const kIndent = parseFloat(kcs.textIndent) || 0;
        const target = barGap(gap, refGap);
        if (target === null) continue;
        const unindent = kIndent < 0;
        const effective = unindent ? gap - kIndent : gap;
        queue(k, effective < target ? Math.ceil(kPad + (target - effective)) : null, unindent);
      }
    }
    for (const el of dedup) el.classList.add("ez-bar-dedup");
    for (const [el, { pad, unindent }] of edits) {
      if (pad !== null) {
        el.classList.add("ez-bar-pad");
        el.style.setProperty("--ez-bar-pad", `${pad}px`);
      }
      if (unindent) el.classList.add("ez-bar-unindent");
    }
  }

  private keepHeadings(d: Document): void {
    for (const h of Array.from(d.querySelectorAll(".ez-push"))) h.classList.remove("ez-push");
    const runs: Element[][] = [];
    for (const section of this.sections) {
      if (runs.length === 0 || section.classList.contains("ez-break")) runs.push([]);
      runs[runs.length - 1]!.push(...Array.from(section.querySelectorAll(HEADINGS)));
    }
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const stuck = runs.map((run) => run.find((h) => !h.classList.contains("ez-push") && this.stuckAtBottom(h)));
      if (!stuck.some(Boolean)) return;
      for (const h of stuck) h?.classList.add("ez-push");
    }
  }

  private stuckAtBottom(h: Element): boolean {
    const r = h.getClientRects()[0];
    if (!r || !headingTooLow(r.top - PAGE_MARGIN)) return false;
    const section = h.closest(".ez-section");
    if (!section) return false;
    const slot = this.slotOf(h);
    for (const block of blocksAfter(h, section)) {
      if (block.matches(HEADINGS) || block.querySelector(HEADINGS)) return false;
      if (this.lastSlotOf(block) > slot) return true;
    }
    return false;
  }

  private fitPictureSections(d: Document): void {
    for (const el of Array.from(d.querySelectorAll<HTMLElement>(".ez-fit"))) {
      el.style.removeProperty("--ez-fit");
      el.classList.remove("ez-fit");
    }
    let open = this.sections.flatMap((section) => {
      const pic = section.querySelector(".ez-leadpic");
      const blocks = pic ? (blocksAfter(pic, section) as HTMLElement[]) : [];
      return pic && blocks.length > 0 ? [{ pic, blocks, ratio: 1 }] : [];
    });
    for (let pass = 0; pass < MAX_PASSES && open.length > 0; pass++) {
      const next: typeof open = [];
      for (const fit of open) {
        const first = this.slotOf(fit.pic) + 1;
        const end = fit.blocks[fit.blocks.length - 1]!;
        const slot = this.lastSlotOf(end);
        if (slot <= first) continue;
        const ratio =
          fit.ratio === 1 && slot === first + 1
            ? fitRatio(TEXT_ROOM + this.bottomOf(end) - PAGE_MARGIN)
            : nextFit(fit.ratio);
        if (ratio === null || ratio === 1 || slot > first + 1) {
          for (const b of fit.blocks) {
            b.style.removeProperty("--ez-fit");
            b.classList.remove("ez-fit");
          }
          continue;
        }
        for (const b of fit.blocks) {
          b.style.setProperty("--ez-fit", String(ratio));
          b.classList.add("ez-fit");
        }
        next.push({ ...fit, ratio });
      }
      open = next;
    }
  }

  private measure(): void {
    const d = this.doc;
    if (!d) return;
    this.starts = this.sections.map((s) => this.pageOf(s));
    const last = d.querySelector(".ez-last");
    this.count = Math.max(1, last ? this.slotOf(last) + 1 - this.lead : 1);
    this.tocPages = this.tocEntries.map((e) => this.targetPage(e.path, e.fragment) ?? -1);
    this.matchIndex = Math.min(this.matchIndex, this.matches.length - 1);
  }

  private scrollX(): number {
    return this.doc?.defaultView?.scrollX ?? 0;
  }

  private slotOf(el: Element): number {
    const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
    return Math.max(0, Math.floor((r.left + this.scrollX() + 1) / A4.width));
  }

  private lastSlotOf(el: Element): number {
    const rects = el.getClientRects();
    const r = rects[rects.length - 1] ?? el.getBoundingClientRect();
    return Math.max(0, Math.floor((r.left + this.scrollX() + 1) / A4.width));
  }

  private bottomOf(el: Element): number {
    const rects = el.getClientRects();
    return (rects[rects.length - 1] ?? el.getBoundingClientRect()).bottom;
  }

  private pageOf(el: Element): number {
    return Math.max(0, this.slotOf(el) - this.lead);
  }

  private rangePage(r: Range): number {
    const rect =
      typeof r.getClientRects === "function"
        ? (r.getClientRects()[0] ?? r.getBoundingClientRect())
        : (r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement)?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, Math.floor((rect.left + this.scrollX() + 1) / A4.width) - this.lead);
  }

  private paintMatches(): void {
    const w = this.doc?.defaultView as (Window & typeof globalThis & { Highlight?: typeof Highlight }) | null | undefined;
    const registry = w?.CSS?.highlights;
    if (!w?.Highlight || !registry) return;
    registry.delete("ez-hit");
    registry.delete("ez-hit-on");
    if (this.matches.length === 0) return;
    registry.set("ez-hit", new w.Highlight(...this.matches.filter((_, i) => i !== this.matchIndex)));
    const on = this.matches[this.matchIndex];
    if (on) registry.set("ez-hit-on", new w.Highlight(on));
  }
}
