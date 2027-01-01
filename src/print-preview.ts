import { ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT } from "./icons";
import type { Translations } from "./i18n";
import { limitToPages } from "./page-field";
import { A4_SHEET, isCropped, paperLabel, partOnPaper, placePage, sheetOfPage, type Sheet } from "./print-layout";
import type { PrintSource } from "./print-source";

const STAGE_WIDTH = 232;
const STAGE_HEIGHT = 300;

export interface PreviewView {
  pages: number[];
  sheet: Sheet | "page";
  scalePercent: number | null;
}

export class PrintPreview {
  private readonly stage = document.createElement("div");
  private readonly paper = document.createElement("div");
  private readonly frame = document.createElement("div");
  private readonly prev = document.createElement("button");
  private readonly next = document.createElement("button");
  private readonly before = document.createElement("span");
  private readonly input = document.createElement("input");
  private readonly after = document.createElement("span");
  private readonly note = document.createElement("div");
  private canvas: HTMLCanvasElement | null = null;

  private source: PrintSource | null = null;
  private view: PreviewView = { pages: [], sheet: A4_SHEET, scalePercent: null };
  private page = 1;
  private drawing = false;
  private stale = false;
  private pageOf = "Page {n} of {total}";
  private cropped = "";

  constructor(host: HTMLElement) {
    this.stage.className = "print-preview-stage";
    this.paper.className = "print-preview-paper";
    this.frame.className = "print-preview-frame";
    this.frame.hidden = true;
    this.paper.append(this.frame);
    this.stage.append(this.paper);

    const pill = document.createElement("div");
    pill.className = "page-nav-pill print-preview-nav";
    for (const [step, icon, dir] of [[this.prev, ICON_CHEVRON_LEFT, -1], [this.next, ICON_CHEVRON_RIGHT, 1]] as const) {
      step.type = "button";
      step.className = "page-nav-step";
      step.innerHTML = icon;
      step.addEventListener("click", () => this.goTo(this.view.pages[this.view.pages.indexOf(this.page) + dir]));
    }
    this.input.id = "print-preview-page";
    this.input.className = "page-nav-input";
    this.input.inputMode = "numeric";
    this.input.autocomplete = "off";
    this.input.addEventListener("focus", () => this.input.select());
    limitToPages(this.input, () => this.source?.pageCount ?? 1);
    this.input.addEventListener("input", () => {
      this.input.value = this.input.value.replace(/[^0-9]/g, "").slice(0, 6);
    });
    this.input.addEventListener("keydown", (e) => { if (e.key === "Enter") this.input.blur(); });
    this.input.addEventListener("change", () => this.goTo(this.nearest(Number(this.input.value) || this.page)));
    this.after.className = "page-nav-total";
    const middle = document.createElement("label");
    middle.className = "page-nav-mid";
    middle.append(this.before, this.input, this.after);
    const separator = () => { const s = document.createElement("span"); s.className = "page-nav-sep"; return s; };
    pill.append(this.prev, separator(), middle, separator(), this.next);

    this.note.className = "print-preview-note";
    host.append(this.stage, pill, this.note);
  }

  applyTranslations(t: Translations): void {
    this.pageOf = t.printPageOf;
    this.cropped = t.printCropped;
    this.prev.title = t.ttPagePrev;
    this.next.title = t.ttPageNext;
    this.input.title = t.ttPageInput ?? "";
    this.showPosition();
  }

  open(source: PrintSource, page: number): void {
    this.close();
    this.source = source;
    this.page = page;
  }

  close(): void {
    this.source = null;
    this.canvas?.remove();
    this.canvas = null;
    this.frame.hidden = true;
    this.note.textContent = "";
  }

  update(view: PreviewView): void {
    this.view = view;
    this.goTo(this.nearest(this.page));
  }

  private nearest(page: number): number | undefined {
    return this.view.pages.find((p) => p >= page) ?? this.view.pages.at(-1);
  }

  private goTo(page: number | undefined): void {
    if (page !== undefined) this.page = page;
    this.showPosition();
    void this.redraw();
  }

  private showPosition(): void {
    const total = this.source?.pageCount ?? 1;
    const [before, after] = this.pageOf.replace("{total}", String(total)).split("{n}");
    this.before.textContent = before!.trim();
    this.after.textContent = after!.trim();
    this.input.value = String(this.page);
    this.input.style.width = `${String(total).length + 1}ch`;
    const at = this.view.pages.indexOf(this.page);
    this.prev.disabled = at <= 0;
    this.next.disabled = at >= this.view.pages.length - 1;
  }

  private async redraw(): Promise<void> {
    this.stale = true;
    if (this.drawing) return;
    this.drawing = true;
    try {
      while (this.stale && this.source) {
        this.stale = false;
        await this.draw(this.source).catch(() => this.showNothing());
      }
    } finally {
      this.drawing = false;
    }
  }

  private showNothing(): void {
    this.canvas?.remove();
    this.canvas = null;
  }

  private async draw(source: PrintSource): Promise<void> {
    const { page, view } = this;
    const size = await source.pageSize(page);
    const sheet = view.sheet === "page" ? sheetOfPage(size) : view.sheet;
    const placed = placePage(size, sheet, view.scalePercent);
    const part = partOnPaper(placed, sheet);
    const zoom = Math.min(STAGE_WIDTH / sheet.width, (this.stage.clientHeight || STAGE_HEIGHT) / sheet.height);
    const canvas = await source.draw(page, placed, part, zoom * Math.max(1, window.devicePixelRatio));
    if (this.source !== source) return;

    const px = (points: number) => `${points * zoom}px`;
    Object.assign(this.paper.style, { width: px(sheet.width), height: px(sheet.height) });
    Object.assign(canvas.style, { left: px(part.x), top: px(part.y), width: px(part.width), height: px(part.height) });
    this.canvas?.remove();
    this.canvas = canvas;
    this.paper.prepend(canvas);

    const cropped = isCropped(placed, sheet);
    this.frame.hidden = !cropped;
    this.frame.style.inset = [sheet.top, sheet.right, sheet.bottom, sheet.left].map(px).join(" ");
    this.note.textContent = cropped ? this.cropped : paperLabel(sheet);
    this.note.classList.toggle("cropped", cropped);
  }
}
