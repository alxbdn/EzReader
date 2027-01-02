import { ResourceUrls, type Book, type Chapter } from "./epub-book";
import type { BookReader, Place, SpokenReaderDeps } from "./books";
import type { Translations } from "./i18n";
import { ICON_BOOKMARK, ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT } from "./icons";
import { FoldingSection } from "./panel-section";
import { ReaderPanel } from "./reader-panel";
import { renderBookmarkRows } from "./bookmarks";
import { EpubSpeech } from "./epub-speech";
import { ReadAloudPlayer } from "./read-aloud-player";
import type { Spread } from "./view-controls";
import {
  A4, MAX_ZOOM, MIN_ZOOM, PaginatedBook, decodePosition, encodePosition, fitScale, parseSpread, parseZoom, stepZoom,
  type ReadingPosition, type Zoom,
} from "./epub-pages";

export interface EpubReaderDeps extends SpokenReaderDeps {
  spreadChanged(spread: Spread): void;
}

const ZOOM_KEY = "ezreader.epub.zoom";
const SPREAD_KEY = "ezreader.epub.spread";
const CLEAN_KEY = "ezreader.epub.clean";
const POS_KEY = "ezreader.epub.pos:";
const MARKS_KEY = "ezreader.epub.marks:";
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
  private urls = new ResourceUrls();
  private chapters: Chapter[] = [];
  private readonly paginated = new PaginatedBook();
  private zoomMode: Zoom = parseZoom(load(ZOOM_KEY));
  private scale = 1;
  private spread: Spread = parseSpread(load(SPREAD_KEY));
  private clean = load(CLEAN_KEY) === "1";
  private loadSeq = 0;
  private saveTimer = 0;
  private remeasureTimer = 0;
  private wheelDelta = 0;
  private wheelLock = 0;
  private t: Translations | null = null;
  private speech: EpubSpeech | null = null;
  private canConvert = false;
  private voices = false;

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
  private readonly frame: HTMLIFrameElement;

  constructor(private readonly root: HTMLElement, private readonly deps: EpubReaderDeps) {
    root.classList.add("epub-reader");
    root.hidden = true;

    this.tools.className = "book-tools";
    this.cleanBtn = button("icon-btn text-icon-btn epub-clean", "Aa");
    this.markBtn = button("icon-btn epub-mark", ICON_BOOKMARK);
    const actions = document.createElement("div");
    actions.className = "toolbar-segment";
    this.readAloud = new ReadAloudPlayer({
      host: this.deps.voiceHost,
      notify: (message, isError) => this.deps.notify(message, isError),
      source: () => this.openSpeech(),
      title: () => this.title,
      room: () => this.stage,
    });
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

    const body = document.createElement("div");
    body.className = "epub-body";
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
    this.frame = document.createElement("iframe");
    this.frame.className = "epub-frame";
    this.frame.setAttribute("referrerpolicy", "no-referrer");
    this.frame.width = String(A4.width);
    this.frame.height = String(A4.height);
    this.ribbons = document.createElement("div");
    this.ribbons.className = "epub-ribbons";
    this.sheet.append(this.frame, this.ribbons);
    this.stage.append(this.sheet);
    body.append(this.panel.el, this.stage, this.readAloud.el);
    root.append(body);

    this.prevBtn.addEventListener("click", () => this.turn(-1));
    this.nextBtn.addEventListener("click", () => this.turn(1));
    this.cleanBtn.addEventListener("click", () => void this.setClean(!this.clean));
    this.markBtn.addEventListener("click", () => this.toggleMark());
    this.tocList.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
      const entry = a ? this.paginated.toc[Number(a.dataset["index"])] : undefined;
      if (entry && this.paginated.goTo(entry.path, entry.fragment)) this.afterNavigation();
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
    this.stage.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
    deps.search.onSearch((q) => { if (this.book) this.runSearch(q); });
    deps.search.onStep((dir) => { if (this.book) this.stepMatch(dir); });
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
  get spreadState(): Spread { return this.spread; }
  get pageCount(): number { return this.paginated.pageCount; }

  get hasText(): boolean { return this.chapters.some((chapter) => !chapter.picture); }
  readonly canBeHeard = true;
  readonly canSearch = true;
  get canExport(): boolean { return this.canConvert || (this.voices && this.hasText); }

  setCanConvert(can: boolean): void {
    this.canConvert = can;
    this.deps.toolsChanged();
  }

  setVoices(available: boolean): void {
    this.voices = available;
    this.deps.toolsChanged();
  }

  textOnScreen(): EpubSpeech | null {
    const doc = this.frame.contentDocument;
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
    this.readAloud.applyTranslations(t);
    this.showMarkState();
    this.renderMarks();
  }

  infoRows(t: Translations | null, lang: string): [string, string | null][] {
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
    this.root.hidden = false;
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
    this.deps.toolsChanged();
    await this.render(decodePosition(load(POS_KEY + path)));
  }

  close(): void {
    if (!this.book) return;
    this.savePosition();
    this.readAloud.stop();
    this.book = null;
    this.loadSeq++;
    this.chapters = [];
    this.paginated.clear();
    this.deps.search.close();
    this.frame.removeAttribute("srcdoc");
    this.frame.src = "about:blank";
    void this.urls.revokeAll();
    this.urls = new ResourceUrls();
    this.root.hidden = true;
    this.deps.titleChanged(null);
  }

  zoomStep(dir: 1 | -1): void {
    this.setZoom(stepZoom(this.scale, dir));
  }

  fitPage(): void {
    this.zoomMode = "fit";
    store(ZOOM_KEY, "fit");
    this.applyScale();
  }

  zoomBy(factor: number): void { this.setZoom(this.scale * factor); }

  setZoom(scale: number): void {
    this.zoomMode = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    store(ZOOM_KEY, String(this.zoomMode));
    this.applyScale();
  }

  setSpread(spread: Spread): void {
    if (spread === this.spread) return;
    this.spread = spread;
    store(SPREAD_KEY, spread);
    this.deps.spreadChanged(spread);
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

  handleKey(e: KeyboardEvent): boolean {
    if (!this.book) return false;
    if (this.readAloud.handleKey(e)) return true;
    if (e.key === " " && this.readAloud.holdsFocus) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === "+" || k === "=") { this.zoomStep(1); return true; }
      if (k === "-" || k === "_") { this.zoomStep(-1); return true; }
      if (k === "0") { this.fitPage(); return true; }
      if (k === "f") { this.deps.search.open(); return true; }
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

  private afterNavigation(): void {
    this.updateNav();
    this.schedulePositionSave();
  }

  private syncFrameDimensions(): void {
    const pages = this.spread === "1" ? 1 : 2;
    this.frame.width = String(A4.width * pages);
    this.frame.style.width = `${A4.width * pages}px`;
    this.frame.style.height = `${A4.height}px`;
    this.sheet.classList.toggle("two", pages === 2);
  }

  private async render(at: ReadingPosition | null): Promise<void> {
    const book = this.book;
    if (!book) return;
    this.readAloud.stop();
    const seq = ++this.loadSeq;
    await new Promise<void>((resolve) => {
      this.frame.addEventListener("load", () => resolve(), { once: true });
      this.frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"></head><body></body></html><!--${seq}-->`;
    });
    const d = this.frame.contentDocument;
    if (seq !== this.loadSeq || !d) return;

    const marks = this.paginated.isMounted ? this.paginated.encodedMarks : this.readStoredMarks();
    this.syncFrameDimensions();
    this.paginated.populate(d, book.info, this.chapters, { spread: this.spread, clean: this.clean, marks });
    this.attachDocumentEvents(d);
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
    if (seq !== this.loadSeq) return;
    this.paginated.relayout(this.spread, at);
    this.applyScale();
    this.afterNavigation();
    d.addEventListener("load", () => this.scheduleRemeasure(), true);
  }

  private attachDocumentEvents(d: Document): void {
    d.addEventListener("click", (e) => this.onClick(e));
    d.addEventListener("keydown", (e) => {
      if (this.handleKey(e)) e.preventDefault();
      else if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || e.key.startsWith("F")) this.deps.forwardKey(e);
    });
    d.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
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
    this.frame.style.transform = `scale(${s})`;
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
      if (this.paginated.goTo(to.slice(0, hash), to.slice(hash + 1))) this.afterNavigation();
      return;
    }
    if (target?.closest?.("button, input, select, textarea, label")) return;
    const sel = this.frame.contentWindow?.getSelection();
    if (sel && !sel.isCollapsed) return;
    const sentence = this.readAloud.active ? this.speech?.at(e.clientX, e.clientY) : null;
    if (sentence) {
      this.readAloud.reading.readFrom(sentence);
      return;
    }
    const width = A4.width * (this.spread === "1" ? 1 : 2);
    const edge = A4.width * 0.3;
    if (e.clientX < edge) this.turn(-1);
    else if (e.clientX > width - edge) this.turn(1);
  }

  private openSpeech(): EpubSpeech | null {
    this.speech = this.textOnScreen();
    return this.speech;
  }

  private runSearch(query: string): void {
    if (!query) {
      this.paginated.search("");
      this.deps.search.setStatus("");
      return;
    }
    const { index, total } = this.paginated.search(query);
    if (total === 0) {
      this.deps.search.setStatus(text(this.t, "sbSearchNone", "No results"), true);
      return;
    }
    this.deps.search.setStatus(`${index + 1} / ${total}`);
    this.afterNavigation();
  }

  private stepMatch(dir: 1 | -1): void {
    const { index, total } = this.paginated.stepMatch(dir);
    if (total === 0) return;
    this.deps.search.setStatus(`${index + 1} / ${total}`);
    this.afterNavigation();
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
