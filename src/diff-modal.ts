import { convertFileSrc } from "@tauri-apps/api/core";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import type { Translations } from "./i18n";
import { ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT, ICON_CLOSE } from "./icons";
import { computePageDiffSummary, computeVisualDiff, type PageDiffSummary } from "./pdf-diff";
import { SAFE_PDF } from "./pdf-options";
import { pdfjsLib } from "./pdfjs";

type DiffMode = "overlay" | "side" | "text";
type Key = keyof Translations;

export interface DiffRequest {
  leftPath: string;
  leftTitle: string;
  leftPassword?: string | null;
  rightPath: string;
  rightTitle: string;
  rightPassword?: string | null;
}

export class DiffModal {
  readonly backdrop: HTMLElement;
  private box: HTMLElement;
  private titleEl: HTMLElement;
  private summaryEl: HTMLElement;
  private modeBtns = new Map<DiffMode, HTMLButtonElement>();
  private prevBtn: HTMLButtonElement;
  private nextBtn: HTMLButtonElement;
  private pageSelect: HTMLSelectElement;
  private stage: HTMLElement;
  private legendEl: HTMLElement;

  private mode: DiffMode = "overlay";
  private page = 1;
  private totalPages = 1;
  private summaries: PageDiffSummary[] = [];
  private leftDoc: PDFDocumentProxy | null = null;
  private rightDoc: PDFDocumentProxy | null = null;
  private leftTitle = "";
  private rightTitle = "";
  private renderToken = 0;
  private t: Translations = {} as Translations;
  private texts: [HTMLElement, Key, string][] = [];
  private onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); this.close(); }
  };

  constructor() {
    this.backdrop = document.createElement("div");
    this.backdrop.className = "modal-backdrop hidden";
    this.box = document.createElement("div");
    this.box.className = "modal-box ez-modal diff-modal-box";
    this.box.setAttribute("role", "dialog");
    this.box.setAttribute("aria-modal", "true");

    const header = document.createElement("div");
    header.className = "diff-header";
    this.titleEl = document.createElement("span");
    this.titleEl.className = "diff-title";
    this.summaryEl = document.createElement("span");
    this.summaryEl.className = "diff-summary";

    const seg = document.createElement("div");
    seg.className = "toolbar-segment diff-seg";
    for (const [m, key, fb] of [
      ["overlay", "diffModeOverlay", "Visual overlay"],
      ["side", "diffModeSide", "Side by side"],
      ["text", "diffModeText", "Text diff"],
    ] as [DiffMode, Key, string][]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tool-btn";
      b.dataset["diffMode"] = m;
      this.text(b, key, fb);
      b.addEventListener("click", () => {
        this.mode = m;
        this.syncHeader();
        void this.renderCurrentPage();
      });
      this.modeBtns.set(m, b);
      seg.append(b);
    }

    const nav = document.createElement("div");
    nav.className = "diff-nav";
    this.prevBtn = document.createElement("button");
    this.prevBtn.type = "button";
    this.prevBtn.className = "btn diff-nav-btn";
    this.prevBtn.innerHTML = ICON_CHEVRON_LEFT;
    this.prevBtn.addEventListener("click", () => this.jumpChange(-1));

    this.pageSelect = document.createElement("select");
    this.pageSelect.className = "ez-input diff-page-select";
    this.pageSelect.addEventListener("change", () => {
      this.page = Number(this.pageSelect.value) || 1;
      void this.renderCurrentPage();
    });

    this.nextBtn = document.createElement("button");
    this.nextBtn.type = "button";
    this.nextBtn.className = "btn diff-nav-btn";
    this.nextBtn.innerHTML = ICON_CHEVRON_RIGHT;
    this.nextBtn.addEventListener("click", () => this.jumpChange(1));
    nav.append(this.prevBtn, this.pageSelect, this.nextBtn);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-btn";
    closeBtn.innerHTML = ICON_CLOSE;
    closeBtn.addEventListener("click", () => this.close());

    header.append(this.titleEl, this.summaryEl, seg, nav, closeBtn);

    this.legendEl = document.createElement("div");
    this.legendEl.className = "diff-legend";

    this.stage = document.createElement("div");
    this.stage.className = "diff-stage";

    this.box.append(header, this.legendEl, this.stage);
    this.backdrop.append(this.box);
    this.backdrop.addEventListener("mousedown", (e) => { if (e.target === this.backdrop) this.close(); });
    document.body.append(this.backdrop);
  }

  get isOpen(): boolean {
    return !this.backdrop.classList.contains("hidden");
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    for (const [el, key, fb] of this.texts) el.textContent = this.tr(key, fb);
    this.syncHeader();
  }

  async open(req: DiffRequest): Promise<void> {
    this.close();
    this.leftTitle = req.leftTitle;
    this.rightTitle = req.rightTitle;
    this.titleEl.textContent = `${req.leftTitle} ↔ ${req.rightTitle}`;
    this.summaryEl.textContent = this.tr("diffLoading", "Comparing documents…");
    this.stage.replaceChildren();
    this.backdrop.classList.remove("hidden");
    window.addEventListener("keydown", this.onKey, true);
    const token = ++this.renderToken;
    try {
      const lib = await pdfjsLib();
      const [leftDoc, rightDoc] = await Promise.all([
        lib.getDocument({ ...SAFE_PDF, url: `${convertFileSrc(req.leftPath)}?t=${Date.now()}`, ...(req.leftPassword ? { password: req.leftPassword } : {}) }).promise,
        lib.getDocument({ ...SAFE_PDF, url: `${convertFileSrc(req.rightPath)}?t=${Date.now()}`, ...(req.rightPassword ? { password: req.rightPassword } : {}) }).promise,
      ]);
      if (token !== this.renderToken) {
        await leftDoc.loadingTask.destroy();
        await rightDoc.loadingTask.destroy();
        return;
      }
      this.leftDoc = leftDoc;
      this.rightDoc = rightDoc;
      this.totalPages = Math.max(1, leftDoc.numPages, rightDoc.numPages);
      const [leftTexts, rightTexts] = await Promise.all([extractTexts(leftDoc), extractTexts(rightDoc)]);
      if (token !== this.renderToken) return;
      this.summaries = computePageDiffSummary(leftTexts, rightTexts);
      const firstChanged = this.summaries.find((s) => s.changed);
      this.page = firstChanged ? firstChanged.page : 1;
      this.populatePages();
      this.syncHeader();
      await this.renderCurrentPage();
    } catch {
      if (token === this.renderToken) {
        this.summaryEl.textContent = this.tr("diffFailed", "Could not compare these documents.");
      }
    }
  }

  close(): void {
    this.renderToken++;
    this.backdrop.classList.add("hidden");
    window.removeEventListener("keydown", this.onKey, true);
    this.stage.replaceChildren();
    const l = this.leftDoc;
    const r = this.rightDoc;
    this.leftDoc = this.rightDoc = null;
    if (l) void l.loadingTask.destroy();
    if (r) void r.loadingTask.destroy();
  }

  private populatePages(): void {
    this.pageSelect.replaceChildren();
    for (let i = 1; i <= this.totalPages; i++) {
      const s = this.summaries[i - 1];
      const opt = document.createElement("option");
      opt.value = String(i);
      const mark = s?.changed ? " •" : "";
      opt.textContent = `${this.tr("diffPage", "Page {n}").replace("{n}", String(i))}${mark}`;
      this.pageSelect.append(opt);
    }
    this.pageSelect.value = String(this.page);
  }

  private jumpChange(dir: -1 | 1): void {
    const changed = this.summaries.filter((s) => s.changed).map((s) => s.page);
    if (changed.length === 0) return;
    if (dir > 0) {
      this.page = changed.find((p) => p > this.page) ?? changed[0];
    } else {
      this.page = [...changed].reverse().find((p) => p < this.page) ?? changed[changed.length - 1];
    }
    this.pageSelect.value = String(this.page);
    void this.renderCurrentPage();
  }

  private syncHeader(): void {
    for (const [m, b] of this.modeBtns) {
      b.classList.toggle("active", m === this.mode);
      b.setAttribute("aria-pressed", String(m === this.mode));
    }
    const changedPages = this.summaries.filter((s) => s.changed).length;
    const totalAdd = this.summaries.reduce((acc, s) => acc + s.added, 0);
    const totalDel = this.summaries.reduce((acc, s) => acc + s.removed, 0);
    if (this.summaries.length > 0) {
      this.summaryEl.textContent = changedPages === 0
        ? this.tr("diffIdenticalText", "No text differences detected")
        : this.tr("diffSummary", "{pages} changed pages · +{add} / -{del} words")
            .replace("{pages}", String(changedPages))
            .replace("{add}", String(totalAdd))
            .replace("{del}", String(totalDel));
    }
    this.prevBtn.disabled = changedPages === 0;
    this.nextBtn.disabled = changedPages === 0;
    this.legendEl.innerHTML = `<span class="diff-dot del"></span><span>${escapeHtml(this.tr("diffRemoved", "Removed"))}</span>`
      + `<span class="diff-dot add"></span><span>${escapeHtml(this.tr("diffAdded", "Added"))}</span>`;
  }

  private async renderCurrentPage(): Promise<void> {
    const token = ++this.renderToken;
    const leftDoc = this.leftDoc;
    const rightDoc = this.rightDoc;
    if (!leftDoc || !rightDoc) return;
    this.stage.replaceChildren();

    if (this.mode === "text") {
      const entry = this.summaries[this.page - 1];
      const box = document.createElement("div");
      box.className = "diff-text-view";
      if (!entry || entry.tokens.length === 0) {
        box.textContent = this.tr("diffNoText", "No text on this page.");
      } else {
        for (const tok of entry.tokens) {
          if (tok.kind === "del") {
            const el = document.createElement("del");
            el.textContent = tok.text;
            box.append(el);
          } else if (tok.kind === "add") {
            const el = document.createElement("ins");
            el.textContent = tok.text;
            box.append(el);
          } else {
            box.append(document.createTextNode(tok.text));
          }
        }
      }
      this.stage.append(box);
      return;
    }

    const [leftCanvas, rightCanvas] = await Promise.all([
      renderSinglePage(leftDoc, this.page),
      renderSinglePage(rightDoc, this.page),
    ]);
    if (token !== this.renderToken) return;

    if (this.mode === "side") {
      const grid = document.createElement("div");
      grid.className = "diff-side-grid";
      const wrap = (title: string, canvas: HTMLCanvasElement) => {
        const col = document.createElement("div");
        col.className = "diff-side-col";
        const cap = document.createElement("div");
        cap.className = "diff-side-cap";
        cap.textContent = title;
        canvas.className = "diff-canvas";
        col.append(cap, canvas);
        return col;
      };
      grid.append(wrap(this.leftTitle, leftCanvas), wrap(this.rightTitle, rightCanvas));
      this.stage.append(grid);
      return;
    }

    const lCtx = leftCanvas.getContext("2d", { willReadFrequently: true })!;
    const rCtx = rightCanvas.getContext("2d", { willReadFrequently: true })!;
    const lImg = lCtx.getImageData(0, 0, leftCanvas.width, leftCanvas.height);
    const rImg = rCtx.getImageData(0, 0, rightCanvas.width, rightCanvas.height);
    const diff = computeVisualDiff(lImg, rImg);
    const out = document.createElement("canvas");
    out.className = "diff-canvas diff-overlay-canvas";
    out.width = diff.width;
    out.height = diff.height;
    out.getContext("2d")!.putImageData(
      new ImageData(diff.data as Uint8ClampedArray<ArrayBuffer>, diff.width, diff.height),
      0,
      0,
    );
    leftCanvas.width = leftCanvas.height = rightCanvas.width = rightCanvas.height = 0;
    this.stage.append(out);
  }

  private tr(key: Key, fb: string): string {
    const v = this.t[key];
    return typeof v === "string" ? v : fb;
  }

  private text(el: HTMLElement, key: Key, fb: string): void {
    el.textContent = fb;
    this.texts.push([el, key, fb]);
  }
}

async function extractTexts(doc: PDFDocumentProxy): Promise<string[]> {
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const text = tc.items
      .filter((it): it is TextItem => "str" in it)
      .map((it) => it.str)
      .join(" ");
    out.push(text);
    page.cleanup();
  }
  return out;
}

async function renderSinglePage(doc: PDFDocumentProxy, pageNum: number): Promise<HTMLCanvasElement> {
  const c = document.createElement("canvas");
  if (pageNum < 1 || pageNum > doc.numPages) {
    c.width = 420;
    c.height = 594;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }
  const page = await doc.getPage(pageNum);
  const unit = page.getViewport({ scale: 1, rotation: page.rotate });
  const scale = Math.min(1.5, 1100 / Math.max(unit.width, unit.height));
  const viewport = page.getViewport({ scale, rotation: page.rotate });
  c.width = Math.max(1, Math.ceil(viewport.width));
  c.height = Math.max(1, Math.ceil(viewport.height));
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvas: c, viewport }).promise;
  page.cleanup();
  return c;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] ?? ch);
}
