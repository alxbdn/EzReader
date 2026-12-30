import type { Translations } from "./i18n";
import { ICON_MOON, ICON_PAGES_1, ICON_PAGES_2, ICON_PAGES_2_EVEN, ICON_SUN } from "./icons";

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
  get icon(): string { return SPREAD_ICON[this.spread]; }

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
  wheel(px: number): void;
  set(percent: number): void;
}

export class ZoomControl {
  readonly el = document.createElement("div");
  readonly label = button("zoom-label", "100 %");
  private readonly input = document.createElement("input");
  private percent = 100;

  constructor(private readonly actions: ZoomActions, private readonly range: { min: number; max: number }) {
    this.el.className = "toolbar-segment zoom-control";
    this.input.type = "text";
    this.input.className = "zoom-input";
    this.input.hidden = true;
    this.input.inputMode = "numeric";
    this.el.append(this.label, this.input);

    this.el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const px = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
      if (px !== 0) actions.wheel(px);
    }, { passive: false });
    this.label.addEventListener("click", () => actions.set(100));
    this.label.addEventListener("dblclick", () => this.startEdit());
    this.input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { this.commit(); this.endEdit(); }
      else if (e.key === "Escape") this.endEdit();
    });
    this.input.addEventListener("blur", () => this.endEdit());
    this.applyTranslations(null);
  }

  show(percent: number): void {
    this.percent = Math.round(percent);
    this.label.textContent = `${this.percent} %`;
  }

  applyTranslations(t: Translations | null): void {
    this.label.title = text(t, "ttZoomLabel", "Scroll to zoom\nClick for 100 % · Double-click to type a level");
    this.input.title = text(t, "ttZoomInput", "Zoom (free input)");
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
  readonly el = button("icon-btn tb-square tb-toggle theme-switch", "");
  private t: Translations | null = null;
  private dark: boolean | null = null;

  constructor(onToggle: (dark: boolean) => void) {
    this.el.addEventListener("click", () => onToggle(!isDarkTheme()));
    if (typeof MutationObserver !== "undefined") {
      new MutationObserver(() => this.sync()).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }
    this.sync();
  }

  sync(): void {
    const dark = isDarkTheme();
    if (dark !== this.dark) this.el.innerHTML = dark ? ICON_MOON : ICON_SUN;
    this.dark = dark;
    this.el.title = dark
      ? text(this.t, "ttToLightTheme", "Dark theme. Click to switch to light")
      : text(this.t, "ttToDarkTheme", "Light theme. Click to switch to dark");
    this.el.setAttribute("aria-label", this.el.title);
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.sync();
  }
}

export function isDarkTheme(): boolean {
  return document.documentElement.dataset["theme"] === "dark";
}
