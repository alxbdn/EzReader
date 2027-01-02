import type { Translations } from "./i18n";
import { ICON_CHECK } from "./icons";
import { TABS_PICTURE, WINDOWS_PICTURE } from "./opening-choice";
import type { OpeningMode } from "./settings";

export type TourStep = "start" | "news" | "open" | "browse" | "home" | "listen" | "fill" | "annotate" | "marks" | "edit" | "pages" | "end";

export interface TourStage {
  enter(): void;
  show(step: TourStep): void;
  leave(): void;
}

export interface WelcomeTourDeps {
  texts(): Translations;
  openingMode(): OpeningMode | null;
  chooseOpening(mode: OpeningMode): void;
  isDefaultReader(): Promise<boolean>;
  setDefaultReader(): Promise<void>;
  confirmsDefaultReader: boolean;
  quickLookAvailable(): Promise<boolean>;
  readAloudAvailable(): Promise<boolean>;
  canEdit(): boolean;
  stage: TourStage;
}

export interface Box { left: number; top: number; right: number; bottom: number }

interface LitBox extends Box { radius: number; panel?: boolean }

const STORAGE_KEY = "ezreader.welcome-tour";
const EDITION = "2";
const STEPS: readonly TourStep[] = ["open", "browse", "home", "listen", "fill", "annotate", "marks", "edit", "pages", "end"];
const CHANGES_THE_FILE: ReadonlySet<TourStep> = new Set(["fill", "annotate", "edit", "pages"]);
const GAP = 18;
const EDGE = 16;
const PANEL_MARGIN = 3;
const PANEL_RADIUS = 24;

const BUTTONS: Partial<Record<TourStep, string>> = {
  open: '.ws-tabs [aria-haspopup="menu"]',
  home: ".ws-home",
  listen: "#context-toolbar .read-aloud-opener",
  fill: '#context-toolbar [data-action="find-fields"]',
  annotate: '#context-toolbar .mode-btn[data-mode="annotate"]',
  edit: '#context-toolbar .mode-btn[data-mode="edit"]',
};

const PARTS: Partial<Record<TourStep, string>> = {
  browse: ".ws-tab",
  listen: "#viewer-area > .read-aloud-player",
  annotate: "#context-toolbar .tb-tools .toolbar-segment.tool-seg",
  edit: "#context-toolbar .tb-tools .edit-tools > .toolbar-segment",
};

const SECTIONS: Partial<Record<TourStep, string>> = {
  browse: "#page-sidebar > .side-tabs",
  marks: "#page-sidebar > :is(.sb-bookmarks, .sb-annotations)",
  pages: "#page-sidebar > .sb-pages",
};

const isShown = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };

function shownOf(selector: string | undefined): HTMLElement[] {
  return selector ? [...document.querySelectorAll<HTMLElement>(selector)].filter(isShown) : [];
}

function isInTabBar(el: HTMLElement): boolean {
  const bar = el.closest(".ws-list")?.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  return !bar || (r.left >= bar.left - 1 && r.right <= bar.right + 1);
}

function partBox(el: HTMLElement): LitBox {
  const r = el.getBoundingClientRect();
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  return { left: r.left + 0.5, top: r.top + 0.5, right: r.right - 0.5, bottom: r.bottom - 0.5, radius: Math.max(0, radius - 0.5) };
}

function panelBox(sections: readonly HTMLElement[]): LitBox[] {
  const panel = document.getElementById("page-sidebar")?.getBoundingClientRect();
  if (!panel || sections.length === 0) return [];
  const rects = sections.map((el) => el.getBoundingClientRect());
  return [{
    left: panel.left + PANEL_MARGIN,
    top: Math.min(...rects.map((r) => r.top)) + 2,
    right: panel.right - PANEL_MARGIN - 1,
    bottom: Math.min(Math.max(...rects.map((r) => r.bottom)) - 2, panel.bottom - PANEL_MARGIN),
    radius: PANEL_RADIUS,
    panel: true,
  }];
}

function litBoxes(step: TourStep): LitBox[] {
  return [...shownOf(PARTS[step]).filter(isInTabBar).map(partBox), ...panelBox(shownOf(SECTIONS[step]))].filter((b) => b.right > b.left && b.bottom > b.top);
}

export function cardPlace(target: Box | null, lit: readonly Box[], beside: Box | null, card: { width: number; height: number }, room: { width: number; height: number }, panelRight: number): { left: number; top: number } {
  let left = (room.width - card.width) / 2;
  let top = (room.height - card.height) / 2;
  if (beside) {
    left = beside.right + GAP;
    top = beside.top + 8;
  } else if (target) {
    const under = lit.filter((b) => b.top >= target.bottom && b.left < target.right);
    left = under.length > 0 ? panelRight + GAP : target.left;
    top = Math.max(target.bottom, ...under.map((b) => b.bottom)) + GAP;
  }
  return {
    left: Math.round(Math.max(EDGE, Math.min(left, room.width - card.width - EDGE))),
    top: Math.round(Math.max(EDGE, Math.min(top, room.height - card.height - EDGE))),
  };
}

function squircle({ left, top, right, bottom, radius }: LitBox): string {
  const r = Math.min(radius, (right - left) / 2, (bottom - top) / 2);
  const bend = (v: number): number => Math.sign(v) * Math.sqrt(Math.abs(v));
  const corners = [[right - r, top + r, -90], [right - r, bottom - r, 0], [left + r, bottom - r, 90], [left + r, top + r, 180]] as const;
  const points = corners.flatMap(([x, y, from]) => Array.from({ length: 31 }, (_, i) => {
    const angle = ((from + i * 3) * Math.PI) / 180;
    return `${(x + r * bend(Math.cos(angle))).toFixed(2)} ${(y + r * bend(Math.sin(angle))).toFixed(2)}`;
  }));
  return `M${points.join("L")}z`;
}

function outline(box: LitBox): string {
  if (box.panel) return squircle(box);
  const { left, top, right, bottom } = box;
  const r = Math.min(box.radius, (right - left) / 2, (bottom - top) / 2);
  return `M${left + r} ${top}H${right - r}a${r} ${r} 0 0 1 ${r} ${r}V${bottom - r}a${r} ${r} 0 0 1 ${-r} ${r}H${left + r}a${r} ${r} 0 0 1 ${-r} ${-r}V${top + r}a${r} ${r} 0 0 1 ${r} ${-r}z`;
}

function redCopy(button: HTMLElement): HTMLElement {
  const copy = make("div", "tour-target");
  const inside = button.cloneNode(true) as HTMLElement;
  const copies = inside.querySelectorAll<HTMLElement | SVGElement>("*");
  button.querySelectorAll("*").forEach((el, i) => {
    const twin = copies[i]!;
    if (el instanceof SVGSVGElement) {
      const r = el.getBoundingClientRect();
      twin.style.width = `${r.width}px`;
      twin.style.height = `${r.height}px`;
    } else if (el instanceof HTMLElement && !isShown(el)) twin.style.display = "none";
  });
  copy.append(...inside.childNodes);
  const r = button.getBoundingClientRect();
  const look = getComputedStyle(button);
  Object.assign(copy.style, {
    left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    borderRadius: look.borderTopLeftRadius, columnGap: look.columnGap, fontSize: look.fontSize, fontWeight: look.fontWeight,
  });
  return copy;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

export class WelcomeTour {
  private root: HTMLElement | null = null;
  private card!: HTMLElement;
  private mask!: SVGSVGElement;
  private target: HTMLElement | null = null;
  private steps: readonly TourStep[] = STEPS;
  private index = 0;
  private offered = false;
  private starting = false;
  private makeDefault = false;
  private asksDefault = false;
  private showsQuickLook = false;
  private frame = 0;
  private drawn = "";
  private previousFocus: HTMLElement | null = null;
  private whenClosed: Promise<void> = Promise.resolve();
  private announceClosed: () => void = () => {};

  constructor(private readonly d: WelcomeTourDeps) {}

  get isOpen(): boolean { return this.root !== null; }

  get closed(): Promise<void> { return this.whenClosed; }

  private get stored(): string | null {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return EDITION; }
  }

  async offer(): Promise<void> {
    const { stored } = this;
    if (this.offered || stored === EDITION || !this.d.canEdit()) return;
    this.offered = true;
    await this.start(stored === null ? "start" : "news");
  }

  async start(first: "start" | "news" = "start"): Promise<void> {
    if (this.isOpen || this.starting) return;
    this.starting = true;
    const [isDefault, quickLook, readsAloud] = await Promise.all([
      this.d.isDefaultReader().catch(() => true),
      this.d.quickLookAvailable().catch(() => false),
      this.d.readAloudAvailable().catch(() => false),
    ]);
    this.starting = false;
    this.asksDefault = !isDefault;
    this.showsQuickLook = quickLook;
    this.makeDefault = false;
    const canEdit = this.d.canEdit();
    this.steps = [first, ...STEPS.filter((s) => s === "listen" ? readsAloud : canEdit || !CHANGES_THE_FILE.has(s))];
    this.index = 0;
    this.whenClosed = new Promise((resolve) => { this.announceClosed = resolve; });
    this.previousFocus = document.activeElement as HTMLElement | null;
    this.mount();
    this.d.stage.enter();
    this.render();
    window.addEventListener("keydown", this.onKey, true);
    this.follow();
  }

  nudge(): void {
    this.card.classList.remove("tour-nudge");
    void this.card.offsetWidth;
    this.card.classList.add("tour-nudge");
  }

  private get step(): TourStep { return this.steps[this.index]!; }

  private mount(): void {
    this.root = make("div", "tour");
    this.mask = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    this.mask.classList.add("tour-mask");
    this.mask.setAttribute("aria-hidden", "true");
    this.card = make("div", "tour-card");
    this.card.tabIndex = -1;
    this.card.setAttribute("role", "dialog");
    this.card.setAttribute("aria-modal", "true");
    this.card.setAttribute("aria-labelledby", "tour-title");
    const shield = make("div", "tour-shield");
    shield.style.top = `${document.getElementById("menubar-row")?.getBoundingClientRect().bottom ?? 0}px`;
    this.root.append(this.mask, shield, this.card);
    document.body.classList.add("touring");
    document.body.append(this.root);
  }

  private go(index: number): void {
    if (this.step === "start" && index > 0 && !this.d.openingMode()) { this.nudge(); return; }
    this.index = index;
    this.render();
  }

  private render(): void {
    const { step } = this;
    document.body.dataset["tour"] = step;
    this.d.stage.show(step);
    this.card.className = `tour-card tour-${step}`;
    this.card.replaceChildren(this.progress(), ...(step === "end" ? this.endCard() : [...this.content(step), this.footer(step)]));
    this.card.style.animation = "none";
    void this.card.offsetWidth;
    this.card.style.animation = "";
    this.drawn = "";
    this.draw();
    const first = step === "start" ? ".tour-choice[aria-checked=true], .tour-choice" : ".tour-next";
    (step === "news" ? this.card : this.card.querySelector<HTMLElement>(first))?.focus({ preventScroll: true });
  }

  private progress(): HTMLElement {
    const bar = make("div", "tour-progress");
    bar.setAttribute("aria-hidden", "true");
    bar.append(...this.steps.map((_, i) => make("i", i <= this.index ? "on" : "")));
    return bar;
  }

  private content(step: Exclude<TourStep, "end">): HTMLElement[] {
    const t = this.d.texts();
    const texts: Record<Exclude<TourStep, "end">, readonly [string, string]> = {
      start: [t.tourFilesTitle, ""],
      news: [t.tourNewsTitle, t.tourNewsText],
      open: [t.tourOpenTitle, t.tourOpenText],
      browse: [t.tourBrowseTitle, t.tourBrowseText],
      home: [t.tourHomeTitle, t.tourHomeText],
      listen: [t.tourListenTitle, t.tourListenText],
      fill: [t.tourFillTitle, t.tourFillText],
      annotate: [t.tourWriteTitle, t.tourWriteText],
      marks: [t.tourMarksTitle, t.tourMarksText],
      edit: [t.tourEditTitle, t.tourEditText],
      pages: [t.tourPagesTitle, t.tourPagesText],
    };
    const [title, line] = texts[step];
    const heading = make("h2", "", title);
    heading.id = "tour-title";
    const parts: HTMLElement[] = [heading];
    if (line) parts.push(make("p", "tour-text", line));
    if (step === "start") parts.push(...this.startBody(t));
    return parts;
  }

  private endCard(): HTMLElement[] {
    const t = this.d.texts();
    const badge = make("div", "tour-badge");
    badge.innerHTML = ICON_CHECK;
    const title = make("h2", "", t.tourDoneTitle);
    title.id = "tour-title";
    const parts: HTMLElement[] = [badge, title, make("p", "tour-text", t.tourDoneText.replace("{menu}", t.menuTools ?? "Tools"))];
    if (this.showsQuickLook) {
      const tip = make("div", "tour-tip");
      const text = make("span");
      text.append(make("b", "", t.tourPreviewTitle), make("small", "", t.tourPreviewText));
      tip.append(make("kbd", "", t.tourSpace), text, make("small", "tour-startup", t.tourPreviewStartup));
      parts.push(tip);
    }
    if (this.makeDefault && this.d.confirmsDefaultReader) parts.push(make("p", "choice-note", t.tourDefaultConfirm));
    parts.push(this.button("btn btn-destructive tour-next", t.tourStart, () => this.close()));
    return parts;
  }

  private startBody(t: Translations): HTMLElement[] {
    const chosen = this.d.openingMode();
    const cards = make("div", "choice-cards");
    cards.setAttribute("role", "radiogroup");
    cards.setAttribute("aria-labelledby", "tour-title");
    const choices: [OpeningMode, string, string][] = [
      ["tabs", t.openingTab ?? "In a tab", TABS_PICTURE],
      ["windows", t.openingWindow ?? "In a new window", WINDOWS_PICTURE],
    ];
    cards.append(...choices.map(([mode, name, picture]) => {
      const card = make("button", "ez-card choice-card tour-choice");
      card.type = "button";
      card.dataset["mode"] = mode;
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", String(mode === chosen));
      card.innerHTML = picture;
      card.append(make("span", "ez-card-label", name));
      card.addEventListener("click", () => {
        this.d.chooseOpening(mode);
        this.render();
        this.card.querySelector<HTMLElement>(`.tour-choice[data-mode="${mode}"]`)?.focus();
      });
      return card;
    }));

    return this.asksDefault ? [cards, this.defaultReader(t)] : [cards];
  }

  private defaultReader(t: Translations): HTMLLabelElement {
    const row = make("label", "tour-default");
    const input = make("input");
    input.type = "checkbox";
    input.checked = this.makeDefault;
    input.addEventListener("change", () => { this.makeDefault = input.checked; });
    row.append(input, make("span", "", t.welcomeDefaultReader ?? "Default PDF reader"));
    return row;
  }

  private button(cls: string, text: string, run: () => void): HTMLButtonElement {
    const b = make("button", cls, text);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }

  private footer(step: Exclude<TourStep, "end">): HTMLElement {
    const t = this.d.texts();
    const foot = make("div", "tour-foot");
    const next = this.button("btn btn-destructive tour-next", step === "news" ? t.tourShow : t.tourNext, () => this.go(this.index + 1));
    if (step === "start" && !this.d.openingMode()) next.setAttribute("aria-disabled", "true");
    if (step !== "start") foot.append(this.button("btn btn-ghost tour-skip", t.tourSkip, () => this.close()));
    if (this.index > 0) foot.append(this.button("btn tour-back", t.tourBack, () => this.go(this.index - 1)));
    foot.append(next);
    return foot;
  }

  private close(): void {
    if (!this.root) return;
    try { localStorage.setItem(STORAGE_KEY, EDITION); } catch {}
    window.removeEventListener("keydown", this.onKey, true);
    cancelAnimationFrame(this.frame);
    this.root.remove();
    document.body.classList.remove("touring");
    delete document.body.dataset["tour"];
    this.root = this.target = null;
    this.d.stage.leave();
    this.previousFocus?.focus?.({ preventScroll: true });
    if (this.makeDefault) void this.d.setDefaultReader().catch(() => {});
    this.announceClosed();
  }

  private follow = (): void => {
    if (!this.root) return;
    this.draw();
    this.frame = requestAnimationFrame(this.follow);
  };

  private draw(): void {
    const { innerWidth: width, innerHeight: height } = window;
    const lit = litBoxes(this.step);
    const button = shownOf(BUTTONS[this.step])[0] ?? null;
    const at = button ? partBox(button) : null;
    const panelRight = document.getElementById("page-sidebar")?.getBoundingClientRect().right ?? 0;
    const card = { width: this.card.offsetWidth, height: this.card.offsetHeight };
    const state = JSON.stringify([width, height, lit, at, button?.textContent, panelRight, card]);
    if (state === this.drawn) return;
    this.drawn = state;
    const outlines = lit.map(outline);
    this.mask.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.mask.innerHTML = `<path class="tour-shade" fill-rule="evenodd" d="M0 0H${width}V${height}H0z${outlines.join("")}"/>${outlines.map((d) => `<path class="${this.step === "listen" ? "tour-lit" : "tour-lit tour-lift"}" d="${d}"/>`).join("")}`;
    this.target?.remove();
    this.target = button ? redCopy(button) : null;
    if (this.target) this.card.before(this.target);
    const place = cardPlace(at, lit, lit.find((b) => b.panel) ?? null, card, { width, height }, panelRight);
    this.card.style.left = `${place.left}px`;
    this.card.style.top = `${place.top}px`;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.altKey || document.querySelector(".modal-backdrop:not(.hidden)")) return;
    e.stopImmediatePropagation();
    if (e.key === "Enter" && document.activeElement === this.card) this.go(this.index + 1);
    else if (e.key === "Enter" || e.key === " ") return;
    e.preventDefault();
    if (e.key === "Escape") {
      if (this.step === "start") this.nudge();
      else this.close();
    } else if (e.key === "Tab") {
      this.moveFocus([...this.card.querySelectorAll<HTMLElement>("button, input")], e.shiftKey ? -1 : 1);
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      const by = e.key === "ArrowRight" ? 1 : -1;
      if (this.step === "start") this.moveFocus([...this.card.querySelectorAll<HTMLElement>(".tour-choice")], by);
      else if (this.steps[this.index + by]) this.go(this.index + by);
    }
  };

  private moveFocus(items: HTMLElement[], by: number): void {
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[at < 0 ? 0 : (at + by + items.length) % items.length]?.focus();
  }
}
