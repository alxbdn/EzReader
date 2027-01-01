import type { Translations } from "./i18n";
import { isMicrosoftPrintToPdf } from "./document-session";
import { A4_SHEET, ACTUAL_SIZE_PERCENT, MAX_SCALE_PERCENT, MIN_SCALE_PERCENT, type Sheet } from "./print-layout";
import { PrintPreview } from "./print-preview";
import type { PrintSource } from "./print-source";
import { listPrinters, printerSheet, type PrinterList } from "./tauri-bridge";

export interface PrintSettings {
  printerName: string;
  pageRange: number[];
  copies: number;
  orientation: "portrait" | "landscape";
  scalePercent: number | null;
}

export function parseScalePercent(text: string): number {
  const typed = Math.round(Number.parseFloat(text));
  if (!Number.isFinite(typed)) return ACTUAL_SIZE_PERCENT;
  return Math.min(MAX_SCALE_PERCENT, Math.max(MIN_SCALE_PERCENT, typed));
}

type PrintHandler = (settings: PrintSettings, source: PrintSource) => void | Promise<void>;

export class PrintModal {
  private backdrop: HTMLElement;
  private printerSelect: HTMLSelectElement;
  private rangeCustomInput: HTMLInputElement;
  private copiesInput: HTMLInputElement;
  private scaleSelect: HTMLSelectElement;
  private scaleCustom: HTMLElement;
  private scaleInput: HTMLInputElement;
  private printBtn: HTMLButtonElement;
  private noPrintersMsg: HTMLElement;
  private allLabel: HTMLElement;
  private thisLabel: HTMLElement;
  private t: Translations | null = null;

  private _i18nText  = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();
  private confirmHandler: PrintHandler = () => {};
  private readonly preview: PrintPreview;
  private readonly sheets = new Map<string, Promise<Sheet>>();
  private source: PrintSource | null = null;
  private sheet: Sheet = A4_SHEET;

  private _pageCount = 1;
  private _currentPage = 1;

  constructor(
    private readonly loadPrinters: () => Promise<PrinterList> = listPrinters,
    private readonly loadSheet: (printerName: string, orientation: string) => Promise<Sheet> = printerSheet,
  ) {
    this.preview       = new PrintPreview(document.getElementById("print-preview")!);
    this.backdrop      = document.getElementById("print-modal")!;
    this.printerSelect = document.getElementById("print-printer-select") as HTMLSelectElement;
    this.rangeCustomInput = document.getElementById("print-range-input") as HTMLInputElement;
    this.copiesInput   = document.getElementById("print-copies") as HTMLInputElement;
    this.scaleSelect   = document.getElementById("print-scale-select") as HTMLSelectElement;
    this.scaleCustom   = document.getElementById("print-scale-custom")!;
    this.scaleInput    = document.getElementById("print-scale-input") as HTMLInputElement;
    this.printBtn      = document.getElementById("print-confirm-btn") as HTMLButtonElement;
    this.noPrintersMsg = document.getElementById("print-no-printers")!;
    this.allLabel      = document.getElementById("print-all-label")!;
    this.thisLabel     = document.getElementById("print-this-label")!;
    this.bind();
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.syncPageLabels();
    this._i18nText.forEach((key, el)  => { el.textContent = t[key] ?? null; });
    this._i18nTitle.forEach((key, el) => { el.title = t[key] ?? ""; });
    this.preview.applyTranslations(t);
  }

  onConfirm(cb: PrintHandler): void {
    this.confirmHandler = cb;
  }

  async open(source: PrintSource, currentPage: number, dims: { w: number; h: number }): Promise<void> {
    this.close();
    this.source = source;
    this.sheets.clear();
    this._pageCount = source.pageCount;
    this._currentPage = currentPage;
    this.syncPageLabels();

    this.copiesInput.value = "1";
    (this.backdrop.querySelector("input[name='print-range'][value='all']") as HTMLInputElement).checked = true;
    this.rangeCustomInput.value = "";
    this.rangeCustomInput.hidden = true;
    this.scaleSelect.value = "fit";
    this.scaleInput.value = String(ACTUAL_SIZE_PERCENT);

    const isLandscape = dims.w > dims.h;
    (this.backdrop.querySelector(`input[name='print-orient'][value='${isLandscape ? "landscape" : "portrait"}']`) as HTMLInputElement).checked = true;

    try {
      const { printers, defaultPrinter } = await this.loadPrinters();
      this.printerSelect.innerHTML = "";
      if (printers.length === 0) {
        this.noPrintersMsg.classList.remove("hidden");
        this.printerSelect.style.display = "none";
        this.printBtn.disabled = true;
      } else {
        this.noPrintersMsg.classList.add("hidden");
        this.printerSelect.style.display = "";
        this.printBtn.disabled = false;
        for (const name of printers) {
          const opt = document.createElement("option");
          opt.value = name;
          opt.textContent = name;
          if (name === defaultPrinter) opt.selected = true;
          this.printerSelect.appendChild(opt);
        }
      }
    } catch {
      this.noPrintersMsg.classList.remove("hidden");
      this.printerSelect.style.display = "none";
      this.printBtn.disabled = true;
    }
    if (this.source !== source) return;
    this.preview.open(source, currentPage);
    this.syncPrinter();

    this.backdrop.classList.remove("hidden");
  }

  close(): void {
    void this.release()?.dispose();
  }

  private release(): PrintSource | null {
    const source = this.source;
    this.source = null;
    this.preview.close();
    this.backdrop.classList.add("hidden");
    return source;
  }

  private syncPageLabels(): void {
    this.allLabel.textContent = (this.t?.wmPagesAll ?? "All ({n})").replace("{n}", String(this._pageCount));
    this.thisLabel.textContent = (this.t?.wmPagesThis ?? "This one ({n})").replace("{n}", String(this._currentPage));
  }

  private get keepsPages(): boolean {
    return isMicrosoftPrintToPdf(this.printerSelect.value);
  }

  private get orientation(): "portrait" | "landscape" {
    return this.backdrop.querySelector<HTMLInputElement>("input[name='print-orient']:checked")!.value as "portrait" | "landscape";
  }

  private syncPrinter(): void {
    const fixed = this.keepsPages;
    this.copiesInput.disabled = this.scaleSelect.disabled = fixed;
    this.backdrop.querySelectorAll<HTMLInputElement>("input[name='print-orient']").forEach((radio) => { radio.disabled = fixed; });
    if (fixed) this.scaleSelect.value = "fit";
    this.syncScale();
    void this.syncSheet();
  }

  private syncScale(): void {
    this.scaleCustom.hidden = this.scaleSelect.value !== "custom";
    this.syncPreview();
  }

  private async syncSheet(): Promise<void> {
    const { source, orientation } = this;
    const printer = this.printerSelect.value;
    if (this.keepsPages) return;
    if (!printer) {
      this.sheet = this.blankSheet(orientation);
      return this.syncPreview();
    }
    const key = `${orientation} ${printer}`;
    if (!this.sheets.has(key)) this.sheets.set(key, this.loadSheet(printer, orientation).catch(() => this.blankSheet(orientation)));
    const sheet = await this.sheets.get(key)!;
    if (this.source !== source || this.printerSelect.value !== printer || this.orientation !== orientation) return;
    this.sheet = sheet;
    this.syncPreview();
  }

  private blankSheet(orientation: string): Sheet {
    return orientation === "landscape" ? { ...A4_SHEET, width: A4_SHEET.height, height: A4_SHEET.width } : A4_SHEET;
  }

  private syncPreview(): void {
    if (!this.source) return;
    this.preview.update({
      pages: this.parsePageRange(),
      sheet: this.keepsPages ? "page" : this.sheet,
      scalePercent: this.scalePercent(),
    });
  }

  private scalePercent(): number | null {
    if (this.scaleSelect.value === "fit") return null;
    if (this.scaleSelect.value === "actual") return ACTUAL_SIZE_PERCENT;
    return parseScalePercent(this.scaleInput.value);
  }

  private parsePageRange(): number[] {
    const rangeType = (this.backdrop.querySelector("input[name='print-range']:checked") as HTMLInputElement).value;
    if (rangeType === "all") {
      return Array.from({ length: this._pageCount }, (_, i) => i + 1);
    }
    if (rangeType === "current") {
      return [this._currentPage];
    }
    const input = this.rangeCustomInput.value.trim();
    if (!input) return Array.from({ length: this._pageCount }, (_, i) => i + 1);

    const pages = new Set<number>();
    for (const token of input.split(",")) {
      const trimmed = token.trim();
      const rangeMatch = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
      if (rangeMatch) {
        const start = Math.max(1, parseInt(rangeMatch[1], 10));
        const end = Math.min(this._pageCount, parseInt(rangeMatch[2], 10));
        for (let i = start; i <= end; i++) pages.add(i);
      } else if (/^\d+$/.test(trimmed)) {
        const n = parseInt(trimmed, 10);
        if (n >= 1 && n <= this._pageCount) pages.add(n);
      }
    }
    return pages.size > 0
      ? Array.from(pages).sort((a, b) => a - b)
      : Array.from({ length: this._pageCount }, (_, i) => i + 1);
  }

  private bind(): void {
    document.getElementById("print-close-btn")!
      .addEventListener("click", () => this.close());

    document.getElementById("print-cancel-btn")!
      .addEventListener("click", () => this.close());

    this.backdrop.addEventListener("click", (e) => {
      if (e.target === this.backdrop) this.close();
    });

    const rangeRadios = this.backdrop.querySelectorAll<HTMLInputElement>("input[name='print-range']");
    rangeRadios.forEach(radio => {
      radio.addEventListener("change", () => {
        this.rangeCustomInput.hidden = radio.value !== "custom" || !radio.checked;
        if (radio.value === "custom" && radio.checked) {
          this.rangeCustomInput.focus();
        }
        this.syncPreview();
      });
    });

    this.rangeCustomInput.addEventListener("input", () => this.syncPreview());

    this.backdrop.querySelectorAll<HTMLInputElement>("input[name='print-orient']").forEach((radio) => {
      radio.addEventListener("change", () => void this.syncSheet());
    });

    this.printerSelect.addEventListener("change", () => this.syncPrinter());

    this.scaleSelect.addEventListener("change", () => {
      this.syncScale();
      if (!this.scaleCustom.hidden) this.scaleInput.select();
    });

    this.scaleInput.addEventListener("input", () => this.syncPreview());

    this.scaleInput.addEventListener("change", () => {
      this.scaleInput.value = String(parseScalePercent(this.scaleInput.value));
    });

    this.printBtn.addEventListener("click", () => {
      const settings: PrintSettings = {
        printerName: this.printerSelect.value,
        pageRange: this.parsePageRange(),
        copies: Math.max(1, parseInt(this.copiesInput.value, 10) || 1),
        orientation: this.orientation,
        scalePercent: this.scalePercent(),
      };
      const source = this.release();
      if (source) void Promise.resolve(this.confirmHandler(settings, source)).finally(() => source.dispose());
    });

    const reg = (id: string, text?: keyof Translations, title?: keyof Translations) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (text)  this._i18nText.set(el, text);
      if (title) this._i18nTitle.set(el, title);
    };
    reg("print-title-span",    "printTitle");
    reg("print-close-btn",     undefined, "printCancel");
    reg("print-printer-label", "printPrinter");
    reg("print-no-printers",   "printNoPrinters");
    reg("print-copies-label",  "printCopies");
    reg("print-orient-label",  "printOrientation");
    reg("print-scale-label",   "printScale");
    reg("print-cancel-btn",    "printCancelBtn");
    reg("print-confirm-btn",   "printConfirmBtn");
  }
}
