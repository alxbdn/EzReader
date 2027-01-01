import { ICON_PAGES_2 } from "./icons";
import { Modal, type Key } from "./modal";
import { limitToMax, limitToPages, pageExample } from "./page-field";
import { parsePageSpans } from "./page-range";
import type { SplitRange } from "./tauri-bridge";

export type SplitMode = "each" | "every" | "custom";

export interface SplitRequest {
  mode: SplitMode;
  ranges: SplitRange[];
}

type ConfirmHandler = (req: SplitRequest) => void;

interface Choice {
  radio: HTMLInputElement;
  sub: HTMLElement;
}

export class SplitModal extends Modal {
  private choices: Record<SplitMode, Choice>;
  private everyInput: HTMLInputElement;
  private customInput: HTMLInputElement;
  private handlers: ConfirmHandler[] = [];
  private pageCount = 0;

  constructor() {
    super("split-box", "splitTitle", "Split PDF", "splitApplyBtn", "Choose a folder…", ICON_PAGES_2);
    this.backdrop.id = "split-modal";
    this.okBtn.id = "split-apply-btn";

    this.everyInput = this.el("input", "ez-input ez-target");
    this.everyInput.id = "split-every-n";
    this.everyInput.type = "number";
    this.everyInput.min = "1";
    this.everyInput.value = "2";
    limitToMax(this.everyInput);
    this.title(this.everyInput, "splitGroups", "Groups of pages");

    this.customInput = this.el("input", "ez-input split-ranges");
    this.customInput.id = "split-custom-input";
    this.customInput.type = "text";
    limitToPages(this.customInput, () => this.pageCount);
    this.title(this.customInput, "splitCustomRanges", "Ranges of pages");

    const list = this.el("div", "ez-list");
    this.choices = {
      each: this.choice(list, "each", "splitEachPage", "One file per page"),
      every: this.choice(list, "every", "splitGroups", "Groups of pages", this.everyInput),
      custom: this.choice(list, "custom", "splitCustomRanges", "Ranges of pages", this.customInput),
    };
    this.choices.every.radio.checked = true;
    this.body.append(list);
    this.okBtn.addEventListener("click", () => this.confirm());
  }

  onConfirm(cb: ConfirmHandler): void { this.handlers.push(cb); }

  open(pageCount: number): void {
    this.pageCount = pageCount;
    this.everyInput.max = String(Math.max(1, pageCount));
    if (Number(this.everyInput.value) > pageCount) this.everyInput.value = this.everyInput.max;
    this.customInput.placeholder = pageExample(pageCount);
    if (!this.rangesOf("custom")) this.customInput.value = "";
    this.refresh();
    this.show();
  }

  private choice(list: HTMLElement, mode: SplitMode, labelKey: Key, labelFb: string, field?: HTMLInputElement): Choice {
    const card = this.el("label", "ez-card ez-radio-card");
    const radio = this.el("input", "ez-radio-input");
    radio.type = "radio";
    radio.name = "split-mode";
    radio.value = mode;
    radio.addEventListener("change", () => this.refresh());
    const main = this.el("span", "ez-card-main");
    const sub = this.el("span", "ez-card-sub");
    main.append(this.el("b", "ez-card-label", labelKey, labelFb), sub);
    card.append(radio, main);
    if (field) {
      field.addEventListener("focus", () => { radio.checked = true; this.refresh(); });
      field.addEventListener("input", () => this.refresh());
      card.append(field);
    }
    list.append(card);
    return { radio, sub };
  }

  private get mode(): SplitMode {
    if (this.choices.each.radio.checked) return "each";
    return this.choices.custom.radio.checked ? "custom" : "every";
  }

  private groupsOf(size: number): SplitRange[] {
    const ranges: SplitRange[] = [];
    for (let start = 1; start <= this.pageCount; start += size) {
      ranges.push({ start, end: Math.min(start + size - 1, this.pageCount) });
    }
    return ranges;
  }

  private rangesOf(mode: SplitMode): SplitRange[] | null {
    if (mode === "each") return this.groupsOf(1);
    if (mode === "custom") return parsePageSpans(this.customInput.value, this.pageCount);
    const size = parseInt(this.everyInput.value, 10);
    return size >= 1 ? this.groupsOf(size) : null;
  }

  private files(n: number): string {
    return n === 1
      ? this.tr("splitFilesOne", "1 file")
      : this.tr("splitFilesMany", "{n} files").replace("{n}", String(n));
  }

  protected override refresh(): void {
    for (const mode of ["each", "every", "custom"] as const) {
      const ranges = this.rangesOf(mode);
      const { sub } = this.choices[mode];
      sub.classList.toggle("ez-error", ranges === null);
      if (ranges?.length) sub.textContent = this.files(ranges.length);
      else if (ranges) sub.textContent = this.tr("splitRangesHint", "One file for each range");
      else if (mode === "every") sub.textContent = this.tr("splitInvalidN", "Enter a positive number of pages.");
      else sub.textContent = this.tr("splitInvalidCustom", "Invalid ranges. Use e.g. \"{example}\".").replace("{example}", pageExample(this.pageCount));
    }
    this.okBtn.disabled = !this.rangesOf(this.mode)?.length;
  }

  private confirm(): void {
    const mode = this.mode;
    const ranges = this.rangesOf(mode);
    if (!ranges?.length) return;
    this.close();
    for (const cb of this.handlers) cb({ mode, ranges });
  }
}
