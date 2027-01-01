import { ICON_EYEDROPPER } from "./icons";
import { hexToRgb, rgbToHex, type RgbColor } from "./models";
import { Popover } from "./popover";

export function pickScreenColor(cancelEl?: Element | null): Promise<string | null> {
  return new Promise((resolve) => {
    const root = document.documentElement;
    root.classList.add("eyedropping");
    const events = ["pointerup", "pointercancel", "mousedown", "mouseup", "click", "auxclick", "contextmenu"] as const;
    let finished = false;
    const release = () => events.forEach((t) => window.removeEventListener(t, swallow, true));
    const swallow = (e: Event) => {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (finished && (e.type === "pointerup" || e.type === "pointercancel")) setTimeout(release, 0);
    };
    const done = (hex: string | null, midClick = false) => {
      if (finished) return;
      finished = true;
      root.classList.remove("eyedropping");
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      if (!midClick) release();
      resolve(hex);
    };
    const onDown = (e: PointerEvent) => {
      swallow(e);
      const cancel = e.button !== 0 || (cancelEl != null && e.target instanceof Node && cancelEl.contains(e.target));
      done(cancel ? null : sampleAt(e.clientX, e.clientY), true);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      swallow(e);
      done(null);
    };
    const onBlur = () => done(null);
    setTimeout(() => {
      if (finished) return;
      window.addEventListener("pointerdown", onDown, true);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("blur", onBlur);
      events.forEach((t) => window.addEventListener(t, swallow, true));
    }, 0);
  });
}

function normalizeHex(text: string): string | null {
  const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/i.exec(text);
  if (m) return rgbToHex({ r: +m[1]!, g: +m[2]!, b: +m[3]! }).toLowerCase();
  const c = parseHex(text);
  return c ? rgbToHex(c).toLowerCase() : null;
}

export function sampleAt(x: number, y: number): string | null {
  const seen = new Set<Element>();
  for (const el of document.elementsFromPoint(x, y)) {
    if (el instanceof HTMLCanvasElement) {
      seen.add(el);
      const hex = canvasPixel(el, x, y);
      if (hex) return hex;
      continue;
    }
    const hidden = [...el.querySelectorAll("canvas")].filter((c) => !seen.has(c)).reverse();
    for (const c of hidden) {
      seen.add(c);
      const hex = canvasPixel(c, x, y);
      if (hex) return hex;
    }
    const bg = getComputedStyle(el).backgroundColor;
    if (bg && !/^rgba\(.*,\s*0\)$/.test(bg) && bg !== "transparent") return normalizeHex(bg);
  }
  return null;
}

function canvasPixel(el: HTMLCanvasElement, x: number, y: number): string | null {
  const r = el.getBoundingClientRect();
  if (r.width === 0 || r.height === 0 || el.width === 0 || el.height === 0) return null;
  if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return null;
  if (getComputedStyle(el).visibility === "hidden") return null;
  const px = Math.min(el.width - 1, Math.floor((x - r.left) * el.width / r.width));
  const py = Math.min(el.height - 1, Math.floor((y - r.top) * el.height / r.height));
  try {
    const d = el.getContext("2d")?.getImageData(px, py, 1, 1).data;
    if (d && d[3]! > 0) return rgbToHex({ r: d[0]!, g: d[1]!, b: d[2]! }).toLowerCase();
  } catch {}
  return null;
}

const NONE_SWATCH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M1 23 23 1" stroke="#E53935" stroke-width="1.8"/></svg>`;

export interface ColorRowOptions {
  title: string;
  presets: [string, string][];
  noneTitle?: string;
  customTitle: string;
  eyedropperTitle?: string;
  labelled?: boolean;
  onPick: (color: RgbColor | null) => void;
}

function tickOn(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return r * 0.3 + g * 0.59 + b * 0.11 > 150 ? "#18181b" : "#ffffff";
}

export function parseHex(text: string): RgbColor | null {
  let h = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(h)) h = h.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/i.test(h) ? hexToRgb(`#${h}`) : null;
}

export class ColorRow {
  readonly el: HTMLElement;
  private label: HTMLElement;
  private dropBtn: HTMLButtonElement;
  private dot: HTMLElement;
  private drop: Popover;
  private hexChip: HTMLElement;
  private hexInput: HTMLInputElement;
  private noneBtn: HTMLButtonElement | null = null;
  private swatches: HTMLButtonElement[] = [];
  private picker: HsvPicker;
  private current: string | null = null;
  private captioned = false;

  constructor(private opts: ColorRowOptions) {
    this.el = document.createElement("div");
    this.el.className = "color-row";
    this.el.setAttribute("role", "group");
    this.label = document.createElement("span");
    this.label.className = "opt-label";
    this.label.hidden = !opts.labelled;

    this.dropBtn = this.button("color-drop");
    this.dot = document.createElement("span");
    this.dot.className = "color-dot";
    this.dropBtn.append(this.dot);

    const swatchRow = document.createElement("div");
    swatchRow.className = "color-row-swatches";
    if (opts.noneTitle !== undefined) {
      this.noneBtn = this.button("color-swatch none");
      this.noneBtn.innerHTML = NONE_SWATCH;
      this.noneBtn.addEventListener("click", () => this.choose(null));
      swatchRow.append(this.noneBtn);
    }
    for (const [hex] of opts.presets) {
      const b = this.button("color-swatch");
      b.style.background = hex;
      b.style.setProperty("--tick", tickOn(hex));
      b.dataset["hex"] = hex.toLowerCase();
      b.addEventListener("click", () => this.choose(hexToRgb(hex)));
      this.swatches.push(b);
      swatchRow.append(b);
    }

    this.picker = new HsvPicker((c) => this.pick(c), async (dropper) => {
      const hex = await pickScreenColor(dropper);
      if (hex) this.pick(hexToRgb(hex));
    });

    const hexWrap = document.createElement("label");
    hexWrap.className = "color-hex";
    this.hexChip = document.createElement("span");
    this.hexChip.className = "color-hex-chip";
    this.hexInput = document.createElement("input");
    this.hexInput.type = "text";
    this.hexInput.spellcheck = false;
    this.hexInput.maxLength = 7;
    this.hexInput.setAttribute("autocomplete", "off");
    const fmt = document.createElement("span");
    fmt.className = "color-hex-fmt";
    fmt.textContent = "Hex";
    hexWrap.append(this.hexChip, this.hexInput, fmt);
    this.hexInput.addEventListener("change", () => this.commitHex());
    this.hexInput.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); this.commitHex(); this.hexInput.blur(); }
    });

    const menu = document.createElement("div");
    menu.className = "opt-menu color-menu";
    menu.append(swatchRow, this.picker.el, hexWrap);
    const anchor = document.createElement("div");
    anchor.className = "opt-drop";
    anchor.append(this.dropBtn, menu);
    this.el.append(this.label, anchor);
    this.drop = new Popover(this.dropBtn, menu, {
      hover: true,
      busy: () => this.picker.dragging || document.documentElement.classList.contains("eyedropping"),
    });
    this.setTitles(opts.title, opts.presets.map(p => p[1]), opts.noneTitle, opts.customTitle, opts.eyedropperTitle);
  }

  setTitles(title: string, names: string[], noneTitle: string | undefined, customTitle: string, eyedropperTitle = "Pick a color from the screen"): void {
    if (!this.captioned) this.label.textContent = title;
    this.el.setAttribute("aria-label", title);
    this.dropBtn.title = title;
    this.dropBtn.setAttribute("aria-label", title);
    this.hexInput.setAttribute("aria-label", `${title} (hex)`);
    this.swatches.forEach((b, i) => { b.title = names[i] ?? ""; b.setAttribute("aria-label", b.title); });
    if (this.noneBtn && noneTitle !== undefined) { this.noneBtn.title = noneTitle; this.noneBtn.setAttribute("aria-label", noneTitle); }
    this.picker.setLabel(customTitle, eyedropperTitle);
  }

  caption(): HTMLElement {
    this.captioned = true;
    this.label.hidden = false;
    return this.label;
  }

  offerNone(offered: boolean): void {
    if (this.noneBtn) this.noneBtn.hidden = !offered;
  }

  set(color: RgbColor | null): void {
    const hex = color ? rgbToHex(color).toLowerCase() : null;
    this.current = hex;
    this.showHex();
    for (const b of this.swatches) this.mark(b, b.dataset["hex"] === hex);
    if (this.noneBtn) this.mark(this.noneBtn, hex === null);
    if (!this.picker.dragging) this.picker.setHex(hex ?? "#ffffff");
    this.dot.classList.toggle("none", hex === null);
    this.dot.style.background = hex ?? "";
  }

  private choose(color: RgbColor | null): void {
    this.drop.close();
    this.pick(color);
  }

  private pick(color: RgbColor | null): void {
    this.set(color);
    this.opts.onPick(color);
  }

  private mark(b: HTMLButtonElement, on: boolean): void {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }

  private commitHex(): void {
    const c = parseHex(this.hexInput.value);
    if (c) this.pick(c);
    else this.showHex();
  }

  private showHex(): void {
    this.hexInput.value = this.current ? this.current.toUpperCase() : "";
    this.hexInput.placeholder = this.current ? "" : "—";
    this.hexChip.style.background = this.current ?? "transparent";
    this.hexChip.classList.toggle("none", this.current === null);
  }

  private button(cls: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    return b;
  }
}

export class SliderRow {
  readonly el: HTMLElement;
  private label: HTMLElement;
  private input: HTMLInputElement;
  private value: HTMLElement;

  constructor(min: number, max: number, private unit: string, onChange: (v: number) => void) {
    this.el = document.createElement("label");
    this.el.className = "slider-row";
    this.label = document.createElement("span");
    this.input = document.createElement("input");
    this.input.type = "range";
    this.input.min = String(min);
    this.input.max = String(max);
    this.value = document.createElement("span");
    this.value.className = "slider-row-value";
    this.input.addEventListener("input", () => {
      this.show();
      onChange(Number(this.input.value));
    });
    this.el.append(this.label, this.input, this.value);
  }

  setLabel(text: string): void { this.label.textContent = text; }

  setMin(min: number): void { this.input.min = String(min); }

  set(v: number): void {
    this.input.value = String(Math.round(v));
    this.show();
  }

  private show(): void { this.value.textContent = `${this.input.value}${this.unit}`; }
}

export function hsvToRgb(h: number, s: number, v: number): RgbColor {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return { r: f(5), g: f(3), b: f(1) };
}

export function rgbToHsv({ r, g, b }: RgbColor): [number, number, number] {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, max === 0 ? 0 : d / max, max];
}

export class HsvPicker {
  readonly el: HTMLElement;
  dragging = false;
  private sv: HTMLElement;
  private knob: HTMLElement;
  private hue: HTMLInputElement;
  private h = 0;
  private s = 1;
  private v = 1;

  private dropper: HTMLButtonElement;

  constructor(private onPick: (c: RgbColor) => void, onDropper: (dropper: HTMLElement) => Promise<void>) {
    this.el = document.createElement("div");
    this.el.className = "color-picker";
    this.sv = document.createElement("div");
    this.sv.className = "cp-sv";
    this.sv.tabIndex = 0;
    this.knob = document.createElement("span");
    this.knob.className = "cp-knob";
    this.sv.append(this.knob);
    this.hue = document.createElement("input");
    this.hue.type = "range";
    this.hue.className = "cp-hue";
    this.hue.min = "0";
    this.hue.max = "360";
    this.hue.addEventListener("input", () => { this.h = Number(this.hue.value); this.emit(); });
    this.dropper = document.createElement("button");
    this.dropper.type = "button";
    this.dropper.className = "cp-dropper";
    this.dropper.innerHTML = ICON_EYEDROPPER;
    this.dropper.setAttribute("aria-pressed", "false");
    this.dropper.addEventListener("click", () => {
      if (this.dropper.classList.contains("on")) return;
      this.dropper.classList.add("on");
      this.dropper.setAttribute("aria-pressed", "true");
      void onDropper(this.dropper).finally(() => {
        this.dropper.classList.remove("on");
        this.dropper.setAttribute("aria-pressed", "false");
      });
    });
    const hueLine = document.createElement("div");
    hueLine.className = "cp-hue-line";
    hueLine.append(this.dropper, this.hue);
    this.el.append(this.sv, hueLine);

    this.sv.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      this.dragging = true;
      this.sv.setPointerCapture(e.pointerId);
      this.track(e);
    });
    this.sv.addEventListener("pointermove", (e) => { if (this.dragging) this.track(e); });
    const stop = () => { this.dragging = false; };
    this.sv.addEventListener("pointerup", stop);
    this.sv.addEventListener("pointercancel", stop);
    this.sv.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 0.1 : 0.02;
      const moves: Record<string, [number, number]> = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
      };
      const m = moves[e.key];
      if (!m) return;
      e.preventDefault();
      e.stopPropagation();
      this.s = clamp01(this.s + m[0]);
      this.v = clamp01(this.v + m[1]);
      this.emit();
    });
  }

  setLabel(text: string, dropper: string): void {
    this.sv.setAttribute("aria-label", text);
    this.hue.setAttribute("aria-label", text);
    this.dropper.title = dropper;
    this.dropper.setAttribute("aria-label", dropper);
  }

  setHex(hex: string): void {
    const [h, s, v] = rgbToHsv(hexToRgb(hex));
    if (s > 0 && v > 0) this.h = h;
    this.s = s;
    this.v = v;
    this.paint();
  }

  private track(e: PointerEvent): void {
    const r = this.sv.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return;
    this.s = clamp01((e.clientX - r.left) / r.width);
    this.v = 1 - clamp01((e.clientY - r.top) / r.height);
    this.emit();
  }

  private emit(): void {
    this.paint();
    this.onPick(hsvToRgb(this.h, this.s, this.v));
  }

  private paint(): void {
    this.hue.value = String(Math.round(this.h));
    this.sv.style.setProperty("--cp-hue", `hsl(${this.h} 100% 50%)`);
    this.knob.style.left = `${this.s * 100}%`;
    this.knob.style.top = `${(1 - this.v) * 100}%`;
    this.knob.style.background = rgbToHex(hsvToRgb(this.h, this.s, this.v));
  }
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}
