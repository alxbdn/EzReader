import { Modal, type Key } from "./modal";
import { ICON_CROP, ICON_IMAGE_SMALL, ICON_STAMP, ICON_STRAIGHTEN, ICON_UNDO } from "./icons";
import { colorKey, hexToRgb, STAMP_PRESETS, type RgbColor } from "./models";
import { DEFAULT_CUTOUT, hasTransparency, makeStamp, regionSize, type Pixels } from "./stamp-maker";
import { StampCropper, type StampCropMode } from "./stamp-cropper";
import { STAMP_NAME_MAX } from "./stamp-store";

export interface StampSource {
  name: string;
  kind: "png" | "jpeg" | "svg";
  data: string;
}

export interface NewStamp { name: string; dataUrl: string; ratio: number }

const MIME: Record<StampSource["kind"], string> = { png: "image/png", jpeg: "image/jpeg", svg: "image/svg+xml" };
const SVG_SIDE = 600;

export function pictureKind(b64: string): "png" | "jpeg" {
  return b64.startsWith("/9j/") ? "jpeg" : "png";
}

export function stampName(path: string): string {
  const file = path.split(/[\\/]/).pop() ?? "";
  return file.replace(/\.[^.]+$/, "").slice(0, STAMP_NAME_MAX);
}

export class StampMakerModal extends Modal {
  private fileName: HTMLElement;
  private fileMeta: HTMLElement;
  private cropper: StampCropper;
  private cropBtns = new Map<StampCropMode, HTMLButtonElement>();
  private cropHint: HTMLElement;
  private undoBtn: HTMLButtonElement;
  private after: HTMLCanvasElement;
  private strength: HTMLInputElement;
  private strengthVal: HTMLElement;
  private strengthNote: HTMLElement;
  private colorBtns = new Map<"original" | "recolor", HTMLButtonElement>();
  private swatches: HTMLElement;
  private swatchBtns: HTMLButtonElement[] = [];
  private nameInput: HTMLInputElement;
  private error: HTMLElement;

  private img: HTMLImageElement | null = null;
  private source: StampSource | null = null;
  private recolorOn = false;
  private color: RgbColor = hexToRgb(STAMP_PRESETS[1]![0]);
  private result: HTMLCanvasElement | null = null;
  private frame = 0;
  private handlers: ((s: NewStamp) => void)[] = [];
  private onUndoKey = (e: KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== "z" || e.target === this.nameInput) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    this.cropper.undo();
  };

  constructor(private pick: () => Promise<StampSource | null>) {
    super("stamp-maker-box", "stmTitle", "Create a stamp", "stmOk", "Add to my stamps", ICON_STAMP);

    const file = this.el("div", "stm-file");
    const fileIcon = this.el("span", "stm-file-icon");
    fileIcon.innerHTML = ICON_IMAGE_SMALL;
    this.fileName = this.el("span", "stm-file-name");
    this.fileMeta = this.el("span", "stm-file-meta");
    const change = this.el("button", "btn", "stmChange", "Change…");
    change.type = "button";
    change.addEventListener("click", () => void this.choose());
    const fileBox = this.el("div", "stm-file-box");
    fileBox.append(fileIcon, this.fileName, this.fileMeta);
    file.append(fileBox, change);

    const pics = this.el("div", "stm-pics");
    this.cropper = new StampCropper(() => this.changed());
    this.after = this.el("canvas");
    const tools = this.el("div", "stm-tools");
    const modes = this.el("div", "toolbar-segment opt-seg stm-modes");
    for (const [mode, icon, key, fb] of [["crop", ICON_CROP, "toolCrop", "Crop"], ["straighten", ICON_STRAIGHTEN, "toolStraighten", "Straighten"]] as const) {
      const b = this.el("button", "opt-btn");
      b.type = "button";
      b.dataset["crop"] = mode;
      b.innerHTML = icon;
      b.append(this.el("span", "stm-mode-name", key, fb));
      this.title(b, key, fb);
      b.addEventListener("click", () => this.cropper.setMode(mode));
      this.cropBtns.set(mode, b);
      modes.append(b);
    }
    this.undoBtn = this.el("button", "icon-btn stm-undo");
    this.undoBtn.type = "button";
    this.undoBtn.innerHTML = ICON_UNDO;
    this.title(this.undoBtn, "ttUndo", "Undo (Ctrl+Z)");
    this.undoBtn.addEventListener("click", () => this.cropper.undo());
    tools.append(modes, this.undoBtn);
    this.cropHint = this.el("span", "wm-hint stm-crop-hint");
    const picture = this.el("div", "stm-figure");
    picture.append(this.cropper.el, tools, this.cropHint);
    const preview = this.el("figure", "stm-figure");
    const frame = this.el("div", "stm-pic stm-checker");
    frame.append(this.after);
    preview.append(frame, this.el("figcaption", "wm-hint stm-preview", "stmPreview", "Preview"));
    pics.append(picture, preview);

    const cut = this.el("div", "ez-field");
    const cutHead = this.el("div", "stm-row");
    this.strengthVal = this.el("b", "stm-value");
    cutHead.append(this.el("span", "ez-label", "stmCutout", "Cut-out"), this.strengthVal);
    this.strength = this.el("input", "settings-range wm-range");
    this.strength.type = "range";
    this.strength.min = "0";
    this.strength.max = "100";
    this.strength.step = "5";
    this.strength.addEventListener("input", () => this.changed());
    this.strengthNote = this.el("span", "wm-hint");
    cut.append(cutHead, this.strength, this.strengthNote);

    const col = this.el("div", "ez-field");
    const seg = this.el("div", "toolbar-segment opt-seg stm-seg");
    for (const [id, key, fb] of [["original", "stmOriginal", "Original"], ["recolor", "stmRecolor", "Recolor"]] as const) {
      const b = this.el("button", "opt-btn", key, fb);
      b.type = "button";
      b.addEventListener("click", () => { this.recolorOn = id === "recolor"; this.changed(); });
      this.colorBtns.set(id, b);
      seg.append(b);
    }
    this.swatches = this.el("div", "color-row-swatches stm-swatches");
    for (const [hex, name] of STAMP_PRESETS) {
      const b = this.el("button", "color-swatch");
      b.type = "button";
      b.style.background = hex;
      b.dataset["hex"] = hex;
      const key = colorKey(name);
      if (key) this.title(b, key, name);
      else { b.title = name; b.setAttribute("aria-label", name); }
      b.addEventListener("click", () => { this.color = hexToRgb(hex); this.changed(); });
      this.swatchBtns.push(b);
      this.swatches.append(b);
    }
    col.append(this.el("span", "ez-label", "optColor", "Color"), seg, this.swatches);

    const settings = this.el("div", "stm-settings");
    settings.append(cut, col);

    const nameField = this.el("label", "ez-field");
    this.nameInput = this.el("input", "ez-input");
    this.nameInput.maxLength = STAMP_NAME_MAX;
    this.nameInput.addEventListener("input", () => this.syncOk());
    nameField.append(this.el("span", "ez-label", "stmName", "Name"), this.nameInput);

    this.error = this.el("span", "wm-hint stm-error");
    this.error.hidden = true;

    this.body.append(file, pics, settings, nameField,
      this.el("span", "wm-hint", "stmHint", "PNG and SVG keep their transparency. Photos and JPEG pictures are cut out automatically."),
      this.error);

    this.okBtn.addEventListener("click", () => {
      const r = this.result;
      if (!r || !this.nameInput.value.trim()) return;
      const stamp = { name: this.nameInput.value.trim(), dataUrl: r.toDataURL("image/png"), ratio: r.height / r.width };
      this.handlers.forEach((h) => h(stamp));
    });
  }

  onCreate(h: (s: NewStamp) => void): void { this.handlers.push(h); }

  async start(): Promise<void> {
    const src = await this.pick();
    if (!src) return;
    this.nameInput.value = "";
    if (await this.load(src)) this.show();
  }

  protected override show(): void {
    super.show();
    window.addEventListener("keydown", this.onUndoKey, true);
  }

  override close(): void {
    super.close();
    window.removeEventListener("keydown", this.onUndoKey, true);
  }

  showError(text: string): void {
    this.error.textContent = text;
    this.error.hidden = false;
  }

  private async choose(): Promise<void> {
    const src = await this.pick();
    if (src) await this.load(src);
  }

  private async load(src: StampSource): Promise<boolean> {
    const img = new Image();
    img.decoding = "async";
    img.src = `data:${MIME[src.kind]};base64,${src.data}`;
    try {
      await img.decode();
    } catch {
      this.showError(this.tr("stmUnreadable", "This picture can't be read."));
      return false;
    }
    if (src.kind === "svg" && (!img.naturalWidth || !img.naturalHeight)) {
      img.width = img.height = SVG_SIDE;
    } else {
      img.width = img.naturalWidth;
      img.height = img.naturalHeight;
    }
    this.img = img;
    this.source = src;
    this.error.hidden = true;
    this.fileName.textContent = src.name;
    if (!this.nameInput.value.trim()) this.nameInput.value = stampName(src.name);
    const clear = src.kind !== "jpeg" && sees(img);
    this.strength.value = String(clear ? 0 : DEFAULT_CUTOUT);
    this.cropper.load(img);
    return true;
  }

  protected override refresh(): void {
    this.cropper.labelCorners([
      this.tr("adjCornerTL", "Top left corner"), this.tr("adjCornerTR", "Top right corner"),
      this.tr("adjCornerBR", "Bottom right corner"), this.tr("adjCornerBL", "Bottom left corner"),
    ]);
    if (this.source) this.changed();
  }

  private changed(): void {
    if (this.img && this.source) {
      const region = this.cropper.region();
      const { w, h } = region ? regionSize(region) : { w: this.img.width, h: this.img.height };
      this.fileMeta.textContent = `${this.source.kind.toUpperCase()} · ${Math.round(w)} × ${Math.round(h)}`;
    }
    for (const [mode, b] of this.cropBtns) {
      b.classList.toggle("active", mode === this.cropper.mode);
      b.setAttribute("aria-pressed", String(mode === this.cropper.mode));
    }
    this.undoBtn.disabled = !this.cropper.canUndo;
    this.cropHint.textContent = this.cropper.mode === "crop"
      ? this.tr("stmCropHint", "Draw a box around the stamp, or drag the handles.")
      : this.tr("stmStraightenHint", "Drag a corner to adjust.");
    const v = Number(this.strength.value);
    this.strengthVal.textContent = v === 0 ? this.tr("stmOff", "Off") : v === DEFAULT_CUTOUT ? this.tr("stmAuto", "Auto") : `${v} %`;
    this.strengthNote.textContent = v === 0
      ? this.tr("stmCutoutOff", "The picture is kept as it is.")
      : this.tr("stmCutoutOn", "The paper color is detected and made transparent.");
    for (const [id, b] of this.colorBtns) b.classList.toggle("active", (id === "recolor") === this.recolorOn);
    this.swatches.hidden = !this.recolorOn;
    const hex = `#${[this.color.r, this.color.g, this.color.b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    for (const b of this.swatchBtns) b.classList.toggle("on", b.dataset["hex"] === hex);
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.render());
  }

  private render(): void {
    if (!this.img) return;
    const v = Number(this.strength.value);
    this.result = makeStamp(this.img, { cutout: v === 0 ? null : v, color: this.recolorOn ? this.color : null }, this.cropper.region());
    const r = this.result;
    if (r) {
      this.after.width = r.width;
      this.after.height = r.height;
      this.after.getContext("2d")?.drawImage(r, 0, 0);
      this.after.dataset["ready"] = "true";
    }
    this.syncOk();
  }

  private syncOk(): void {
    this.okBtn.disabled = !this.result || !this.nameInput.value.trim();
  }
}

function sees(img: HTMLImageElement): boolean {
  const k = Math.min(1, 200 / Math.max(img.width, img.height, 1));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const px: Pixels = { data: ctx.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
  return hasTransparency(px);
}
