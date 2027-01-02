import type { BookReader, Place, SpokenReaderDeps } from "./books";
import { ContentsTree } from "./contents-tree";
import { ResourceUrls, type Book, type TocEntry } from "./epub-book";
import { fileNameOf } from "./file-paths";
import { MAX_ZOOM, MIN_ZOOM, stepZoom } from "./epub-pages";
import type { Translations } from "./i18n";
import { ICON_CHECK, ICON_COPY } from "./icons";
import { PageSpeech } from "./page-speech";
import { ReadAloudPlayer } from "./read-aloud-player";
import { ReaderPanel } from "./reader-panel";
import { READ_ALOUD_CSS } from "./spoken-marks";
import { MATCH_CSS, TextMatches, type MatchCount } from "./text-matches";
import { isDarkTheme } from "./view-controls";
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
  readonly panel = new ReaderPanel();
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
  private speech: PageSpeech | null = null;
  readonly readAloud: ReadAloudPlayer;

  private readonly contents = new ContentsTree((entry) => this.goToEntry(entry));
  private readonly matches = new TextMatches((match) => this.reveal(match));
  private readonly frame = document.createElement("iframe");

  constructor(private readonly root: HTMLElement, private readonly deps: SpokenReaderDeps) {
    root.classList.add("epub-reader");
    root.hidden = true;
    this.panel.el.append(this.contents.el);

    this.readAloud = new ReadAloudPlayer({
      host: deps.voiceHost,
      notify: (message, isError) => deps.notify(message, isError),
      source: () => this.openSpeech(),
      title: () => this.title,
      room: () => this.frame,
    });

    this.frame.className = "web-page-frame";
    this.frame.setAttribute("referrerpolicy", "no-referrer");
    const body = document.createElement("div");
    body.className = "epub-body";
    body.append(this.panel.el, this.frame, this.readAloud.el);
    root.append(body);
    new MutationObserver(() => this.applyTheme()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

    deps.search.onSearch((query) => {
      if (this.book) this.showCount(query, this.matches.find(query, (m) => m.getBoundingClientRect().bottom > 0));
    });
    deps.search.onStep((dir) => { if (this.book) this.showCount(deps.search.query, this.matches.step(dir)); });
  }

  get canBeHeard(): boolean { return this.book?.readsAloud === true; }
  get canSearch(): boolean { return this.picture === null; }
  get canExport(): boolean { return this.canConvert && this.book?.isText !== true; }
  get isOpen(): boolean { return this.book !== null; }
  get current(): Book | null { return this.book; }
  get file(): string { return this.path; }
  get place(): Place | null {
    const view = this.frame.contentWindow;
    return view && !this.picture ? { left: view.scrollX, top: view.scrollY } : null;
  }
  get title(): string { return (!this.book?.isText && this.book?.info.title) || fileNameOf(this.path) || this.path; }

  setCanConvert(can: boolean): void {
    this.canConvert = can;
    this.deps.toolsChanged();
  }

  applyTranslations(t: Translations): void {
    this.contents.setTitle(t.epubToc ?? "Contents");
    this.noResults = t.sbSearchNone ?? "No results";
    this.copyLabel = t.selCopyText ?? "Copy text";
    for (const b of Array.from(this.frame.contentDocument?.querySelectorAll<HTMLElement>(".ez-copy") ?? [])) this.nameCopyButton(b);
    this.readAloud.applyTranslations(t);
  }

  async open(path: string, book: Book, place: Place | null = null): Promise<void> {
    const page = await book.chapter(0, this.urls);
    this.close();
    const opening = ++this.opened;
    this.book = book;
    this.path = path;
    this.root.hidden = false;
    this.readAloud.offer(this.canBeHeard);
    this.contents.show(book.info.toc);
    this.frame.classList.toggle("follows-theme", book.followsTheme === true);
    this.frame.classList.toggle("shows-picture", page.picture === true);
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
    if (place && !this.picture) this.frame.contentWindow?.scrollTo(place.left, place.top);
    this.markCurrent();
    this.frame.contentWindow?.focus();
  }

  close(): void {
    if (!this.book) return;
    this.opened++;
    this.readAloud.stop();
    this.speech = null;
    this.book = null;
    this.headings = [];
    this.picked = null;
    this.picture = null;
    this.deps.search.close();
    this.matches.attach(null);
    this.frame.blur();
    this.frame.removeAttribute("srcdoc");
    this.frame.src = "about:blank";
    void this.urls.revokeAll();
    this.urls = new ResourceUrls();
    this.root.hidden = true;
    this.deps.titleChanged(null);
  }

  zoomStep(dir: 1 | -1): void { this.setZoom(stepZoom(this.scale, dir)); }

  fitPage(): void { this.setZoom(1); }

  zoomBy(factor: number): void { this.setZoom(this.scale * factor); }

  handleKey(e: KeyboardEvent): boolean {
    const view = this.frame.contentWindow;
    if (!this.book || !view) return false;
    if (this.readAloud.handleKey(e)) return true;
    if (e.key === " " && this.readAloud.holdsFocus) return false;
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
        if (!this.picture) this.deps.search.open();
        return true;
      case "w":
        if (e.shiftKey) return false;
        this.deps.closeRequested();
        return true;
      default: return false;
    }
  }

  private openSpeech(): PageSpeech | null {
    const { contentDocument: doc, contentWindow: view } = this.frame;
    this.speech = doc && view && this.canBeHeard ? new PageSpeech(doc, view, () => { this.picked = null; }) : null;
    return this.speech;
  }

  private readFromClick(e: MouseEvent): void {
    const selection = this.frame.contentWindow?.getSelection();
    if (!this.readAloud.active || (selection && !selection.isCollapsed) || (e.target as Element | null)?.closest?.(CONTROLS)) return;
    const sentence = this.speech?.at(e.clientX, e.clientY);
    if (sentence) this.readAloud.reading.readFrom(sentence);
  }

  private handleVoiceKey(e: KeyboardEvent): boolean {
    return !(e.key === " " && (e.target as Element | null)?.closest?.(CONTROLS)) && this.readAloud.handleKey(e);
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
      if (!link) {
        this.readFromClick(e);
        return;
      }
      e.preventDefault();
      const external = link.getAttribute("data-ez-external");
      if (external) { this.deps.openUrl(external); return; }
      const target = link.getAttribute("data-ez-target");
      if (target) this.goTo(doc, target.slice(target.indexOf("#") + 1));
    });
    doc.addEventListener("keydown", (e) => {
      if (this.handleVoiceKey(e) || this.handleShortcut(e)) e.preventDefault();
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

  private applyTheme(): void {
    const page = this.frame.contentDocument?.documentElement;
    if (this.book?.followsTheme && page) page.dataset["theme"] = isDarkTheme() ? "dark" : "light";
  }

  setZoom(scale: number, at?: { x: number; y: number }): void {
    const before = this.picture?.getBoundingClientRect();
    this.scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
    if (!this.picture) localStorage.setItem(ZOOM_KEY, String(this.scale));
    this.deps.zoomChanged(this.scale * 100);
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
    const { search } = this.deps;
    if (!query) search.setStatus("");
    else if (total === 0) search.setStatus(this.noResults, true);
    else search.setStatus(`${index + 1} / ${total}`);
  }
}
