import type { Translations } from "./i18n";
import { ICON_CHEVRON_DOWN, ICON_CHEVRON_UP, ICON_MOON, ICON_PAGES_1, ICON_PAGES_2, ICON_PAGES_2_EVEN, ICON_SUN } from "./icons";

export type Spread = "1" | "2-odd" | "2-even";

export function nextSpread(s: Spread): Spread {
  return s === "1" ? "2-odd" : s === "2-odd" ? "2-even" : "1";
}

const SPREAD_ICON: Record<Spread, string> = { "1": ICON_PAGES_1, "2-odd": ICON_PAGES_2, "2-even": ICON_PAGES_2_EVEN };
const NEXT_TITLE: Record<Spread, [keyof Translations, string]> = {
  "1": ["ttPages2", "Two pages (odd on left)"],
  "2-odd": ["ttPages2Even", "Two pages (even on left)"],
  "2-even": ["ttPages1", "One page per row"],
};

function button(cls: string, html: string): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.innerHTML = html;
  return b;
}

function text(t: Translations | null, key: keyof Translations, fallback: string): string {
  const v = t?.[key];
  return typeof v === "string" ? v : fallback;
}

export class PagesButton {
  readonly el = button("icon-btn tb-pages", ICON_PAGES_1);
  private spread: Spread = "1";
  private t: Translations | null = null;

  constructor(onPick: (next: Spread) => void) {
    this.el.addEventListener("click", () => onPick(nextSpread(this.spread)));
    this.show("1");
  }

  get state(): Spread { return this.spread; }

  show(spread: Spread): void {
    this.spread = spread;
    this.el.innerHTML = SPREAD_ICON[spread];
    this.el.dataset["cols"] = spread;
    const [key, fallback] = NEXT_TITLE[spread];
    this.el.title = text(this.t, key, fallback);
    this.el.setAttribute("aria-label", this.el.title);
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.show(this.spread);
  }
}

export interface ZoomActions {
  step(dir: 1 | -1): void;
  set(percent: number): void;
  real(): void;
}

export class ZoomControl {
  readonly el = document.createElement("div");
  readonly label = button("zoom-label", "100 %");
  private readonly input = document.createElement("input");
  private readonly up = button("zoom-stack-btn", ICON_CHEVRON_UP);
  private readonly down = button("zoom-stack-btn", ICON_CHEVRON_DOWN);
  private readonly realBtn = button("icon-btn text-icon-btn tb-real", "1:1");
  private percent = 100;

  constructor(private readonly actions: ZoomActions, private readonly range: { min: number; max: number }) {
    this.el.className = "toolbar-segment zoom-control";
    this.input.type = "text";
    this.input.className = "zoom-input";
    this.input.hidden = true;
    this.input.inputMode = "numeric";
    const stack = document.createElement("span");
    stack.className = "zoom-stack";
    stack.append(this.up, this.down);
    this.el.append(this.label, this.input, stack, this.realBtn);

    this.label.addEventListener("click", () => this.startEdit());
    this.input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { this.commit(); this.endEdit(); }
      else if (e.key === "Escape") this.endEdit();
    });
    this.input.addEventListener("blur", () => this.endEdit());
    this.up.addEventListener("click", () => actions.step(1));
    this.down.addEventListener("click", () => actions.step(-1));
    this.realBtn.addEventListener("click", () => actions.real());
    this.applyTranslations(null);
  }

  show(percent: number): void {
    this.percent = Math.round(percent);
    this.label.textContent = `${this.percent} %`;
  }

  applyTranslations(t: Translations | null): void {
    this.label.title = text(t, "ttZoomLabel", "Click to type a zoom level (Ctrl+0 resets it)");
    this.input.title = text(t, "ttZoomInput", "Zoom (free input)");
    this.up.title = text(t, "ttZoomIn", "Zoom in (Ctrl++)");
    this.down.title = text(t, "ttZoomOut", "Zoom out (Ctrl+−)");
    this.realBtn.title = text(t, "ttRealSize", "Real size (1:1)");
    for (const b of [this.up, this.down, this.realBtn]) b.setAttribute("aria-label", b.title);
  }

  private startEdit(): void {
    this.input.value = String(this.percent);
    this.label.hidden = true;
    this.input.hidden = false;
    this.input.focus();
    this.input.select();
  }

  private endEdit(): void {
    if (this.input.hidden) return;
    this.input.hidden = true;
    this.label.hidden = false;
  }

  private commit(): void {
    const pct = parseFloat(this.input.value.replace("%", "").trim());
    if (Number.isNaN(pct) || pct < this.range.min * 100 || pct > this.range.max * 100) return;
    this.show(pct);
    this.actions.set(Math.round(pct));
  }
}

export class ThemeSwitch {
  readonly el = button("theme-switch", "");

  constructor(onToggle: (dark: boolean) => void) {
    this.el.setAttribute("role", "switch");
    this.el.innerHTML =
      `<span class="theme-switch-icon sun" aria-hidden="true">${ICON_SUN}</span>` +
      `<span class="theme-switch-icon moon" aria-hidden="true">${ICON_MOON}</span>` +
      `<span class="theme-switch-knob" aria-hidden="true"></span>`;
    this.el.addEventListener("click", () => onToggle(!isDarkTheme()));
    this.sync();
    if (typeof MutationObserver !== "undefined") {
      new MutationObserver(() => this.sync()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }
    this.applyTranslations(null);
  }

  sync(): void {
    const dark = isDarkTheme();
    this.el.classList.toggle("on", dark);
    this.el.setAttribute("aria-checked", String(dark));
  }

  applyTranslations(t: Translations | null): void {
    this.el.title = text(t, "ttDarkTheme", "Dark theme");
    this.el.setAttribute("aria-label", this.el.title);
  }
}

export function isDarkTheme(): boolean {
  return document.documentElement.dataset["theme"] === "dark";
}
