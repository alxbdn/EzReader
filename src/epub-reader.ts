import type { SpokenDocument } from "./audio-export";
import type { Book, Chapter } from "./epub-book";
import type { BookExport, BookReader, Place, SpokenReaderDeps } from "./books";
import type { Translations } from "./i18n";
import { ICON_BOOKMARK, ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT } from "./icons";
import { FoldingSection } from "./panel-section";
import { ReaderPanel } from "./reader-panel";
import { renderBookmarkRows } from "./bookmarks";
import { EpubSpeech } from "./epub-speech";
import type { ReadAloudPlayer } from "./read-aloud-player";
import { ReadingFrame } from "./reading-frame";
import type { InfoRows, PageLayout } from "./screen-document";
import type { MatchCount } from "./text-matches";
import type { ReaderTool } from "./toolbar";
import type { Spread } from "./view-controls";
import { wheelFactor } from "./view-zoom";
import {
  A4, MAX_ZOOM, MIN_ZOOM, PaginatedBook, decodePosition, encodePosition, fitScale, parseSpread, parseZoom, stepZoom,
  type ReadingPosition, type Zoom,
} from "./epub-pages";

const ZOOM_KEY = "ezreader.epub.zoom";
const SPREAD_KEY = "ezreader.epub.spread";
const CLEAN_KEY = "ezreader.epub.clean";
const POS_KEY = "ezreader.epub.pos:";
const MARKS_KEY = "ezreader.epub.marks:";
const CONTROLS = "button, input, select, textarea, label";
const WHEEL_STEP = 60;
const WHEEL_COOLDOWN_MS = 320;

function load(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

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

export class EpubReader implements BookReader {
  private book: Book | null = null;
  private path = "";
  private chapters: Chapter[] = [];
  private readonly paginated = new PaginatedBook();
  private zoomMode: Zoom = parseZoom(load(ZOOM_KEY));
  private scale = 1;
  private spread: Spread = parseSpread(load(SPREAD_KEY));
  private clean = load(CLEAN_KEY) === "1";
  private saveTimer = 0;
  private remeasureTimer = 0;
  private wheelDelta = 0;
  private wheelLock = 0;
  private t: Translations | null = null;
  private readonly exportsTo = new Set<BookExport>();

  readonly tools = document.createElement("div");
  private readonly prevBtn: HTMLButtonElement;
  private readonly nextBtn: HTMLButtonElement;
  private readonly position: HTMLElement;
  private readonly cleanBtn: HTMLButtonElement;
  private readonly markBtn: HTMLButtonElement;
  readonly readAloud: ReadAloudPlayer;
  readonly kind = "book";
  readonly place: Place | null = null;
  readonly panel = new ReaderPanel();
  private readonly marks = new FoldingSection("book-marks");
  private readonly marksList: HTMLElement;
  private readonly contents = new FoldingSection("contents");
  private readonly tocList: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly sheet: HTMLElement;
  private readonly ribbons: HTMLElement;
  private readonly frame: ReadingFrame;

  constructor(root: HTMLElement, private readonly deps: SpokenReaderDeps) {
    this.frame = new ReadingFrame("epub-frame", root, deps, {
      controls: CONTROLS,
      title: () => this.title,
      room: () => this.stage,
      speech: () => this.textOnScreen(),
      canSearch: () => this.can.has("search"),
      find: (query) => this.showMatch(this.paginated.search(query)),
      step: (dir) => this.showMatch(this.paginated.stepMatch(dir)),
      zoomStep: (dir) => this.zoomStep(dir),
      fitPage: () => this.fitPage(),
      goTo: (path, fragment) => this.goTo(path, fragment),
      handleKey: (e) => this.handlePageKey(e),
      handleCtrlKey: (key) => this.handleCtrlKey(key),
      click: (e) => this.turnAtEdge(e),
      wheel: (e) => this.onWheel(e),
      clear: () => this.clear(),
    });
    this.readAloud = this.frame.readAloud;

    this.tools.className = "book-tools";
    this.cleanBtn = button("icon-btn text-icon-btn epub-clean", "Aa");
    this.markBtn = button("icon-btn epub-mark", ICON_BOOKMARK);
    const actions = document.createElement("div");
    actions.className = "toolbar-segment";
    actions.append(this.cleanBtn, this.markBtn);

    const pill = document.createElement("div");
    pill.className = "page-nav-pill epub-nav";
    this.prevBtn = button("page-nav-step", ICON_CHEVRON_LEFT);
    this.nextBtn = button("page-nav-step", ICON_CHEVRON_RIGHT);
    this.position = document.createElement("span");
    this.position.className = "page-nav-mid epub-position";
    const sep = () => { const s = document.createElement("span"); s.className = "page-nav-sep"; return s; };
    pill.append(this.prevBtn, sep(), this.position, sep(), this.nextBtn);
    this.tools.append(actions, pill);

    this.marksList = document.createElement("nav");
    this.marksList.className = "epub-toc-list epub-marks";
    this.tocList = document.createElement("nav");
    this.tocList.className = "epub-toc-list";
    this.marks.el.append(this.marksList);
    this.contents.el.append(this.tocList);
    this.panel.el.append(this.marks.el, this.contents.el);
    this.stage = document.createElement("div");
    this.stage.className = "epub-stage";
    this.sheet = document.createElement("div");
    this.sheet.className = "epub-sheet";
    this.frame.el.width = String(A4.width);
    this.frame.el.height = String(A4.height);
    this.ribbons = document.createElement("div");
    this.ribbons.className = "epub-ribbons";
    this.sheet.append(this.frame.el, this.ribbons);
    this.stage.append(this.sheet);
    this.frame.mount(this.panel.el, this.stage);

    this.prevBtn.addEventListener("click", () => this.turn(-1));
    this.nextBtn.addEventListener("click", () => this.turn(1));
    this.cleanBtn.addEventListener("click", () => void this.setClean(!this.clean));
    this.markBtn.addEventListener("click", () => this.toggleMark());
    this.tocList.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
      const entry = a ? this.paginated.toc[Number(a.dataset["index"])] : undefined;
      if (entry) this.goTo(entry.path, entry.fragment);
    });
    this.marksList.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      const row = target.closest<HTMLElement>("[data-mark]");
      if (!row) return;
      const page = Number(row.dataset["mark"]);
      if (target.closest(".epub-mark-remove")) {
        this.paginated.removeMarksOn(page);
        this.persistMarks();
      } else {
        this.goToPage(page);
      }
    });
    this.stage.addEventListener("wheel", (e) => this.frame.handleWheel(e), { passive: false });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => { if (this.book && this.zoomMode === "fit") this.applyScale(); }).observe(this.stage);
    }
    this.showClean();
    this.applyTranslations(null);
  }

  get isOpen(): boolean { return this.book !== null; }
  get current(): Book | null { return this.book; }
  get file(): string { return this.path; }
  get title(): string { return this.book?.info.title || this.path.split(/[\\/]/).pop() || ""; }
  get audioPages(): number | null { return this.hasText ? this.paginated.pageCount : null; }
  get layout(): PageLayout { return { columns: this.spread === "1" ? 1 : 2, scroll: "vertical", even: this.spread === "2-even" }; }

  get can(): ReadonlySet<ReaderTool> {
    const can = new Set<ReaderTool>(["zoom", "read-aloud", "search", "export-menu", "brightness", "pages", "info", "panel"]);
    if (this.exportsTo.has("pdf") || (this.exportsTo.has("audio") && this.hasText)) can.add("export");
    return can;
  }

  private get hasText(): boolean { return this.chapters.some((chapter) => !chapter.picture); }

  allowExport(to: BookExport): void {
    this.exportsTo.add(to);
    this.deps.toolsChanged();
  }

  spoken(): SpokenDocument | null {
    const onScreen = this.textOnScreen();
    return onScreen && { onScreen, read: (use) => use(onScreen), quiet: () => this.readAloud.quiet() };
  }

  private textOnScreen(): EpubSpeech | null {
    const doc = this.frame.document;
    if (!this.book || !doc || !this.paginated.isMounted) return null;
    return new EpubSpeech(doc, this.paginated, this.book.info.language || null, () => this.afterNavigation());
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.prevBtn.title = text(t, "ttEpubPrev", "Previous page (←)");
    this.nextBtn.title = text(t, "ttEpubNext", "Next page (→)");
    this.cleanBtn.title = text(t, "ttEpubClean", "Clean formatting");
    this.contents.label.textContent = text(t, "epubToc", "Contents");
    this.marks.label.textContent = text(t, "epubBookmarks", "Bookmarks");
    for (const b of [this.prevBtn, this.nextBtn, this.cleanBtn]) {
      b.setAttribute("aria-label", b.title);
    }
    this.frame.applyTranslations(t);
    this.showMarkState();
    this.renderMarks();
  }

  describe(panel: InfoRows, t: Translations, language: string): void {
    panel.showRows(t.infoTitle ?? "Document info", this.infoRows(t, language));
  }

  private infoRows(t: Translations | null, lang: string): [string, string | null][] {
    const info = this.book?.info;
    if (!info) return [];
    let language: string | null = info.language || null;
    try { if (language) language = new Intl.DisplayNames([lang], { type: "language" }).of(language) ?? language; } catch {}
    const ext = (this.path.split(".").pop() ?? "").toUpperCase();
    const count = this.paginated.pageCount;
    return [
      [text(t, "infoFileName", "File name"), this.path.split(/[\\/]/).pop() ?? null],
      [text(t, "infoKind", "Kind"), ext || null],
      [text(t, "infoDocTitle", "Title"), info.title || null],
      [text(t, "infoAuthor", "Author"), info.author || null],
      [text(t, "infoLanguage", "Language"), language],
      [text(t, "infoPages", "Pages"), count ? `${count} (A4)` : null],
    ];
  }

  async open(path: string, book: Book): Promise<void> {
    this.close();
    this.book = book;
    this.path = path;
    const isLast = this.frame.open();
    const chapters: Chapter[] = [];
    for (let i = 0; i < book.info.spine.length; i++) {
      try {
        chapters.push(await book.chapter(i, this.frame.urls));
      } catch {
        chapters.push({ path: book.info.spine[i]!, language: book.info.language, bodyClass: "", styles: [], body: document.createElement("body") });
      }
      if (!isLast()) return;
    }
    this.chapters = chapters;
    this.deps.toolsChanged();
    await this.render(decodePosition(load(POS_KEY + path)));
  }

  close(): void {
    if (!this.book) return;
    this.savePosition();
    this.frame.close();
  }

  private clear(): void {
    this.book = null;
    this.chapters = [];
    this.paginated.clear();
  }

  zoomStep(dir: 1 | -1): void {
    this.setZoom(stepZoom(this.scale, dir));
  }

  fitPage(): void {
    this.zoomMode = "fit";
    store(ZOOM_KEY, "fit");
    this.applyScale();
  }

  zoomWheel(px: number): void { this.setZoom(this.scale * wheelFactor(px)); }

  setZoom(scale: number): void {
    this.zoomMode = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    store(ZOOM_KEY, String(this.zoomMode));
    this.applyScale();
  }

  setColumns(n: number | null, even: boolean): void {
    this.setSpread(n === 1 ? "1" : even ? "2-even" : "2-odd");
  }

  private setSpread(spread: Spread): void {
    if (spread === this.spread) return;
    this.spread = spread;
    store(SPREAD_KEY, spread);
    this.syncFrameDimensions();
    this.paginated.relayout(spread);
    this.applyScale();
    this.afterNavigation();
  }

  toggleMark(): void {
    const toggled = this.paginated.toggleMark();
    if (!toggled) return;
    this.persistMarks();
    if (toggled.added) {
      this.deps.notify(fill(text(this.t, "msgEpubBookmarked", "Page {n} bookmarked."), { n: toggled.page + 1 }));
    } else {
      this.deps.notify(text(this.t, "msgEpubBookmarkRemoved", "Bookmark removed."));
    }
  }

  handleKey(e: KeyboardEvent): boolean { return this.frame.handleKey(e); }
  search(query: string): void { this.frame.search(query); }
  searchStep(dir: 1 | -1): void { this.frame.searchStep(dir); }

  private handleCtrlKey(key: string): boolean {
    if (key !== "b") return false;
    this.toggleMark();
    return true;
  }

  private handlePageKey(e: KeyboardEvent): boolean {
    const down = e.key === "ArrowDown";
    const up = e.key === "ArrowUp";
    if ((down || up) && this.scrollStage(down ? 40 : -40)) return true;
    if (["ArrowRight", "PageDown", "ArrowDown"].includes(e.key) || (e.key === " " && !e.shiftKey)) { this.turn(1); return true; }
    if (["ArrowLeft", "PageUp", "ArrowUp"].includes(e.key) || (e.key === " " && e.shiftKey)) { this.turn(-1); return true; }
    if (e.key === "Home") { this.goToPage(0); return true; }
    if (e.key === "End") { this.goToPage(this.paginated.pageCount - 1); return true; }
    return false;
  }

  private turn(dir: 1 | -1): void {
    this.paginated.turn(dir);
    this.afterNavigation();
  }

  private goToPage(page: number): void {
    this.paginated.showPage(page);
    this.afterNavigation();
  }

  private goTo(path: string, fragment: string): void {
    if (this.paginated.goTo(path, fragment)) this.afterNavigation();
  }

  private afterNavigation(): void {
    this.updateNav();
    this.schedulePositionSave();
  }

  private syncFrameDimensions(): void {
    const pages = this.spread === "1" ? 1 : 2;
    this.frame.el.width = String(A4.width * pages);
    this.frame.el.style.width = `${A4.width * pages}px`;
    this.frame.el.style.height = `${A4.height}px`;
    this.sheet.classList.toggle("two", pages === 2);
  }

  private async render(at: ReadingPosition | null): Promise<void> {
    const book = this.book;
    if (!book) return;
    this.readAloud.stop();
    const isLast = this.frame.begin();
    const d = await this.frame.load(isLast);
    if (!d) return;

    const marks = this.paginated.isMounted ? this.paginated.encodedMarks : this.readStoredMarks();
    this.syncFrameDimensions();
    this.paginated.populate(d, book.info, this.chapters, { spread: this.spread, clean: this.clean, marks });
    this.renderToc();

    await Promise.race([
      Promise.all([
        d.fonts?.ready,
        ...Array.from(d.images).map((img) =>
          img.complete ? null : new Promise((r) => { img.addEventListener("load", r, { once: true }); img.addEventListener("error", r, { once: true }); }),
        ),
      ]),
      new Promise((r) => setTimeout(r, 1500)),
    ]);
    if (!isLast()) return;
    this.paginated.relayout(this.spread, at);
    this.applyScale();
    this.afterNavigation();
    d.addEventListener("load", () => this.scheduleRemeasure(), true);
  }

  private scheduleRemeasure(): void {
    clearTimeout(this.remeasureTimer);
    this.remeasureTimer = window.setTimeout(() => {
      this.syncFrameDimensions();
      this.paginated.relayout(this.spread);
      this.applyScale();
      this.updateNav();
    }, 200);
  }

  private applyScale(): void {
    const pages = this.spread === "1" ? 1 : 2;
    this.scale = this.zoomMode === "fit"
      ? fitScale({ width: this.stage.clientWidth, height: this.stage.clientHeight }, pages)
      : this.zoomMode;
    const s = this.scale;
    this.frame.el.style.transform = `scale(${s})`;
    this.sheet.style.width = `${A4.width * pages * s}px`;
    this.sheet.style.height = `${A4.height * s}px`;
    this.deps.zoomChanged(s * 100);
    this.renderRibbons();
  }

  private async setClean(on: boolean): Promise<void> {
    const at = this.paginated.currentPosition;
    this.clean = on;
    store(CLEAN_KEY, on ? "1" : "0");
    this.showClean();
    if (this.book) await this.render(at);
  }

  private showClean(): void {
    this.cleanBtn.classList.toggle("active", this.clean);
    this.cleanBtn.setAttribute("aria-pressed", String(this.clean));
  }

  private onWheel(e: WheelEvent): void {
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

  private turnAtEdge(e: MouseEvent): void {
    const width = A4.width * (this.spread === "1" ? 1 : 2);
    const edge = A4.width * 0.3;
    if (e.clientX < edge) this.turn(-1);
    else if (e.clientX > width - edge) this.turn(1);
  }

  private showMatch(count: MatchCount): MatchCount {
    if (count.total > 0) this.afterNavigation();
    return count;
  }

  private renderToc(): void {
    this.tocList.replaceChildren();
    this.paginated.toc.forEach((entry, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "epub-toc-entry";
      b.dataset["index"] = String(i);
      b.style.setProperty("--depth", String(Math.min(entry.depth, 4)));
      const label = document.createElement("span");
      label.className = "epub-toc-label";
      label.textContent = entry.label;
      b.append(label);
      b.title = entry.label;
      this.tocList.append(b);
    });
    this.contents.el.hidden = this.paginated.toc.length === 0;
  }

  private updateNav(): void {
    this.position.textContent = this.paginated.pagesLabel;
    this.prevBtn.disabled = !this.paginated.canTurnPrev;
    this.nextBtn.disabled = !this.paginated.canTurnNext;
    const current = this.paginated.activeTocIndex;
    for (const el of Array.from(this.tocList.children) as HTMLElement[]) {
      const on = Number(el.dataset["index"]) === current;
      el.classList.toggle("current", on);
      if (on) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
      if (on && this.panel.open) el.scrollIntoView({ block: "nearest" });
    }
    this.showMarkState();
    this.renderRibbons();
    this.renderMarks();
  }

  private showMarkState(): void {
    const on = this.book !== null && this.paginated.isCurrentPageMarked;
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
    for (const { left, width, height } of this.paginated.ribbonOffsets(this.scale)) {
      const r = document.createElement("span");
      r.className = "epub-ribbon";
      r.style.left = `${left}px`;
      r.style.width = `${width}px`;
      r.style.height = `${height}px`;
      this.ribbons.append(r);
    }
  }

  private renderMarks(): void {
    const pages = [...this.paginated.markedPages].sort((a, b) => a - b);
    const visible = new Set(this.paginated.visiblePages);
    const entries = pages.map((page) => {
      const entry = this.paginated.toc[this.paginated.tocIndexAt(page)];
      return {
        id: page,
        label: entry?.label ?? fill(text(this.t, "epubPageN", "Page {n}"), { n: page + 1 }),
        pageText: String(page + 1),
        active: visible.has(page),
      };
    });
    renderBookmarkRows(
      this.marksList,
      this.marks.el,
      entries,
      text(this.t, "ttEpubBookmarkRemove", "Remove the bookmark (Ctrl+B)"),
    );
  }

  private readStoredMarks(): string[] {
    try {
      const raw = JSON.parse(load(MARKS_KEY + this.path) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.map(String) : [];
    } catch {
      return [];
    }
  }

  private persistMarks(): void {
    store(MARKS_KEY + this.path, JSON.stringify(this.paginated.encodedMarks));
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
    const at = this.paginated.currentPosition;
    if (at) store(POS_KEY + this.path, encodePosition(at));
  }
}
