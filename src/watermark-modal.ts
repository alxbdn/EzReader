import { Modal } from "./modal";
import { ICON_COPY, ICON_LOCK, ICON_WATERMARK } from "./icons";
import { limitToPages, pageExample } from "./page-field";
import { parsePageRange } from "./page-range";
import { newCopyCode, prepareWatermark, watermarkPhrase, WATERMARK_MAX_CHARS, type PreparedWatermark, type WatermarkOptions, type WatermarkSeed } from "./watermark";

export type WatermarkFormat = "pdf" | "jpeg";
export type WatermarkRequest = WatermarkOptions & { pages: number[]; format: WatermarkFormat; recipient: string | null };
type ConfirmHandler = (o: WatermarkRequest) => void;
export type PagePreview = (widthPx: number, page: number) => Promise<HTMLCanvasElement>;
export type SeedSource = (page: number, code: string | null) => Promise<WatermarkSeed>;
export type CodeSource = (recipient: string) => Promise<string>;
type PageChoice = "all" | "this" | "pick";

export function watermarkPages(choice: PageChoice, typed: string, current: number, total: number): number[] | null {
  if (choice === "all") return Array.from({ length: total }, (_, i) => i + 1);
  if (choice === "this") return [current];
  return typed.trim() ? parsePageRange(typed, total) : null;
}

const PREVIEW_CSS_WIDTH = 226;
const LOUPE_ZOOM = 4;
const LOUPE_RADIUS = 95;
const LOUPE_SHARPNESS = 2;
const LOUPE_MAX_WIDTH = 2600;
const TYPING_PAUSE_MS = 120;
const LOUPE_PAUSE_MS = 200;

interface Prepared { key: string; prep: PreparedWatermark | null }

export class WatermarkModal extends Modal {
  private handlers: ConfirmHandler[] = [];
  private identifyHandlers: (() => void)[] = [];
  private textInput: HTMLInputElement;
  private counter: HTMLElement;
  private opacity: HTMLInputElement;
  private opacityVal: HTMLElement;
  private dateBox: HTMLInputElement;
  private dateHint: HTMLElement;
  private codeBox: HTMLInputElement;
  private codeChip: HTMLElement;
  private codeLine: HTMLElement;
  private recipient: HTMLInputElement;
  private identifyBtn: HTMLButtonElement;
  private view: HTMLCanvasElement;
  private loupe: HTMLElement;
  private loupeCanvas: HTMLCanvasElement;
  private caption: HTMLElement;
  private progress: HTMLElement;
  private pageField: HTMLElement;
  private pageBtns = new Map<PageChoice, HTMLButtonElement>();
  private pageInput: HTMLInputElement;
  private choice: PageChoice = "all";
  private format: WatermarkFormat = "pdf";
  private formatBtns = new Map<WatermarkFormat, HTMLButtonElement>();
  private current = 1;
  private total = 1;
  private shownPage = 0;

  private date = "";
  private code = "";
  private ownCode = "";
  private coding = false;
  private base: HTMLCanvasElement | null = null;
  private big: HTMLCanvasElement | null = null;
  private bigPending: Promise<void> | null = null;
  private preview: PagePreview | null = null;
  private seeds: SeedSource | null = null;
  private codes: CodeSource | null = null;
  private seedCache = new Map<string, WatermarkSeed | null>();
  private prepared: Prepared | null = null;
  private bigPrepared: Prepared | null = null;
  private prepareTimer: ReturnType<typeof setTimeout> | undefined;
  private bigTimer: ReturnType<typeof setTimeout> | undefined;
  private hovering = false;
  private frame = 0;
  private running = false;

  constructor() {
    super("watermark-box", "wmTitle", "Add a watermark", "wmOk", "Add and export", ICON_WATERMARK);

    const layout = this.el("div", "wm-layout");
    const form = this.el("div", "settings-grid wm-form");

    this.textInput = this.el("input", "ez-input wm-text");
    this.textInput.maxLength = WATERMARK_MAX_CHARS;
    this.textInput.spellcheck = false;
    this.textInput.addEventListener("input", () => this.changed());
    this.counter = this.el("span", "wm-count");
    const textCard = this.settingCard("label", "settings-card-wide");
    textCard.append(this.row(this.el("span", "settings-label", "wmText", "Watermark text"), this.counter), this.textInput);

    this.pageField = this.settingCard("div", "settings-card-wide");
    const pageSeg = this.el("div", "toolbar-segment opt-seg wm-pages");
    for (const c of ["all", "this", "pick"] as PageChoice[]) {
      const b = this.el("button", "opt-btn");
      b.type = "button";
      b.dataset["pages"] = c;
      b.addEventListener("click", () => {
        this.choice = c;
        this.changed();
        if (c === "pick") this.pageInput.focus();
      });
      this.pageBtns.set(c, b);
      pageSeg.append(b);
    }
    this.pageInput = this.el("input", "ez-input wm-page-input");
    limitToPages(this.pageInput, () => this.total);
    this.pageInput.addEventListener("input", () => this.changed());
    this.pageField.append(this.el("span", "settings-label", "wmPages", "Pages"), pageSeg, this.pageInput);

    const opacityCard = this.settingCard("label");
    this.opacityVal = this.el("span", "settings-val");
    this.opacity = this.el("input", "settings-range wm-range");
    this.opacity.type = "range";
    this.opacity.min = "10";
    this.opacity.max = "100";
    this.opacity.step = "5";
    this.opacity.value = "20";
    this.opacity.addEventListener("input", () => this.changed());
    opacityCard.append(this.row(this.el("span", "settings-label", "wmOpacity", "Opacity"), this.opacityVal), this.opacity);

    const formatCard = this.settingCard("div");
    const formatSeg = this.el("div", "toolbar-segment opt-seg wm-format");
    for (const [f, label] of [["pdf", "PDF"], ["jpeg", "JPEG"]] as [WatermarkFormat, string][]) {
      const b = this.el("button", "opt-btn");
      b.type = "button";
      b.dataset["format"] = f;
      b.textContent = label;
      b.addEventListener("click", () => {
        this.format = f;
        this.changed();
      });
      this.formatBtns.set(f, b);
      formatSeg.append(b);
    }
    formatCard.append(this.row(this.el("span", "settings-label", "expFormat", "Format")), formatSeg);

    const dateCard = this.settingCard("label", "settings-card-wide settings-card-row");
    this.dateBox = this.toggle();
    this.dateHint = this.el("span", "settings-hint");
    const dateText = this.el("span", "settings-card-text");
    dateText.append(this.el("span", "settings-label", "wmDate", "Today's date"), this.dateHint);
    dateCard.append(dateText, this.dateBox);

    const codeCard = this.settingCard("div", "settings-card-wide");
    this.codeBox = this.toggle();
    const codeText = this.el("span", "settings-card-text");
    codeText.append(
      this.el("span", "settings-label", "wmCode", "Unique code"),
      this.el("span", "settings-hint", "wmCodeHint", "Type the recipient: they always get the same code. Their name or address does not appear on the document."),
    );
    const codeRow = this.el("label", "wm-row");
    codeRow.append(codeText, this.codeBox);
    this.codeLine = this.el("div", "wm-code-line");
    this.recipient = this.el("input", "ez-input wm-recipient");
    this.recipient.spellcheck = false;
    this.recipient.autocomplete = "off";
    this.title(this.recipient, "wmRecipient", "Name or email address");
    this.recipient.addEventListener("input", () => { void this.followRecipient(); });
    this.codeChip = this.el("span", "wm-code");
    const copyBtn = this.el("button", "icon-btn");
    copyBtn.type = "button";
    copyBtn.innerHTML = ICON_COPY;
    this.title(copyBtn, "wmCopyCode", "Copy the code");
    copyBtn.addEventListener("click", () => { void navigator.clipboard?.writeText(this.code); });
    this.codeLine.append(this.recipient, this.codeChip, copyBtn);
    codeCard.append(codeRow, this.codeLine);

    form.append(textCard, this.pageField, opacityCard, formatCard, dateCard, codeCard);

    const note = this.el("div", "wm-note");
    const lock = this.el("span");
    lock.innerHTML = ICON_LOCK;
    note.append(lock, this.el("span", "", "wmNote", "The watermark is burned into the pages, like a redaction: it can't be removed. The pages become pictures, so their text can no longer be selected."));

    this.progress = this.el("span", "wm-hint wm-progress");
    this.progress.hidden = true;

    const pane = this.el("div", "wm-preview");
    const stage = this.el("div", "wm-stage");
    this.view = this.el("canvas", "wm-page");
    this.loupe = this.el("div", "wm-loupe");
    this.loupeCanvas = this.el("canvas");
    this.loupe.append(this.loupeCanvas);
    stage.append(this.view, this.loupe);
    this.caption = this.el("span", "wm-hint", "wmHover", "Hover over the preview to zoom in");
    pane.append(stage, this.caption);
    stage.addEventListener("mousemove", (e) => this.moveLoupe(e));
    stage.addEventListener("mouseleave", () => {
      this.hovering = false;
      this.loupe.classList.remove("on");
    });
    const side = this.el("div", "wm-side");
    side.append(pane, note);

    this.identifyBtn = this.el("button", "btn wm-identify", "wmIdentify", "Identify this copy");
    this.identifyBtn.type = "button";
    this.identifyBtn.addEventListener("click", () => {
      if (this.running) return;
      this.close();
      this.identifyHandlers.forEach((h) => h());
    });
    this.footer.prepend(this.identifyBtn, this.progress);

    layout.append(form, side);
    this.body.append(layout);

    this.okBtn.addEventListener("click", () => {
      if (this.okBtn.disabled) return;
      const o = this.options();
      this.handlers.forEach((h) => h(o));
    });
  }

  onConfirm(h: ConfirmHandler): void { this.handlers.push(h); }
  onIdentify(h: () => void): void { this.identifyHandlers.push(h); }

  private settingCard(tag: "div" | "label", cls = ""): HTMLElement {
    return this.el(tag, `settings-card ${cls}`.trim());
  }

  private row(...parts: HTMLElement[]): HTMLElement {
    const row = this.el("span", "wm-row");
    row.append(...parts);
    return row;
  }

  private toggle(): HTMLInputElement {
    const box = this.el("input", "settings-switch");
    box.type = "checkbox";
    box.checked = true;
    box.addEventListener("change", () => this.changed());
    return box;
  }

  private async followRecipient(): Promise<void> {
    const typed = this.recipient.value;
    const codes = this.codes;
    if (!typed.trim() || !codes) {
      this.code = this.ownCode;
      this.coding = false;
      this.changed();
      return;
    }
    this.coding = true;
    this.changed();
    const code = await codes(typed);
    if (this.recipient.value !== typed || this.codes !== codes) return;
    this.code = code;
    this.coding = false;
    this.changed();
  }

  open(preview: PagePreview, today: string, pages: { current: number; total: number } = { current: 1, total: 1 }, seeds: SeedSource | null = null, codes: CodeSource | null = null): void {
    this.preview = preview;
    this.seeds = seeds;
    this.codes = codes;
    this.coding = false;
    this.recipient.value = "";
    this.seedCache.clear();
    this.prepared = this.bigPrepared = null;
    this.hovering = false;
    this.current = pages.current;
    this.total = pages.total;
    this.choice = "all";
    this.pageInput.value = "";
    this.pageInput.placeholder = pageExample(this.total);
    this.shownPage = 0;
    this.date = today;
    this.code = this.ownCode = newCopyCode();
    this.base = this.big = null;
    delete this.view.dataset["ready"];
    this.bigPending = null;
    this.running = false;
    this.progress.hidden = true;
    this.show();
    this.changed();
    this.textInput.focus();
    this.textInput.select();
    this.loadPreview();
  }

  pages(): number[] | null {
    return watermarkPages(this.choice, this.pageInput.value, this.current, this.total);
  }

  options(): WatermarkRequest {
    return {
      pages: this.pages() ?? [],
      format: this.format,
      text: this.textInput.value,
      date: this.dateBox.checked ? this.date : null,
      code: this.codeBox.checked ? this.code : null,
      recipient: this.codeBox.checked ? this.recipient.value.trim() || null : null,
      opacity: Number(this.opacity.value) / 100,
    };
  }

  startRunning(): void {
    this.running = true;
    this.box.classList.add("running");
    this.okBtn.disabled = this.identifyBtn.disabled = true;
    this.progress.hidden = false;
    this.setProgress(0, 0);
  }

  setProgress(done: number, total: number): void {
    this.progress.textContent = total
      ? this.tr("wmProgress", "Adding the watermark… {done}/{total}").replace("{done}", String(done)).replace("{total}", String(total))
      : this.tr("wmPreparing", "Preparing the pages…");
  }

  finishRunning(): void {
    this.running = false;
    this.box.classList.remove("running");
    this.identifyBtn.disabled = false;
    this.changed();
    this.progress.hidden = true;
  }

  override close(): void {
    if (this.running) return;
    this.preview = null;
    this.seeds = null;
    this.codes = null;
    this.prepared = this.bigPrepared = null;
    clearTimeout(this.prepareTimer);
    clearTimeout(this.bigTimer);
    super.close();
  }

  private loadPreview(): void {
    const preview = this.preview;
    const page = this.pages()?.[0] ?? this.current;
    if (!preview || page === this.shownPage) return;
    this.shownPage = page;
    this.big = null;
    this.bigPending = null;
    this.prepared = this.bigPrepared = null;
    const dpr = window.devicePixelRatio || 1;
    void preview(Math.round(PREVIEW_CSS_WIDTH * dpr), page).then((c) => {
      if (this.preview !== preview || this.shownPage !== page) return;
      this.base = c;
      this.redraw();
    }).catch((e) => console.error("watermark preview", e));
  }

  protected override refresh(): void {
    const pick = this.tr("wmPagesPick", "Choose");
    this.pageBtns.get("all")!.textContent = this.tr("wmPagesAll", "All ({n})").replace("{n}", String(this.total));
    this.pageBtns.get("this")!.textContent = this.tr("wmPagesThis", "This one ({n})").replace("{n}", String(this.current));
    this.pageBtns.get("pick")!.textContent = pick;
    this.dateHint.textContent = this.tr("wmDateHint", "Adds {date} to the text.").replace("{date}", this.date);
    this.textInput.placeholder = this.tr("wmExample", "Bank {year}").replace("{year}", String(new Date().getFullYear()));
    this.recipient.placeholder = this.recipient.title;
    this.redraw();
  }

  private changed(): void {
    this.counter.textContent = `${this.textInput.value.length}/${WATERMARK_MAX_CHARS}`;
    this.opacityVal.textContent = `${this.opacity.value} %`;
    this.codeChip.textContent = this.code;
    this.codeLine.hidden = !this.codeBox.checked;
    const pages = this.pages();
    for (const [c, b] of this.pageBtns) b.classList.toggle("active", c === this.choice);
    for (const [f, b] of this.formatBtns) b.classList.toggle("active", f === this.format);
    this.pageInput.hidden = this.choice !== "pick";
    this.pageInput.classList.toggle("invalid", this.choice === "pick" && this.pageInput.value.trim() !== "" && !pages);
    this.pageField.hidden = this.total < 2;
    this.okBtn.disabled = this.running || this.coding || !this.textInput.value.trim() || !pages;
    if (pages && pages[0] !== this.shownPage && this.preview) this.loadPreview();
    this.refresh();
  }

  private seedKey(): string {
    return `${this.shownPage}\u0000${this.codeBox.checked ? this.code : ""}`;
  }

  private layoutKey(): string {
    return `${this.seedKey()}\u0000${watermarkPhrase(this.options())}`;
  }

  private currentSeed(): WatermarkSeed | null {
    const key = this.seedKey();
    if (this.seedCache.has(key)) return this.seedCache.get(key) ?? null;
    const seeds = this.seeds;
    if (!seeds || !this.shownPage) return null;
    this.seedCache.set(key, null);
    seeds(this.shownPage, this.codeBox.checked ? this.code : null).then((seed) => {
      if (this.seeds !== seeds) return;
      this.seedCache.set(key, seed);
      this.redraw();
    }).catch((e) => console.error("watermark seed", e));
    return null;
  }

  private prepare(base: HTMLCanvasElement, key: string, seed: WatermarkSeed): Prepared {
    const o = this.options();
    return { key, prep: prepareWatermark(base.getContext("2d", { willReadFrequently: true })!, o, seed) };
  }

  private redraw(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      const base = this.base;
      if (!base) return;
      const seed = this.currentSeed();
      const key = this.layoutKey();
      if (seed && this.prepared?.key !== key) {
        clearTimeout(this.prepareTimer);
        this.prepareTimer = setTimeout(() => {
          if (this.base !== base || this.layoutKey() !== key) return;
          this.prepared = this.prepare(base, key, seed);
          this.redraw();
        }, this.prepared ? TYPING_PAUSE_MS : 0);
      }
      paint(this.view, base, this.prepared, this.options().opacity);
      this.view.dataset["ready"] = "true";
      this.view.style.width = `${PREVIEW_CSS_WIDTH}px`;
      const big = this.big;
      if (!this.hovering) return;
      if (big && this.bigPrepared?.key === key) paint(this.loupeCanvas, big, this.bigPrepared, this.options().opacity);
      else paint(this.loupeCanvas, this.view, null, 0);
      if (big && seed && this.hovering && this.bigPrepared?.key !== key) {
        clearTimeout(this.bigTimer);
        this.bigTimer = setTimeout(() => {
          if (this.big !== big || this.layoutKey() !== key || !this.hovering) return;
          this.bigPrepared = this.prepare(big, key, seed);
          this.redraw();
        }, LOUPE_PAUSE_MS);
      }
    });
  }

  private moveLoupe(e: MouseEvent): void {
    if (!this.base || !this.preview) return;
    if (!this.hovering) {
      this.hovering = true;
      this.redraw();
    }
    if (!this.big) {
      const preview = this.preview;
      const page = this.shownPage;
      this.bigPending ??= preview(loupeWidth(this.base.width), page).then((c) => {
        if (this.preview !== preview || this.shownPage !== page) return;
        this.big = c;
        this.redraw();
      }).catch(() => {});
    }
    const r = this.view.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const inside = x >= 0 && y >= 0 && x <= r.width && y <= r.height;
    this.loupe.classList.toggle("on", inside);
    this.caption.textContent = inside
      ? this.tr("wmLoupe", "Magnifier × 4 · move the mouse")
      : this.tr("wmHover", "Hover over the preview to zoom in");
    if (!inside) return;
    const d = LOUPE_RADIUS * 2;
    this.loupe.style.left = `${this.view.offsetLeft + x - LOUPE_RADIUS}px`;
    this.loupe.style.top = `${this.view.offsetTop + y - LOUPE_RADIUS}px`;
    const k = (r.width * LOUPE_ZOOM) / r.width;
    this.loupeCanvas.style.width = `${r.width * k}px`;
    this.loupeCanvas.style.height = `${r.height * k}px`;
    this.loupeCanvas.style.transform = `translate(${-(x * k - d / 2)}px, ${-(y * k - d / 2)}px)`;
  }
}

export function loupeWidth(baseWidth: number): number {
  return Math.round(Math.min(LOUPE_MAX_WIDTH, Math.max(baseWidth * LOUPE_ZOOM, 1000) * LOUPE_SHARPNESS));
}

function paint(target: HTMLCanvasElement, base: HTMLCanvasElement, prepared: Prepared | null, opacity: number): void {
  if (target.width !== base.width || target.height !== base.height) {
    target.width = base.width;
    target.height = base.height;
  }
  const ctx = target.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(base, 0, 0);
  const prep = prepared?.prep;
  if (prep && prep.width === base.width && prep.height === base.height) prep.apply(ctx, opacity);
}
