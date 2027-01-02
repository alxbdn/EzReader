import type { SpokenReaderDeps } from "./books";
import { ResourceUrls } from "./epub-book";
import type { Translations } from "./i18n";
import type { Sentence, SpeechSource } from "./read-aloud";
import { ReadAloudPlayer } from "./read-aloud-player";
import type { MatchCount } from "./text-matches";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface FrameSpeech extends SpeechSource {
  at(x: number, y: number): Sentence | null;
}

export interface ReadingLayout {
  readonly controls: string;
  title(): string;
  room(): HTMLElement;
  speech(): FrameSpeech | null;
  canSearch(): boolean;
  find(query: string): MatchCount;
  step(dir: 1 | -1): MatchCount;
  zoomStep(dir: 1 | -1, at?: Point): void;
  fitPage(): void;
  goTo(path: string, fragment: string): void;
  handleKey(e: KeyboardEvent, inFrame: boolean): boolean;
  handleCtrlKey?(key: string): boolean;
  click?(e: MouseEvent): void;
  wheel?(e: WheelEvent): void;
  clear(): void;
}

function closest(e: Event, selector: string): Element | null {
  return (e.target as Element | null)?.closest?.(selector) ?? null;
}

export class ReadingFrame {
  readonly el = document.createElement("iframe");
  readonly readAloud: ReadAloudPlayer;
  urls = new ResourceUrls();
  private opened = false;
  private request = 0;
  private speech: FrameSpeech | null = null;
  private noResults = "No results";

  constructor(
    cls: string,
    private readonly root: HTMLElement,
    private readonly deps: SpokenReaderDeps,
    private readonly layout: ReadingLayout,
  ) {
    root.classList.add("epub-reader");
    root.hidden = true;
    this.el.className = cls;
    this.el.setAttribute("referrerpolicy", "no-referrer");
    this.readAloud = new ReadAloudPlayer({
      host: deps.voiceHost,
      notify: (message, isError) => deps.notify(message, isError),
      source: () => this.speech = layout.speech(),
      title: () => layout.title(),
      room: () => layout.room(),
    });
  }

  get document(): Document | null { return this.el.contentDocument; }
  get window(): Window | null { return this.el.contentWindow; }

  mount(panel: HTMLElement, pages: HTMLElement): void {
    const body = document.createElement("div");
    body.className = "epub-body";
    body.append(panel, pages, this.readAloud.el);
    this.root.append(body);
  }

  applyTranslations(t: Translations | null): void {
    this.noResults = t?.sbSearchNone ?? "No results";
    this.readAloud.applyTranslations(t);
  }

  open(): () => boolean {
    this.opened = true;
    this.root.hidden = false;
    this.deps.titleChanged(this.layout.title());
    return this.begin();
  }

  begin(): () => boolean {
    const request = ++this.request;
    return () => request === this.request;
  }

  async load(isLast: () => boolean): Promise<Document | null> {
    await new Promise<void>((resolve) => {
      this.el.addEventListener("load", () => resolve(), { once: true });
      this.el.srcdoc = `<!doctype html><html><head><meta charset="utf-8"></head><body></body></html><!--${this.request}-->`;
    });
    const doc = this.document;
    if (!isLast() || !doc) return null;
    this.listen(doc);
    return doc;
  }

  close(): void {
    if (!this.opened) return;
    this.readAloud.stop();
    this.speech = null;
    this.opened = false;
    this.request++;
    this.layout.clear();
    this.deps.search.close();
    this.el.blur();
    this.el.removeAttribute("srcdoc");
    this.el.src = "about:blank";
    void this.urls.revokeAll();
    this.urls = new ResourceUrls();
    this.root.hidden = true;
    this.deps.titleChanged(null);
  }

  search(query: string): void {
    if (this.opened) this.showCount(query, this.layout.find(query));
  }

  searchStep(dir: 1 | -1): void {
    if (!this.opened) return;
    const count = this.layout.step(dir);
    if (count.total > 0) this.showCount(this.deps.search.query, count);
  }

  handleKey(e: KeyboardEvent, inFrame = false): boolean {
    if (!this.opened) return false;
    const pressesControl = inFrame && e.key === " " && closest(e, this.layout.controls) !== null;
    if (!pressesControl && this.readAloud.handleKey(e)) return true;
    if (e.key === " " && this.readAloud.holdsFocus) return false;
    if (e.altKey) return false;
    if (e.ctrlKey || e.metaKey) return this.handleShortcut(e);
    return this.layout.handleKey(e, inFrame);
  }

  handleWheel(e: WheelEvent): void {
    if (!this.opened) return;
    if (!e.ctrlKey) {
      this.layout.wheel?.(e);
      return;
    }
    e.preventDefault();
    this.layout.zoomStep(e.deltaY < 0 ? 1 : -1, { x: e.clientX, y: e.clientY });
  }

  private handleShortcut(e: KeyboardEvent): boolean {
    const key = e.key.toLowerCase();
    switch (key) {
      case "+":
      case "=": this.layout.zoomStep(1); return true;
      case "-":
      case "_": this.layout.zoomStep(-1); return true;
      case "0": this.layout.fitPage(); return true;
      case "f":
        if (this.layout.canSearch()) this.deps.search.open();
        return true;
      case "w":
        if (e.shiftKey) return false;
        this.deps.closeRequested();
        return true;
      default: return this.layout.handleCtrlKey?.(key) ?? false;
    }
  }

  private listen(doc: Document): void {
    doc.addEventListener("click", (e) => this.onClick(e));
    doc.addEventListener("keydown", (e) => {
      if (this.handleKey(e, true)) e.preventDefault();
      else if (e.ctrlKey || e.metaKey || e.altKey || e.key === "Escape" || /^F\d/.test(e.key)) this.deps.forwardKey(e);
    });
    doc.addEventListener("wheel", (e) => this.handleWheel(e), { passive: false });
  }

  private onClick(e: MouseEvent): void {
    const link = closest(e, "a");
    if (link) {
      e.preventDefault();
      this.follow(link);
      return;
    }
    if (closest(e, this.layout.controls)) return;
    const selection = this.window?.getSelection();
    if (selection && !selection.isCollapsed) return;
    const sentence = this.readAloud.active ? this.speech?.at(e.clientX, e.clientY) : null;
    if (sentence) this.readAloud.reading.readFrom(sentence);
    else this.layout.click?.(e);
  }

  private follow(link: Element): void {
    const external = link.getAttribute("data-ez-external");
    if (external) {
      this.deps.openUrl(external);
      return;
    }
    const target = link.getAttribute("data-ez-target");
    if (!target) return;
    const hash = target.indexOf("#");
    this.layout.goTo(target.slice(0, hash), target.slice(hash + 1));
  }

  private showCount(query: string, { index, total }: MatchCount): void {
    const { search } = this.deps;
    if (!query) search.setStatus("");
    else if (total === 0) search.setStatus(this.noResults, true);
    else search.setStatus(`${index + 1} / ${total}`);
  }
}
