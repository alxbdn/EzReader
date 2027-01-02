import type { BookReader, BookReaderDeps } from "./books";
import { ContentsTree } from "./contents-tree";
import { ResourceUrls, type Book, type TocEntry } from "./epub-book";
import { MAX_ZOOM, MIN_ZOOM, stepZoom } from "./epub-pages";
import type { Translations } from "./i18n";
import { ICON_CHECK, ICON_COPY, ICON_EXPORT, ICON_TOC } from "./icons";
import { SearchPill } from "./search-pill";
import { MATCH_CSS, TextMatches, type MatchCount } from "./text-matches";
import { isDarkTheme, ThemeSwitch, ZoomControl } from "./view-controls";
import { wheelFactor } from "./view-zoom";
import FONTS_CSS_URL from "./styles/fonts.css?url";

const ZOOM_KEY = "ezreader.web.zoom";
const TOC_KEY = "ezreader.web.toc";
const HEADING_REACH = 48;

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

function button(icon: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "icon-btn";
  b.innerHTML = icon;
  return b;
}

function storedZoom(): number {
  const n = Number(localStorage.getItem(ZOOM_KEY));
  return n >= MIN_ZOOM && n <= MAX_ZOOM ? n : 1;
}

export class WebPageReader implements BookReader {
  private book: Book | null = null;
  private path = "";
  private opened = 0;
  private scale = storedZoom();
  private urls = new ResourceUrls();
  private noResults = "No results";
  private copyLabel = "Copy text";
  private canConvert = false;
  private headings: (Element | null)[] = [];
  private picked: number | null = null;
  private picture: HTMLImageElement | null = null;

  private readonly zoom = new ZoomControl({
    wheel: (px) => this.setZoom(this.scale * wheelFactor(px)),
    set: (percent) => this.setZoom(percent / 100),
  }, { min: MIN_ZOOM, max: MAX_ZOOM });
  private readonly tocBtn = button(ICON_TOC);
  private readonly contents = new ContentsTree((entry) => this.goToEntry(entry));
  private readonly pdfBtn = button(ICON_EXPORT);
  private readonly theme: ThemeSwitch;
  private readonly search = new SearchPill();
  private readonly matches = new TextMatches((match) => this.reveal(match));
  private readonly frame = document.createElement("iframe");

  constructor(private readonly root: HTMLElement, private readonly deps: BookReaderDeps) {
    root.classList.add("epub-reader");
    root.hidden = true;
    this.theme = new ThemeSwitch((dark) => deps.themeToggled(dark));
    this.pdfBtn.hidden = true;

    this.tocBtn.classList.add("tb-square");

    const actions = document.createElement("div");
    actions.className = "toolbar-segment epub-actions";
    actions.append(this.pdfBtn);
    const left = document.createElement("div");
    left.className = "epub-bar-side";
    left.append(this.tocBtn, this.zoom.el, actions);
    const right = document.createElement("div");
    right.className = "epub-bar-side epub-bar-right";
    right.append(this.search.el, this.theme.el);
    const bar = document.createElement("div");
    bar.className = "epub-bar";
    bar.append(left, right);

    this.frame.className = "web-page-frame";
    this.frame.setAttribute("referrerpolicy", "no-referrer");
    const body = document.createElement("div");
    body.className = "epub-body";
    body.append(this.contents.el, this.frame);
    root.append(bar, body);
    this.setTocOpen(localStorage.getItem(TOC_KEY) !== "0");
    new MutationObserver(() => this.applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    this.tocBtn.addEventListener("click", () => {
      const open = this.contents.el.hidden === true;
      this.setTocOpen(open);
      localStorage.setItem(TOC_KEY, open ? "1" : "0");
    });
    this.pdfBtn.addEventListener("click", () => deps.convertRequested());
    this.search.onSearch((query) => this.showCount(query, this.matches.find(query, (m) => m.getBoundingClientRect().bottom > 0)));
    this.search.onStep((dir) => this.showCount(this.search.query, this.matches.step(dir)));
    this.zoom.show(this.scale * 100);
  }

  get isOpen(): boolean { return this.book !== null; }
  get current(): Book | null { return this.book; }
  get title(): string { return this.book?.info.title || this.path.split(/[\\/]/).pop() || ""; }

  setCanConvert(can: boolean): void {
    this.canConvert = can;
    this.showExport();
  }

  private showExport(): void { this.pdfBtn.hidden = !this.canConvert || this.book?.isText === true; }

  setConverting(busy: boolean): void { this.pdfBtn.disabled = busy; }

  applyTranslations(t: Translations): void {
    this.tocBtn.title = t.ttEpubToc ?? "Contents";
    this.contents.setTitle(t.epubToc ?? "Contents");
    this.pdfBtn.title = t.ttEpubToPdf ?? "Save as PDF…";
    for (const b of [this.tocBtn, this.pdfBtn]) b.setAttribute("aria-label", b.title);
    this.noResults = t.sbSearchNone ?? "No results";
    this.copyLabel = t.selCopyText ?? "Copy text";
    for (const b of Array.from(this.frame.contentDocument?.querySelectorAll<HTMLElement>(".ez-copy") ?? [])) this.nameCopyButton(b);
    this.zoom.applyTranslations(t);
    this.theme.applyTranslations(t);
    this.search.applyTranslations(t);
  }

  async open(path: string, book: Book): Promise<void> {
    const page = await book.chapter(0, this.urls);
    this.close();
    const opening = ++this.opened;
    this.book = book;
    this.path = path;
    this.root.hidden = false;
    this.showExport();
    this.showContents(book);
    this.frame.classList.toggle("follows-theme", book.followsTheme === true);
    this.frame.classList.toggle("shows-picture", page.picture === true);
    this.search.el.hidden = page.picture === true;
    this.deps.titleChanged(this.title);

    await new Promise<void>((resolve) => {
      this.frame.addEventListener("load", () => resolve(), { once: true });
      this.frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"></head><body></body></html><!--${opening}-->`;
    });
    const doc = this.frame.contentDocument;
    if (opening !== this.opened || !doc) return;

    const root = doc.importNode(page.body.ownerDocument.documentElement, true);
    const fonts = doc.createElement("link");
    fonts.rel = "stylesheet";
    fonts.href = /^https?:|^tauri:/.test(document.baseURI) ? new URL(FONTS_CSS_URL, document.baseURI).href : FONTS_CSS_URL;
    root.querySelector("head")?.append(fonts);
    for (const css of [...(page.styles.length > 0 ? page.styles : [UNSTYLED_CSS]), MATCH_CSS]) {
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
    this.setZoom(this.picture ? 1 : storedZoom());
    this.markCurrent();
    this.frame.contentWindow?.focus();
  }

  close(): void {
    if (!this.book) return;
    this.opened++;
    this.book = null;
    this.headings = [];
    this.picked = null;
    this.picture = null;
    this.search.close();
    this.matches.attach(null);
    this.frame.removeAttribute("srcdoc");
    this.frame.src = "about:blank";
    void this.urls.revokeAll();
    this.urls = new ResourceUrls();
    this.root.hidden = true;
    this.deps.titleChanged(null);
  }

  zoomStep(dir: 1 | -1): void { this.setZoom(stepZoom(this.scale, dir)); }

  fitPage(): void { this.setZoom(1); }

  handleKey(e: KeyboardEvent): boolean {
    const view = this.frame.contentWindow;
    if (!this.book || !view) return false;
    if (this.handleShortcut(e)) return true;
    if (e.ctrlKey || e.metaKey || e.altKey) return false;
    const key = e.key === " " ? (e.shiftKey ? "PageUp" : "PageDown") : e.key;
    const distance = SCROLL_KEYS[key];
    if (!distance) return false;
    this.picked = null;
    view.scrollBy(0, distance(view));
    return true;
  }

  private handleShortcut(e: KeyboardEvent): boolean {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
    switch (e.key.toLowerCase()) {
      case "+":
      case "=": this.zoomStep(1); return true;
      case "-":
      case "_": this.zoomStep(-1); return true;
      case "0": this.fitPage(); return true;
      case "f":
        if (!this.picture) this.search.open();
        return true;
      case "w":
        if (e.shiftKey) return false;
        this.deps.closeRequested();
        return true;
      default: return false;
    }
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
    doc.addEventListener("click", (e) => {
      const link = (e.target as Element | null)?.closest?.("a");
      if (!link) return;
      e.preventDefault();
      const external = link.getAttribute("data-ez-external");
      if (external) { this.deps.openUrl(external); return; }
      const target = link.getAttribute("data-ez-target");
      if (target) this.goTo(doc, target.slice(target.indexOf("#") + 1));
    });
    doc.addEventListener("keydown", (e) => {
      if (this.handleShortcut(e)) e.preventDefault();
      else if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || /^F\d/.test(e.key)) this.deps.forwardKey(e);
    });
    for (const type of ["pointerdown", "wheel", "keydown"]) doc.addEventListener(type, () => { this.picked = null; }, { passive: true });
    doc.addEventListener("scroll", () => this.markCurrent(), { passive: true });
    doc.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      this.setZoom(stepZoom(this.scale, e.deltaY < 0 ? 1 : -1), { x: e.clientX, y: e.clientY });
    }, { passive: false });
  }

  private goTo(doc: Document, fragment: string): void {
    (this.target(doc, fragment) ?? doc.documentElement).scrollIntoView();
  }

  private target(doc: Document, fragment: string): Element | null {
    return fragment ? doc.querySelector(`[id="${CSS.escape(fragment)}"], [name="${CSS.escape(fragment)}"]`) : null;
  }

  private goToEntry(entry: TocEntry): void {
    const doc = this.frame.contentDocument;
    if (!this.book || !doc) return;
    this.picked = this.book.info.toc.indexOf(entry);
    this.goTo(doc, entry.fragment);
    this.markCurrent();
  }

  private markCurrent(): void {
    const page = this.frame.contentDocument?.scrollingElement;
    if (!page || this.headings.length === 0) return;
    if (this.picked !== null) {
      this.contents.setCurrent(this.picked);
      return;
    }
    const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    const next = atEnd ? -1 : this.headings.findIndex((h) => h !== null && h.getBoundingClientRect().top > HEADING_REACH * this.scale);
    this.contents.setCurrent(next < 0 ? this.headings.length - 1 : Math.max(0, next - 1));
  }

  private showContents(book: Book): void {
    const { toc } = book.info;
    this.contents.show(toc);
    this.contents.el.classList.toggle("empty", toc.length === 0);
    this.tocBtn.hidden = toc.length === 0;
  }

  private setTocOpen(open: boolean): void {
    this.contents.el.hidden = !open;
    this.tocBtn.classList.toggle("active", open);
    this.tocBtn.setAttribute("aria-pressed", String(open));
  }

  private applyTheme(): void {
    const page = this.frame.contentDocument?.documentElement;
    if (this.book?.followsTheme && page) page.dataset["theme"] = isDarkTheme() ? "dark" : "light";
  }

  private setZoom(scale: number, at?: { x: number; y: number }): void {
    const before = this.picture?.getBoundingClientRect();
    this.scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    if (!this.picture) localStorage.setItem(ZOOM_KEY, String(this.scale));
    this.zoom.show(this.scale * 100);
    const style = this.frame.contentDocument?.documentElement.style;
    style?.setProperty("zoom", String(this.scale));
    style?.setProperty("--zoom", String(this.scale));
    if (before) this.keepInPlace(before, at);
  }

  private keepInPlace(before: DOMRect, at?: { x: number; y: number }): void {
    const view = this.frame.contentWindow;
    const after = this.picture?.getBoundingClientRect();
    if (!view || !after || before.width === 0 || before.height === 0) return;
    const { x, y } = at ?? { x: view.innerWidth / 2, y: view.innerHeight / 2 };
    view.scrollBy(
      after.left + ((x - before.left) * after.width) / before.width - x,
      after.top + ((y - before.top) * after.height) / before.height - y,
    );
  }

  private reveal(match: Range): void {
    const view = this.frame.contentWindow;
    if (!view) return;
    const at = match.getBoundingClientRect();
    const sideways = at.left < 0 || at.right > view.innerWidth ? at.left - view.innerWidth / 2 : 0;
    view.scrollBy(sideways, at.top - view.innerHeight / 2);
  }

  private showCount(query: string, { index, total }: MatchCount): void {
    if (!query) this.search.setStatus("");
    else if (total === 0) this.search.setStatus(this.noResults, true);
    else this.search.setStatus(`${index + 1} / ${total}`);
  }
}
