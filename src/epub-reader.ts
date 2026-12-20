import { ResourceUrls, type Book, type Chapter, type TocEntry } from "./epub-book";
import { openBook } from "./books";
import type { Translations } from "./i18n";
import { ICON_BOOKMARK, ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT, ICON_CLOSE, ICON_EXPORT, ICON_INFO, ICON_TOC } from "./icons";
import { BrightnessButton } from "./brightness-button";
import { SearchPill } from "./search-pill";
import { PagesButton, ThemeSwitch, ZoomControl, type Spread } from "./view-controls";
import {
  A4, CHAPTER_DROP, DEFAULT_BAR_GAP, MAX_ZOOM, MIN_BAR_GAP, MIN_ZOOM, PAGE_MARGIN, TEXT_ROOM, barGap, chapterBreaks,
  clampSlot, decodePosition, encodePosition, fitRatio, fitScale, headingTooLow, leadPages, nextFit, pageForPosition,
  pagesLabel, parseSpread, parseZoom, perView, positionForPage, rowPlan, shouldFloatTable, stepZoom, type Zoom,
} from "./epub-pages";
import { completeToc } from "./epub-toc";

export interface EpubReaderDeps {
  openUrl(url: string): void;
  titleChanged(title: string | null): void;
  closeRequested(): void;
  convertRequested(): void;
  forwardKey(e: KeyboardEvent): void;
  themeToggled(dark: boolean): void;
  spreadChanged(spread: Spread): void;
  infoRequested(): void;
  notify(text: string): void;
}

const ZOOM_KEY = "ezreader.epub.zoom";
const SPREAD_KEY = "ezreader.epub.spread";
const CLEAN_KEY = "ezreader.epub.clean";
const TOC_KEY = "ezreader.epub.toc";
const POS_KEY = "ezreader.epub.pos:";
const MARKS_KEY = "ezreader.epub.marks:";
const MAX_MATCHES = 1000;
const WHEEL_STEP = 60;
const WHEEL_COOLDOWN_MS = 320;

function load(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

export const BASE_CSS = `
html { font-family: Georgia, "Iowan Old Style", "Palatino Linotype", Cambria, serif; line-height: 1.6; }
img, svg, video { max-width: 100%; }
img { height: auto; }
`;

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

function button(cls: string, icon: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.innerHTML = icon;
  return b;
}

function text(t: Translations | null, key: keyof Translations, fallback: string): string {
  const v = t?.[key];
  return typeof v === "string" ? v : fallback;
}

function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

interface Mark { section: number; fraction: number }

export function leadPicture(body: Element): Element | null {
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let pic: Element | null = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      if ((n.nodeValue ?? "").trim()) return null;
      continue;
    }
    if ((n as Element).matches("img, svg")) { pic = n as Element; break; }
  }
  if (!pic || !(body.textContent ?? "").trim()) return null;
  let block = pic;
  while (block.parentElement && block.parentElement !== body && !(block.parentElement.textContent ?? "").trim()) block = block.parentElement;
  return block;
}

const hasContent = (el: Element) => (el.textContent ?? "").trim() !== "" || el.matches("img, svg") || el.querySelector("img, svg") !== null;

export function topChain(root: Element): Element[] {
  const chain: Element[] = [];
  for (let el = Array.from(root.children).find(hasContent); el; el = Array.from(el.children).find(hasContent)) chain.push(el);
  return chain;
}

export function blocksAfter(el: Element, root: Element): Element[] {
  const out: Element[] = [];
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    for (let next = n.nextElementSibling; next; next = next.nextElementSibling) out.push(next);
  }
  return out;
}

export function rowTables(root: Element): number {
  let rows = 0;
  for (const table of Array.from(root.querySelectorAll("table"))) {
    if (table.parentElement?.classList.contains("ez-row")) continue;
    const run = [table];
    for (let n = table.nextSibling; n; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE && !(n.nodeValue ?? "").trim()) continue;
      if (n.nodeType === Node.ELEMENT_NODE && (n as Element).localName === "table") { run.push(n as HTMLTableElement); continue; }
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

export function floatBox(table: Element, section: Element): HTMLElement {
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

export function followingTextLength(box: Element, view: Window | null): number {
  let total = 0;
  for (let s = box.nextElementSibling; s; s = s.nextElementSibling) {
    if (s.matches(FLOAT_STOP) || s.querySelector("table, .ez-row, .ez-leadpic") !== null) break;
    if (view) {
      const cs = view.getComputedStyle(s);
      if (cs.clear !== "none" || /flex|grid|table/.test(cs.display)) break;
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
  const own = r.left + (parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0) + Math.min(0, parseFloat(cs.textIndent) || 0) - edge;
  if (depth >= 3 || hasDirectText(el)) return own;
  const kids = blockChildren(el, view, true);
  if (kids.length === 0) return own;
  return Math.min(...kids.map((k) => contentGap(k, bar, barBw, view, depth + 1)));
}

function barNeighbors(el: HTMLElement): Element[] {
  if (el.localName === "td" || el.localName === "th") {
    const tr = el.parentElement;
    return [tr?.previousElementSibling?.firstElementChild, tr?.nextElementSibling?.firstElementChild].filter((n): n is Element => Boolean(n));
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

const MAX_PASSES = 24;
const HEADINGS = "h1, h2, h3, h4";

export class EpubReader {
  private book: Book | null = null;
  private path = "";
  private urls = new ResourceUrls();
  private chapters: Chapter[] = [];
  private toc: TocEntry[] = [];
  private tocPages: number[] = [];
  private sections: HTMLElement[] = [];
  private starts: number[] = [];
  private count = 0;
  private slot = 0;
  private lead = 0;
  private zoomMode: Zoom = parseZoom(load(ZOOM_KEY));
  private scale = 1;
  private spread: Spread = parseSpread(load(SPREAD_KEY));
  private clean = load(CLEAN_KEY) === "1";
  private marks: Mark[] = [];
  private matches: Range[] = [];
  private matchIndex = -1;
  private loadSeq = 0;
  private saveTimer = 0;
  private remeasureTimer = 0;
  private wheelDelta = 0;
  private wheelLock = 0;
  private t: Translations | null = null;

  private readonly bar: HTMLElement;
  private readonly tocBtn: HTMLButtonElement;
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly position: HTMLElement;
  private readonly zoom: ZoomControl;
  private readonly pdfBtn: HTMLButtonElement;
  private readonly cleanBtn: HTMLButtonElement;
  private readonly markBtn: HTMLButtonElement;
  readonly brightness = new BrightnessButton();
  private readonly pages: PagesButton;
  private readonly infoBtn: HTMLButtonElement;
  private readonly theme: ThemeSwitch;
  readonly search = new SearchPill();
  private readonly closeBtn: HTMLButtonElement;
  private readonly toc_: HTMLElement;
  private readonly marksTitle: HTMLElement;
  private readonly marksList: HTMLElement;
  private readonly tocTitle: HTMLElement;
  private readonly tocList: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly ribbons: HTMLElement;
  private readonly frame: HTMLIFrameElement;

  constructor(private readonly root: HTMLElement, private readonly deps: EpubReaderDeps) {
    root.classList.add("epub-reader");
    root.hidden = true;

    this.bar = document.createElement("div");
    this.bar.className = "epub-bar";

    const left = document.createElement("div");
    left.className = "epub-bar-side";
    this.tocBtn = button("icon-btn tb-square", ICON_TOC);
    this.zoom = new ZoomControl({
      step: (dir) => this.zoomStep(dir),
      set: (percent) => this.setZoom(percent / 100),
      real: () => this.setZoom(1),
    }, { min: MIN_ZOOM, max: MAX_ZOOM });
    this.pdfBtn = button("icon-btn", ICON_EXPORT);
    this.pdfBtn.hidden = true;
    this.cleanBtn = button("icon-btn text-icon-btn epub-clean", "Aa");
    this.markBtn = button("icon-btn epub-mark", ICON_BOOKMARK);
    this.pages = new PagesButton((next) => this.setSpread(next));
    this.infoBtn = button("icon-btn", ICON_INFO);
    const actions = document.createElement("div");
    actions.className = "toolbar-segment epub-actions";
    actions.append(this.pdfBtn, this.cleanBtn, this.markBtn, this.brightness.el, this.pages.el, this.infoBtn);
    left.append(this.tocBtn, this.zoom.el, actions);

    const pill = document.createElement("div");
    pill.className = "page-nav-pill epub-nav";
    this.prevBtn = button("page-nav-step", ICON_CHEVRON_LEFT);
    this.nextBtn = button("page-nav-step", ICON_CHEVRON_RIGHT);
    this.position = document.createElement("span");
    this.position.className = "page-nav-mid epub-position";
    const sep = () => { const s = document.createElement("span"); s.className = "page-nav-sep"; return s; };
    pill.append(this.prevBtn, sep(), this.position, sep(), this.nextBtn);

    const right = document.createElement("div");
    right.className = "epub-bar-side epub-bar-right";
    this.theme = new ThemeSwitch((dark) => this.deps.themeToggled(dark));
    this.closeBtn = button("icon-btn", ICON_CLOSE);
    const divider = document.createElement("span");
    divider.className = "epub-divider";
    right.append(this.theme.el, this.search.el, divider, this.closeBtn);
    this.bar.append(left, pill, right);

    const body = document.createElement("div");
    body.className = "epub-body";
    this.toc_ = document.createElement("aside");
    this.toc_.className = "epub-toc";
    this.marksTitle = document.createElement("div");
    this.marksTitle.className = "epub-toc-title";
    this.marksList = document.createElement("nav");
    this.marksList.className = "epub-toc-list epub-marks";
    this.tocTitle = document.createElement("div");
    this.tocTitle.className = "epub-toc-title";
    this.tocList = document.createElement("nav");
    this.tocList.className = "epub-toc-list";
    this.toc_.append(this.marksTitle, this.marksList, this.tocTitle, this.tocList);
    this.stage = document.createElement("div");
    this.stage.className = "epub-stage";
    this.sheet = document.createElement("div");
    this.sheet.className = "epub-sheet";
    this.frame = document.createElement("iframe");
    this.frame.className = "epub-frame";
    this.frame.setAttribute("referrerpolicy", "no-referrer");
    this.frame.width = String(A4.width);
    this.frame.height = String(A4.height);
    this.ribbons = document.createElement("div");
    this.ribbons.className = "epub-ribbons";
    this.sheet.append(this.frame, this.ribbons);
    this.stage.append(this.sheet);
    body.append(this.toc_, this.stage);
    root.append(this.bar, body);

    this.tocBtn.addEventListener("click", () => this.setTocOpen(this.toc_.hidden === true));
    this.prevBtn.addEventListener("click", () => this.turn(-1));
    this.nextBtn.addEventListener("click", () => this.turn(1));
    this.closeBtn.addEventListener("click", () => this.deps.closeRequested());
    this.pdfBtn.addEventListener("click", () => this.deps.convertRequested());
    this.cleanBtn.addEventListener("click", () => void this.setClean(!this.clean));
    this.markBtn.addEventListener("click", () => this.toggleMark());
    this.infoBtn.addEventListener("click", () => this.deps.infoRequested());
    this.tocList.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
      const entry = a ? this.toc[Number(a.dataset["index"])] : undefined;
      if (entry) this.goTo(entry.path, entry.fragment);
    });
    this.marksList.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>("[data-mark]");
      if (!row) return;
      const page = Number(row.dataset["mark"]);
      if (target.closest(".epub-mark-remove")) this.removeMarksOn(page);
      else this.showPage(page);
    });
    this.stage.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    this.search.onSearch((q) => this.runSearch(q));
    this.search.onStep((dir) => this.stepMatch(dir));
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => { if (this.zoomMode === "fit") this.applyScale(); }).observe(this.stage);
    this.setTocOpen(load(TOC_KEY) === "1");
    this.pages.show(this.spread);
    this.showClean();
    this.applyTranslations(null);
  }

  get isOpen(): boolean { return this.book !== null; }
  get current(): Book | null { return this.book; }
  get title(): string { return this.book?.info.title || this.path.split(/[\\/]/).pop() || ""; }
  get spreadState(): Spread { return this.spread; }
  get pageCount(): number { return this.count; }

  setCanConvert(can: boolean): void { this.pdfBtn.hidden = !can; }

  setConverting(busy: boolean): void {
    this.pdfBtn.disabled = busy;
    this.root.classList.toggle("converting", busy);
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.tocBtn.title = text(t, "ttEpubToc", "Contents");
    this.prevBtn.title = text(t, "ttEpubPrev", "Previous page (←)");
    this.nextBtn.title = text(t, "ttEpubNext", "Next page (→)");
    this.closeBtn.title = text(t, "ttEpubClose", "Close book (Ctrl+W)");
    this.pdfBtn.title = text(t, "ttEpubToPdf", "Save as PDF…");
    this.cleanBtn.title = text(t, "ttEpubClean", "Clean formatting");
    this.infoBtn.title = text(t, "ttInfo", "Document info");
    this.brightness.setTitle(text(t, "settingsBrightness", "Page brightness"));
    this.tocTitle.textContent = text(t, "epubToc", "Contents");
    this.marksTitle.textContent = text(t, "epubBookmarks", "Bookmarks");
    for (const b of [this.tocBtn, this.prevBtn, this.nextBtn, this.pdfBtn, this.cleanBtn, this.infoBtn, this.closeBtn]) b.setAttribute("aria-label", b.title);
    if (t) {
      this.zoom.applyTranslations(t);
      this.pages.applyTranslations(t);
      this.theme.applyTranslations(t);
      this.search.applyTranslations(t);
    }
    const input = this.search.el.querySelector("input");
    input?.setAttribute("placeholder", text(t, "epubSearchPlaceholder", "Search in the book…"));
    input?.setAttribute("aria-label", text(t, "epubSearchPlaceholder", "Search in the book…"));
    this.showMarkState();
    this.renderMarks();
  }

  infoRows(t: Translations | null, lang: string): [string, string | null][] {
    const info = this.book?.info;
    if (!info) return [];
    let language: string | null = info.language || null;
    try { if (language) language = new Intl.DisplayNames([lang], { type: "language" }).of(language) ?? language; } catch {}
    const ext = (this.path.split(".").pop() ?? "").toUpperCase();
    return [
      [text(t, "infoFileName", "File name"), this.path.split(/[\\/]/).pop() ?? null],
      [text(t, "infoKind", "Kind"), ext || null],
      [text(t, "infoDocTitle", "Title"), info.title || null],
      [text(t, "infoAuthor", "Author"), info.author || null],
      [text(t, "infoLanguage", "Language"), language],
      [text(t, "infoPages", "Pages"), this.count ? `${this.count} (A4)` : null],
    ];
  }

  async open(path: string, bytes: Uint8Array): Promise<void> {
    const book = await openBook(path, bytes);
    this.close();
    this.book = book;
    this.path = path;
    this.root.hidden = false;
    this.marks = this.loadMarks();
    this.deps.titleChanged(this.title);
    const seq = ++this.loadSeq;
    const chapters: Chapter[] = [];
    for (let i = 0; i < book.info.spine.length; i++) {
      try {
        chapters.push(await book.chapter(i, this.urls));
      } catch {
        chapters.push({ path: book.info.spine[i]!, language: book.info.language, bodyClass: "", styles: [], body: document.createElement("body") });
      }
      if (seq !== this.loadSeq) return;
    }
    this.chapters = chapters;
    await this.render(decodePosition(load(POS_KEY + path)));
  }

  close(): void {
    if (!this.book) return;
    this.savePosition();
    this.book = null;
    this.loadSeq++;
    this.chapters = [];
    this.sections = [];
    this.matches = [];
    this.search.close();
    this.frame.removeAttribute("srcdoc");
    this.frame.src = "about:blank";
    void this.urls.revokeAll();
    this.urls = new ResourceUrls();
    this.root.hidden = true;
    this.deps.titleChanged(null);
  }

  refreshTheme(): void {
    this.theme.sync();
  }

  zoomStep(dir: 1 | -1): void {
    this.setZoom(stepZoom(this.scale, dir));
  }

  fitPage(): void {
    this.zoomMode = "fit";
    store(ZOOM_KEY, "fit");
    this.applyScale();
  }

  setZoom(scale: number): void {
    this.zoomMode = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    store(ZOOM_KEY, String(this.zoomMode));
    this.applyScale();
  }

  setSpread(spread: Spread): void {
    if (spread === this.spread) return;
    const at = this.currentPosition();
    this.spread = spread;
    store(SPREAD_KEY, spread);
    this.pages.show(spread);
    this.deps.spreadChanged(spread);
    this.layout();
    if (at) this.showPage(pageForPosition(this.starts, this.count, at.section, at.fraction));
  }

  toggleMark(): void {
    if (!this.book || this.count === 0) return;
    const page = this.firstVisiblePage();
    if (this.markedPages().has(page)) {
      this.removeMarksOn(page);
      this.deps.notify(text(this.t, "msgEpubBookmarkRemoved", "Bookmark removed."));
      return;
    }
    this.marks.push(positionForPage(this.starts, this.count, page));
    this.saveMarks();
    this.deps.notify(fill(text(this.t, "msgEpubBookmarked", "Page {n} bookmarked."), { n: page + 1 }));
  }

  handleKey(e: KeyboardEvent): boolean {
    if (!this.book) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "+" || k === "=") { this.zoomStep(1); return true; }
      if (k === "-" || k === "_") { this.zoomStep(-1); return true; }
      if (k === "0") { this.fitPage(); return true; }
      if (k === "f") { this.search.open(); return true; }
      if (k === "b") { this.toggleMark(); return true; }
      if (k === "w" && !e.shiftKey) { this.deps.closeRequested(); return true; }
      return false;
    }
    if (e.altKey) return false;
    const down = e.key === "ArrowDown";
    const up = e.key === "ArrowUp";
    if ((down || up) && this.scrollStage(down ? 40 : -40)) return true;
    if (["ArrowRight", "PageDown", "ArrowDown"].includes(e.key) || (e.key === " " && !e.shiftKey)) { this.turn(1); return true; }
    if (["ArrowLeft", "PageUp", "ArrowUp"].includes(e.key) || (e.key === " " && e.shiftKey)) { this.turn(-1); return true; }
    if (e.key === "Home") { this.showPage(0); return true; }
    if (e.key === "End") { this.showPage(this.count - 1); return true; }
    return false;
  }

  private turn(dir: 1 | -1): void {
    this.showSlot(this.slot + dir * perView(this.spread));
  }

  private showPage(page: number): void {
    this.showSlot(page + this.lead);
  }

  private showSlot(slot: number): void {
    const w = this.frame.contentWindow;
    if (!this.book || !w) return;
    const pages = perView(this.spread);
    this.slot = clampSlot(slot, this.count + this.lead, pages);
    w.scrollTo({ left: this.slot * A4.width, top: 0, behavior: "instant" as ScrollBehavior });
    this.updateNav();
    this.schedulePositionSave();
  }

  private goTo(path: string, fragment: string): void {
    const page = this.targetPage(path, fragment);
    if (page !== null) this.showPage(page);
  }

  private targetPage(path: string, fragment: string): number | null {
    const index = this.sections.findIndex((s) => s.dataset["ezPath"] === path);
    if (index < 0) return null;
    const section = this.sections[index]!;
    const el = fragment ? section.querySelector(`[id="${CSS.escape(fragment)}"], [name="${CSS.escape(fragment)}"]`) : null;
    return el ? this.pageOf(el) : this.starts[index] ?? 0;
  }

  private async render(at: { section: number; fraction: number } | null): Promise<void> {
    const book = this.book;
    if (!book) return;
    const seq = ++this.loadSeq;
    await new Promise<void>((resolve) => {
      this.frame.addEventListener("load", () => resolve(), { once: true });
      this.frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"></head><body></body></html><!--${seq}-->`;
    });
    const d = this.frame.contentDocument;
    if (seq !== this.loadSeq || !d) return;
    this.fill(d);
    this.toc = completeToc(book.info.toc, this.sections.map((root) => ({ path: root.dataset["ezPath"] ?? "", root })));
    this.renderToc();
    await Promise.race([
      Promise.all([
        d.fonts?.ready,
        ...Array.from(d.images).map((img) => img.complete ? null : new Promise((r) => { img.addEventListener("load", r, { once: true }); img.addEventListener("error", r, { once: true }); })),
      ]),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
    if (seq !== this.loadSeq) return;
    this.layout();
    this.showPage(at ? pageForPosition(this.starts, this.count, at.section, at.fraction) : 0);
    d.addEventListener("load", () => this.scheduleRemeasure(), true);
  }

  private fill(d: Document): void {
    const book = this.book!;
    d.documentElement.lang = book.info.language;
    const style = (css: string) => { const s = d.createElement("style"); s.textContent = css; d.head.append(s); };
    style(BASE_CSS);
    for (const css of new Set(this.chapters.flatMap((c) => c.styles))) style(css);
    style(READER_CSS);
    if (this.clean) style(CLEAN_CSS);

    const pictures = this.chapters.map((c) => c.picture === true);
    const startsWithH1 = this.chapters.map((c) => c.body.querySelector("h1, h2, h3, h4, h5, h6, p")?.localName === "h1");
    const breaks = chapterBreaks(book.info, pictures, startsWithH1);
    d.documentElement.classList.toggle("ez-pictures", pictures.length > 0 && pictures.every(Boolean));

    const leadPics = this.chapters.map((c, i) => !pictures[i] && leadPicture(c.body) !== null);
    leadPics.forEach((has, i) => { if (has && i > 0) breaks.add(i); });
    const leadEl = d.createElement("div");
    leadEl.className = "ez-lead";
    d.body.append(leadEl);
    this.sections = this.chapters.map((chapter, i) => {
      const section = d.createElement("section");
      section.className = ["ez-section", chapter.bodyClass, breaks.has(i) ? "ez-break" : ""].filter(Boolean).join(" ");
      section.dataset["ezPath"] = chapter.path;
      section.dataset["ezIndex"] = String(i);
      section.lang = chapter.language;
      for (const node of Array.from(chapter.body.childNodes)) section.append(d.importNode(node, true));
      rowTables(section);
      if (leadPics[i]) leadPicture(section)?.classList.add("ez-leadpic");
      else if ((i === 0 || breaks.has(i)) && !pictures[i]) {
        section.classList.add("ez-chapter");
        for (const el of topChain(section)) el.classList.add("ez-top");
      }
      d.body.append(section);
      return section;
    });
    const last = d.createElement("div");
    last.className = "ez-last";
    d.body.append(last);

    d.addEventListener("click", (e) => this.onClick(e));
    d.addEventListener("keydown", (e) => {
      if (this.handleKey(e)) e.preventDefault();
      else if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || e.key.startsWith("F")) this.deps.forwardKey(e);
    });
    d.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
  }

  private layout(): void {
    const d = this.frame.contentDocument;
    if (!this.book || !d?.body) return;
    const pages = perView(this.spread);
    this.lead = leadPages(this.spread);
    const html = d.documentElement;
    html.style.setProperty("--ez-m", `${PAGE_MARGIN}px`);
    html.style.setProperty("--ez-h", `${A4.height}px`);
    html.style.setProperty("--ez-vw", `${A4.width * pages}px`);
    html.style.setProperty("--ez-w", `${A4.width}px`);
    html.style.setProperty("--ez-drop", `${CHAPTER_DROP}px`);
    html.classList.toggle("ez-lead-on", this.lead > 0);
    this.frame.width = String(A4.width * pages);
    this.frame.style.width = `${A4.width * pages}px`;
    this.frame.style.height = `${A4.height}px`;
    this.sheet.classList.toggle("two", pages === 2);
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
    this.applyScale();
  }

  private arrangeRows(d: Document): void {
    const rows = Array.from(d.querySelectorAll<HTMLElement>(".ez-row"));
    for (const row of rows) {
      row.classList.remove("ez-row-on");
      delete row.dataset["perRow"];
      for (const t of Array.from(row.children) as HTMLElement[]) { t.classList.remove("ez-shrunk"); t.style.removeProperty("--ez-cell"); }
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
    const view = d.defaultView;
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
      if (boxCs.float !== "none") continue;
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
      const extra = box === table ? 0 : (parseFloat(boxCs.borderLeftWidth) || 0) + (parseFloat(boxCs.paddingLeft) || 0) + (parseFloat(boxCs.borderRightWidth) || 0) + (parseFloat(boxCs.paddingRight) || 0);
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
    const view = d.defaultView;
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
      if (cs.borderLeftStyle === "none" || cs.borderLeftWidth === "0px") continue;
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
      const blocks = pic ? blocksAfter(pic, section) as HTMLElement[] : [];
      return pic && blocks.length > 0 ? [{ pic, blocks, ratio: 1 }] : [];
    });
    for (let pass = 0; pass < MAX_PASSES && open.length > 0; pass++) {
      const next: typeof open = [];
      for (const fit of open) {
        const first = this.slotOf(fit.pic) + 1;
        const end = fit.blocks[fit.blocks.length - 1]!;
        const slot = this.lastSlotOf(end);
        if (slot <= first) continue;
        const ratio = fit.ratio === 1 && slot === first + 1 ? fitRatio(TEXT_ROOM + this.bottomOf(end) - PAGE_MARGIN) : nextFit(fit.ratio);
        if (ratio === null || ratio === 1 || slot > first + 1) {
          for (const b of fit.blocks) { b.style.removeProperty("--ez-fit"); b.classList.remove("ez-fit"); }
          continue;
        }
        for (const b of fit.blocks) { b.style.setProperty("--ez-fit", String(ratio)); b.classList.add("ez-fit"); }
        next.push({ ...fit, ratio });
      }
      open = next;
    }
  }

  private lastSlotOf(el: Element): number {
    const w = this.frame.contentWindow;
    const rects = el.getClientRects();
    const r = rects[rects.length - 1] ?? el.getBoundingClientRect();
    return Math.max(0, Math.floor((r.left + (w?.scrollX ?? 0) + 1) / A4.width));
  }

  private bottomOf(el: Element): number {
    const rects = el.getClientRects();
    return (rects[rects.length - 1] ?? el.getBoundingClientRect()).bottom;
  }

  private measure(): void {
    const d = this.frame.contentDocument;
    if (!d) return;
    this.starts = this.sections.map((s) => this.pageOf(s));
    const last = d.querySelector(".ez-last");
    this.count = Math.max(1, last ? this.slotOf(last) + 1 - this.lead : 1);
    this.tocPages = this.toc.map((e) => this.targetPage(e.path, e.fragment) ?? -1);
    this.matchIndex = Math.min(this.matchIndex, this.matches.length - 1);
    this.renderMarks();
  }

  private slotOf(el: Element): number {
    const w = this.frame.contentWindow;
    const r = el.getClientRects()[0] ?? el.getBoundingClientRect();
    return Math.max(0, Math.floor((r.left + (w?.scrollX ?? 0) + 1) / A4.width));
  }

  private pageOf(el: Element): number {
    return Math.max(0, this.slotOf(el) - this.lead);
  }

  private scheduleRemeasure(): void {
    clearTimeout(this.remeasureTimer);
    this.remeasureTimer = window.setTimeout(() => {
      const at = this.currentPosition();
      this.layout();
      if (at) this.showPage(pageForPosition(this.starts, this.count, at.section, at.fraction));
    }, 200);
  }

  private applyScale(): void {
    const pages = perView(this.spread);
    this.scale = this.zoomMode === "fit"
      ? fitScale({ width: this.stage.clientWidth, height: this.stage.clientHeight }, pages)
      : this.zoomMode;
    const s = this.scale;
    this.frame.style.transform = `scale(${s})`;
    this.sheet.style.width = `${A4.width * pages * s}px`;
    this.sheet.style.height = `${A4.height * s}px`;
    this.zoom.show(s * 100);
    this.renderRibbons();
  }

  private async setClean(on: boolean): Promise<void> {
    const at = this.currentPosition();
    this.clean = on;
    store(CLEAN_KEY, on ? "1" : "0");
    this.showClean();
    if (this.book) await this.render(at);
  }

  private showClean(): void {
    this.cleanBtn.classList.toggle("active", this.clean);
    this.cleanBtn.setAttribute("aria-pressed", String(this.clean));
  }

  private firstVisiblePage(): number {
    return Math.min(this.count - 1, Math.max(0, this.slot - this.lead));
  }

  private visiblePages(): number[] {
    return Array.from({ length: perView(this.spread) }, (_, i) => this.slot + i - this.lead).filter((p) => p >= 0 && p < this.count);
  }

  private currentPosition(): { section: number; fraction: number } | null {
    if (!this.book || this.starts.length === 0) return null;
    return positionForPage(this.starts, this.count, this.firstVisiblePage());
  }

  private onWheel(e: WheelEvent): void {
    if (!this.book) return;
    if (e.ctrlKey) {
      e.preventDefault();
      this.zoomStep(e.deltaY < 0 ? 1 : -1);
      return;
    }
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    if (this.scrollStage(dy)) return;
    const now = performance.now();
    if (now < this.wheelLock) return;
    this.wheelDelta += dy;
    if (Math.abs(this.wheelDelta) < WHEEL_STEP) return;
    this.turn(this.wheelDelta > 0 ? 1 : -1);
    this.wheelDelta = 0;
    this.wheelLock = now + WHEEL_COOLDOWN_MS;
  }

  private scrollStage(dy: number): boolean {
    const s = this.stage;
    const room = s.scrollHeight - s.clientHeight;
    if (room <= 1) return false;
    if ((dy > 0 && s.scrollTop >= room - 1) || (dy < 0 && s.scrollTop <= 0)) return false;
    s.scrollTop += dy;
    return true;
  }

  private onClick(e: MouseEvent): void {
    const target = e.target as Element | null;
    const a = target?.closest?.("a");
    if (a) {
      e.preventDefault();
      const external = a.getAttribute("data-ez-external");
      if (external) { this.deps.openUrl(external); return; }
      const to = a.getAttribute("data-ez-target");
      if (!to) return;
      const hash = to.indexOf("#");
      this.goTo(to.slice(0, hash), to.slice(hash + 1));
      return;
    }
    if (target?.closest?.("button, input, select, textarea, label")) return;
    const sel = this.frame.contentWindow?.getSelection();
    if (sel && !sel.isCollapsed) return;
    const width = A4.width * perView(this.spread);
    const edge = A4.width * 0.3;
    if (e.clientX < edge) this.turn(-1);
    else if (e.clientX > width - edge) this.turn(1);
  }

  private runSearch(query: string): void {
    const d = this.frame.contentDocument;
    const w = this.frame.contentWindow as (Window & typeof globalThis) | null;
    this.matches = [];
    this.matchIndex = -1;
    if (!d || !w) return;
    if (!query) {
      this.paintMatches();
      this.search.setStatus("");
      return;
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
      this.search.setStatus(text(this.t, "sbSearchNone", "No results"), true);
      return;
    }
    const here = this.firstVisiblePage();
    const next = this.matches.findIndex((r) => this.rangePage(r) >= here);
    this.selectMatch(next < 0 ? 0 : next);
  }

  private stepMatch(dir: 1 | -1): void {
    if (this.matches.length === 0) return;
    this.selectMatch((this.matchIndex + dir + this.matches.length) % this.matches.length);
  }

  private selectMatch(i: number): void {
    this.matchIndex = i;
    this.paintMatches();
    const r = this.matches[i];
    if (r) this.showPage(this.rangePage(r));
    this.search.setStatus(`${i + 1} / ${this.matches.length}`);
  }

  private rangePage(r: Range): number {
    const w = this.frame.contentWindow;
    const rect = r.getClientRects()[0] ?? r.getBoundingClientRect();
    return Math.max(0, Math.floor((rect.left + (w?.scrollX ?? 0) + 1) / A4.width) - this.lead);
  }

  private paintMatches(): void {
    const w = this.frame.contentWindow as (Window & typeof globalThis & { Highlight?: typeof Highlight }) | null;
    const registry = w?.CSS?.highlights;
    if (!w?.Highlight || !registry) return;
    registry.delete("ez-hit");
    registry.delete("ez-hit-on");
    if (this.matches.length === 0) return;
    registry.set("ez-hit", new w.Highlight(...this.matches.filter((_, i) => i !== this.matchIndex)));
    const on = this.matches[this.matchIndex];
    if (on) registry.set("ez-hit-on", new w.Highlight(on));
  }

  private renderToc(): void {
    this.tocList.replaceChildren();
    this.toc.forEach((entry, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "epub-toc-entry";
      b.dataset["index"] = String(i);
      b.style.setProperty("--depth", String(Math.min(entry.depth, 4)));
      b.textContent = entry.label;
      b.title = entry.label;
      this.tocList.append(b);
    });
    this.toc_.classList.toggle("empty", this.toc.length === 0 && this.marks.length === 0);
  }

  private updateNav(): void {
    const pages = perView(this.spread);
    this.position.textContent = pagesLabel(this.slot, this.lead, pages, this.count);
    this.prevBtn.disabled = this.slot <= 0;
    this.nextBtn.disabled = this.slot + pages >= this.count + this.lead;
    const current = this.tocIndexAt(this.firstVisiblePage());
    for (const el of Array.from(this.tocList.children) as HTMLElement[]) {
      const on = Number(el.dataset["index"]) === current;
      el.classList.toggle("current", on);
      if (on) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
      if (on && !this.toc_.hidden) el.scrollIntoView({ block: "nearest" });
    }
    this.showMarkState();
    this.renderRibbons();
    this.renderMarks();
  }

  private setTocOpen(open: boolean): void {
    this.toc_.hidden = !open;
    this.tocBtn.classList.toggle("active", open);
    this.tocBtn.setAttribute("aria-pressed", String(open));
    store(TOC_KEY, open ? "1" : "0");
    if (open) this.tocList.querySelector(".current")?.scrollIntoView({ block: "nearest" });
  }

  private markedPages(): Set<number> {
    return new Set(this.marks.map((m) => pageForPosition(this.starts, this.count, m.section, m.fraction)));
  }

  private removeMarksOn(page: number): void {
    this.marks = this.marks.filter((m) => pageForPosition(this.starts, this.count, m.section, m.fraction) !== page);
    this.saveMarks();
  }

  private showMarkState(): void {
    const on = this.book !== null && this.count > 0 && this.markedPages().has(this.firstVisiblePage());
    this.markBtn.classList.toggle("active", on);
    this.markBtn.setAttribute("aria-pressed", String(on));
    this.markBtn.title = on
      ? text(this.t, "ttEpubBookmarkRemove", "Remove the bookmark (Ctrl+B)")
      : text(this.t, "ttEpubBookmark", "Bookmark this page (Ctrl+B)");
    this.markBtn.setAttribute("aria-label", this.markBtn.title);
  }

  private renderRibbons(): void {
    this.ribbons.replaceChildren();
    if (!this.book) return;
    const marked = this.markedPages();
    this.visiblePages().forEach((page) => {
      if (!marked.has(page)) return;
      const slot = page + this.lead - this.slot;
      const r = document.createElement("span");
      r.className = "epub-ribbon";
      r.style.left = `${((slot + 1) * A4.width - 64) * this.scale}px`;
      r.style.width = `${22 * this.scale}px`;
      r.style.height = `${40 * this.scale}px`;
      this.ribbons.append(r);
    });
  }

  private renderMarks(): void {
    this.marksList.replaceChildren();
    const pages = [...this.markedPages()].sort((a, b) => a - b);
    this.marksTitle.hidden = this.marksList.hidden = pages.length === 0;
    const visible = new Set(this.visiblePages());
    for (const page of pages) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "epub-toc-entry epub-mark-row";
      if (visible.has(page)) row.classList.add("current");
      row.dataset["mark"] = String(page);
      const icon = document.createElement("span");
      icon.className = "epub-mark-icon";
      icon.innerHTML = ICON_BOOKMARK;
      const label = document.createElement("span");
      label.className = "epub-mark-label";
      const entry = this.toc[this.tocIndexAt(page)];
      label.textContent = entry?.label ?? fill(text(this.t, "epubPageN", "Page {n}"), { n: page + 1 });
      const num = document.createElement("span");
      num.className = "epub-mark-page";
      num.textContent = String(page + 1);
      const remove = document.createElement("span");
      remove.className = "epub-mark-remove";
      remove.innerHTML = ICON_CLOSE;
      remove.title = text(this.t, "ttEpubBookmarkRemove", "Remove the bookmark (Ctrl+B)");
      row.title = label.textContent;
      row.append(icon, label, num, remove);
      this.marksList.append(row);
    }
    this.toc_.classList.toggle("empty", this.toc.length === 0 && pages.length === 0);
  }

  private tocIndexAt(page: number): number {
    let best = -1;
    let bestPage = -1;
    this.tocPages.forEach((p, i) => { if (p >= 0 && p <= page && p >= bestPage) { best = i; bestPage = p; } });
    return best;
  }

  private loadMarks(): Mark[] {
    try {
      const raw = JSON.parse(load(MARKS_KEY + this.path) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.map((v) => decodePosition(String(v))).filter((m): m is Mark => m !== null) : [];
    } catch {
      return [];
    }
  }

  private saveMarks(): void {
    store(MARKS_KEY + this.path, JSON.stringify(this.marks.map(encodePosition)));
    this.showMarkState();
    this.renderRibbons();
    this.renderMarks();
  }

  private schedulePositionSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.savePosition(), 400);
  }

  private savePosition(): void {
    clearTimeout(this.saveTimer);
    const at = this.currentPosition();
    if (at) store(POS_KEY + this.path, encodePosition(at));
  }
}

