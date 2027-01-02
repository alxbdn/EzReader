import type { BookExport, BookReader, Place, SpokenReaderDeps } from "./books";
import { ContentsTree } from "./contents-tree";
import type { Book, TocEntry } from "./epub-book";
import { fileNameOf } from "./file-paths";
import { MAX_ZOOM, MIN_ZOOM, stepZoom } from "./epub-pages";
import type { Translations } from "./i18n";
import { ICON_CHECK, ICON_COPY } from "./icons";
import { PageSpeech } from "./page-speech";
import type { ReadAloudPlayer } from "./read-aloud-player";
import { ReaderPanel } from "./reader-panel";
import { ReadingFrame, type Point } from "./reading-frame";
import type { PageLayout } from "./screen-document";
import { READ_ALOUD_CSS } from "./spoken-marks";
import { MATCH_CSS, TextMatches } from "./text-matches";
import type { ReaderTool } from "./toolbar";
import { isDarkTheme } from "./view-controls";
import { wheelFactor } from "./view-zoom";
import FONTS_CSS_URL from "./styles/fonts.css?url";

const ZOOM_KEY = "ezreader.web.zoom";
const HEADING_REACH = 48;
const CONTROLS = "button, input, select, textarea, label, summary";

const UNSTYLED_CSS = `
body { box-sizing: border-box; max-width: 48rem; margin: 0 auto; padding: 2rem 1.5rem; font: 1rem/1.6 "Inter", system-ui, sans-serif; overflow-wrap: break-word; }
img, table { max-width: 100%; }
img { height: auto; }
`;

const SCROLL_KEYS: Record<string, (view: Window) => number> = {
  ArrowDown: () => 40,
  ArrowUp: () => -40,
  PageDown: (view) => view.innerHeight * 0.9,
  PageUp: (view) => -view.innerHeight * 0.9,
  Home: () => -Number.MAX_SAFE_INTEGER,
  End: () => Number.MAX_SAFE_INTEGER,
};

function storedZoom(): number {
  const n = Number(localStorage.getItem(ZOOM_KEY));
  return n >= MIN_ZOOM && n <= MAX_ZOOM ? n : 1;
}

export class WebPageReader implements BookReader {
  readonly kind = "page";
  readonly audioPages = null;
  readonly layout: PageLayout = { columns: 1, scroll: "vertical", even: false };
  readonly panel = new ReaderPanel();
  private book: Book | null = null;
  private path = "";
  private scale = storedZoom();
  private copyLabel = "Copy text";
  private canConvert = false;
  private headings: (Element | null)[] = [];
  private picked: number | null = null;
  private picture: HTMLImageElement | null = null;
  readonly readAloud: ReadAloudPlayer;

  private readonly contents = new ContentsTree((entry) => this.goToEntry(entry));
  private readonly matches = new TextMatches((match) => this.reveal(match));
  private readonly frame: ReadingFrame;

  constructor(root: HTMLElement, private readonly deps: SpokenReaderDeps) {
    this.panel.el.append(this.contents.el);
    this.frame = new ReadingFrame("web-page-frame", root, deps, {
      controls: CONTROLS,
      title: () => this.title,
      room: () => this.frame.el,
      speech: () => this.openSpeech(),
      canSearch: () => this.can.has("search"),
      find: (query) => this.matches.find(query, (m) => m.getBoundingClientRect().bottom > 0),
      step: (dir) => this.matches.step(dir),
      zoomStep: (dir, at) => this.zoomStep(dir, at),
      fitPage: () => this.fitPage(),
      goTo: (_path, fragment) => this.goTo(fragment),
      handleKey: (e, inFrame) => !inFrame && this.scroll(e),
      clear: () => this.clear(),
    });
    this.readAloud = this.frame.readAloud;
    this.frame.mount(this.panel.el, this.frame.el);
    new MutationObserver(() => this.applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  }

  get can(): ReadonlySet<ReaderTool> {
    const can = new Set<ReaderTool>(["zoom", "panel"]);
    if (this.canBeHeard) can.add("read-aloud");
    if (!this.picture) can.add("search");
    if (this.canConvert && this.book?.isText !== true) can.add("export");
    return can;
  }

  private get canBeHeard(): boolean { return this.book?.readsAloud === true; }
  get isOpen(): boolean { return this.book !== null; }
  get current(): Book | null { return this.book; }
  get file(): string { return this.path; }
  get place(): Place | null {
    const view = this.frame.window;
    return view && !this.picture ? { left: view.scrollX, top: view.scrollY } : null;
  }
  get title(): string { return (!this.book?.isText && this.book?.info.title) || fileNameOf(this.path) || this.path; }

  spoken(): null { return null; }

  allowExport(to: BookExport): void {
    if (to === "pdf") this.canConvert = true;
    this.deps.toolsChanged();
  }

  applyTranslations(t: Translations): void {
    this.contents.setTitle(t.epubToc ?? "Contents");
    this.copyLabel = t.selCopyText ?? "Copy text";
    for (const b of Array.from(this.frame.document?.querySelectorAll<HTMLElement>(".ez-copy") ?? [])) this.nameCopyButton(b);
    this.frame.applyTranslations(t);
  }

  async open(path: string, book: Book, place: Place | null = null): Promise<void> {
    const page = await book.chapter(0, this.frame.urls);
    this.close();
    this.book = book;
    this.path = path;
    this.readAloud.offer(this.canBeHeard);
    this.contents.show(book.info.toc);
    this.frame.el.classList.toggle("follows-theme", book.followsTheme === true);
    this.frame.el.classList.toggle("shows-picture", page.picture === true);

    const doc = await this.frame.load(this.frame.open());
    if (!doc) return;

    const root = doc.importNode(page.body.ownerDocument.documentElement, true);
    const fonts = doc.createElement("link");
    fonts.rel = "stylesheet";
    fonts.href = /^https?:|^tauri:/.test(document.baseURI) ? new URL(FONTS_CSS_URL, document.baseURI).href : FONTS_CSS_URL;
    root.querySelector("head")?.append(fonts);
    for (const css of [...(page.styles.length > 0 ? page.styles : [UNSTYLED_CSS]), MATCH_CSS, READ_ALOUD_CSS]) {
      const style = doc.createElement("style");
      style.textContent = css;
      root.querySelector("head")?.append(style);
    }
    for (const { name, value } of Array.from(root.attributes)) doc.documentElement.setAttribute(name, value);
    doc.documentElement.replaceChildren(...Array.from(root.childNodes));
    this.applyTheme();
    if (book.isText) this.addCopyButtons(doc);
    this.headings = book.info.toc.map((entry) => this.target(doc, entry.fragment));
    this.matches.attach(doc);
    this.listen(doc);
    this.picture = page.picture ? doc.querySelector("img") : null;
    if (this.picture) this.deps.toolsChanged();
    this.setZoom(this.picture ? 1 : storedZoom());
    if (place && !this.picture) this.frame.window?.scrollTo(place.left, place.top);
    this.markCurrent();
    this.frame.window?.focus();
  }

  close(): void { this.frame.close(); }

  private clear(): void {
    this.book = null;
    this.headings = [];
    this.picked = null;
    this.picture = null;
    this.matches.attach(null);
  }

  zoomStep(dir: 1 | -1, at?: Point): void { this.setZoom(stepZoom(this.scale, dir), at); }

  fitPage(): void { this.setZoom(1); }

  zoomWheel(px: number): void { this.setZoom(this.scale * wheelFactor(px)); }

  search(query: string): void { this.frame.search(query); }
  searchStep(dir: 1 | -1): void { this.frame.searchStep(dir); }

  handleKey(e: KeyboardEvent): boolean { return this.frame.handleKey(e); }

  private scroll(e: KeyboardEvent): boolean {
    const view = this.frame.window;
    const key = e.key === " " ? (e.shiftKey ? "PageUp" : "PageDown") : e.key;
    const distance = SCROLL_KEYS[key];
    if (!view || !distance) return false;
    this.picked = null;
    view.scrollBy(0, distance(view));
    return true;
  }

  private openSpeech(): PageSpeech | null {
    const { document: doc, window: view } = this.frame;
    return doc && view && this.canBeHeard ? new PageSpeech(doc, view, () => { this.picked = null; }) : null;
  }

  private addCopyButtons(doc: Document): void {
    for (const pre of Array.from(doc.querySelectorAll("pre"))) {
      const box = doc.createElement("div");
      box.className = "ez-code";
      const copy = doc.createElement("button");
      copy.type = "button";
      copy.className = "ez-copy";
      copy.innerHTML = ICON_COPY;
      this.nameCopyButton(copy);
      copy.addEventListener("click", () => void this.copyCode(pre, copy));
      pre.replaceWith(box);
      box.append(pre, copy);
    }
  }

  private nameCopyButton(copy: HTMLElement): void {
    copy.title = this.copyLabel;
    copy.setAttribute("aria-label", this.copyLabel);
  }

  private async copyCode(pre: HTMLElement, copy: HTMLElement): Promise<void> {
    try {
      await navigator.clipboard.writeText((pre.textContent ?? "").replace(/\n$/, ""));
    } catch {
      return;
    }
    copy.innerHTML = ICON_CHECK;
    copy.classList.add("done");
    setTimeout(() => {
      copy.innerHTML = ICON_COPY;
      copy.classList.remove("done");
    }, 1200);
  }

  private listen(doc: Document): void {
    for (const type of ["pointerdown", "wheel", "keydown"]) doc.addEventListener(type, () => { this.picked = null; }, { passive: true });
    doc.addEventListener("scroll", () => this.markCurrent(), { passive: true });
  }

  private goTo(fragment: string): void {
    const doc = this.frame.document;
    if (doc) (this.target(doc, fragment) ?? doc.documentElement).scrollIntoView();
  }

  private target(doc: Document, fragment: string): Element | null {
    return fragment ? doc.querySelector(`[id="${CSS.escape(fragment)}"], [name="${CSS.escape(fragment)}"]`) : null;
  }

  private goToEntry(entry: TocEntry): void {
    if (!this.book) return;
    this.picked = this.book.info.toc.indexOf(entry);
    this.goTo(entry.fragment);
    this.markCurrent();
  }

  private markCurrent(): void {
    const page = this.frame.document?.scrollingElement;
    if (!page || this.headings.length === 0) return;
    if (this.picked !== null) {
      this.contents.setCurrent(this.picked);
      return;
    }
    const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    const next = atEnd ? -1 : this.headings.findIndex((h) => h !== null && h.getBoundingClientRect().top > HEADING_REACH * this.scale);
    this.contents.setCurrent(next < 0 ? this.headings.length - 1 : Math.max(0, next - 1));
  }

  private applyTheme(): void {
    const page = this.frame.document?.documentElement;
    if (this.book?.followsTheme && page) page.dataset["theme"] = isDarkTheme() ? "dark" : "light";
  }

  setZoom(scale: number, at?: Point): void {
    const before = this.picture?.getBoundingClientRect();
    this.scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    if (!this.picture) localStorage.setItem(ZOOM_KEY, String(this.scale));
    this.deps.zoomChanged(this.scale * 100);
    const style = this.frame.document?.documentElement.style;
    style?.setProperty("zoom", String(this.scale));
    style?.setProperty("--zoom", String(this.scale));
    if (before) this.keepInPlace(before, at);
  }

  private keepInPlace(before: DOMRect, at?: Point): void {
    const view = this.frame.window;
    const after = this.picture?.getBoundingClientRect();
    if (!view || !after || before.width === 0 || before.height === 0) return;
    const { x, y } = at ?? { x: view.innerWidth / 2, y: view.innerHeight / 2 };
    view.scrollBy(
      after.left + ((x - before.left) * after.width) / before.width - x,
      after.top + ((y - before.top) * after.height) / before.height - y,
    );
  }

  private reveal(match: Range): void {
    const view = this.frame.window;
    if (!view) return;
    const at = match.getBoundingClientRect();
    const sideways = at.left < 0 || at.right > view.innerWidth ? at.left - view.innerWidth / 2 : 0;
    view.scrollBy(sideways, at.top - view.innerHeight / 2);
  }
}
