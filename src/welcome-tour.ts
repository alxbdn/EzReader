import { ICON_CHECK, ICON_MODE_ANNOTATE, ICON_MODE_EDIT, ICON_READ_ALOUD, ICON_SIDEBAR, ICON_TOUR_CHAPTERS, ICON_TOUR_SETTINGS } from "./icons";
import type { Translations } from "./i18n";
import { TABS_PICTURE, WINDOWS_PICTURE } from "./opening-choice";
import type { OpeningMode } from "./settings";

export type TourStep = "start" | "listen" | "annotate" | "edit" | "panel" | "chapters" | "end";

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

interface Box { left: number; top: number; right: number; bottom: number }

const STORAGE_KEY = "ezreader.welcome-tour";
const STEPS: readonly TourStep[] = ["start", "listen", "annotate", "edit", "panel", "chapters", "end"];
const GAP = 18;
const EDGE = 16;

const ICONS: Record<Exclude<TourStep, "end">, string> = {
  start: ICON_TOUR_SETTINGS,
  listen: ICON_READ_ALOUD,
  annotate: ICON_MODE_ANNOTATE,
  edit: ICON_MODE_EDIT,
  panel: ICON_SIDEBAR,
  chapters: ICON_TOUR_CHAPTERS,
};

function boxOf(selector: string, pad: number): Box | null {
  for (const el of document.querySelectorAll<HTMLElement>(selector)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return { left: r.left - pad, top: r.top - pad, right: r.right + pad, bottom: r.bottom + pad };
  }
  return null;
}

function toolBoxes(mode: "annotate" | "edit"): (Box | null)[] {
  return [boxOf(`#context-toolbar .mode-btn[data-mode="${mode}"]`, 2), boxOf("#context-toolbar .tb-tools .tool-seg", 2)];
}

function pagesBox(): Box | null {
  const head = boxOf("#page-sidebar .page-sidebar-header", -3);
  const list = boxOf("#page-sidebar .page-sidebar-list", -3);
  return head && list ? { ...head, bottom: list.bottom } : head;
}

function chaptersBox(): Box | null {
  if (document.querySelector("#page-sidebar .sb-outline-empty")) return null;
  const tree = boxOf("#page-sidebar .sb-outline-body", 2);
  const room = boxOf("#page-sidebar .page-sidebar-outline", -3);
  return tree && room ? { ...tree, top: Math.max(tree.top, room.top), bottom: Math.min(tree.bottom, room.bottom) } : null;
}

export function litBoxes(step: TourStep): Box[] {
  const found = step === "annotate" || step === "edit" ? toolBoxes(step)
    : step === "listen" ? [boxOf("#context-toolbar .read-aloud-opener", 3), boxOf("#viewer-area > .read-aloud-player", 4)]
    : step === "panel" ? [boxOf("#page-sidebar .side-tabs", -3), pagesBox()]
    : step === "chapters" ? [boxOf("#page-sidebar .sb-outline", 3), chaptersBox()]
    : [];
  return found.filter((b): b is Box => b !== null && b.bottom > b.top)
    .map((b) => ({ left: Math.max(2, b.left), top: Math.max(2, b.top), right: Math.min(window.innerWidth - 2, b.right), bottom: Math.min(window.innerHeight - 2, b.bottom) }));
}

export function cardPlace(step: TourStep, lit: readonly Box[], card: { width: number; height: number }, room: { width: number; height: number }, panelRight: number): { left: number; top: number } {
  let left = (room.width - card.width) / 2;
  let top = (room.height - card.height) / 2;
  if (lit.length > 0 && (step === "annotate" || step === "edit")) {
    left = panelRight + GAP;
    top = Math.max(...lit.map((b) => b.bottom)) + GAP;
  } else if (lit.length > 0 && step === "listen") {
    left = Math.min(...lit.map((b) => b.left));
    top = Math.min(...lit.map((b) => b.bottom)) + GAP;
  } else if (lit.length > 0) {
    left = Math.max(...lit.map((b) => b.right)) + GAP;
    top = Math.min(...lit.map((b) => b.top)) + (step === "panel" ? 8 : 0);
  }
  return {
    left: Math.round(Math.max(EDGE, Math.min(left, room.width - card.width - EDGE))),
    top: Math.round(Math.max(EDGE, Math.min(top, room.height - card.height - EDGE))),
  };
}

function outline({ left, top, right, bottom }: Box): string {
  const r = Math.min(8, (right - left) / 2, (bottom - top) / 2);
  return `M${left + r} ${top}H${right - r}a${r} ${r} 0 0 1 ${r} ${r}V${bottom - r}a${r} ${r} 0 0 1 ${-r} ${r}H${left + r}a${r} ${r} 0 0 1 ${-r} ${-r}V${top + r}a${r} ${r} 0 0 1 ${r} ${-r}z`;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = ""): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function paragraph(text: string): HTMLParagraphElement {
  const p = make("p", "tour-text");
  text.split("**").forEach((part, i) => {
    if (part) p.append(i % 2 ? make("b", "", part) : part);
  });
  return p;
}

export class WelcomeTour {
  private root: HTMLElement | null = null;
  private card!: HTMLElement;
  private mask!: SVGSVGElement;
  private steps: readonly TourStep[] = STEPS;
  private index = 0;
  private offered = false;
  private starting = false;
  private never = false;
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

  get seen(): boolean {
    try { return localStorage.getItem(STORAGE_KEY) === "seen"; } catch { return true; }
  }

  async offer(): Promise<void> {
    if (this.offered || this.seen || !this.d.canEdit()) return;
    this.offered = true;
    await this.start();
  }

  async start(): Promise<void> {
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
    this.never = false;
    this.makeDefault = false;
    const canEdit = this.d.canEdit();
    this.steps = STEPS.filter((s) => s === "listen" ? readsAloud : canEdit || (s !== "annotate" && s !== "edit"));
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
    this.d.stage.show(step);
    this.card.className = `tour-card tour-${step}`;
    this.card.replaceChildren(this.progress(), ...(step === "end" ? this.endCard() : [this.header(step), ...this.body(step), this.footer()]));
    this.card.style.animation = "none";
    void this.card.offsetWidth;
    this.card.style.animation = "";
    this.drawn = "";
    this.draw();
    const first = step === "start" ? this.card.querySelector<HTMLElement>(".tour-choice[aria-checked=true], .tour-choice") : null;
    (first ?? this.card.querySelector<HTMLElement>(".tour-next"))?.focus({ preventScroll: true });
  }

  private progress(): HTMLElement {
    const bar = make("div", "tour-progress");
    bar.setAttribute("aria-hidden", "true");
    bar.append(...this.steps.map((_, i) => make("i", i <= this.index ? "on" : "")));
    return bar;
  }

  private header(step: Exclude<TourStep, "end">): HTMLElement {
    const t = this.d.texts();
    const titles: Record<typeof step, string> = {
      start: t.tourStartTitle, listen: t.ttReadAloud ?? "Read aloud", annotate: t.modeAnnotate ?? "Annotate", edit: t.modeEdit ?? "Edit", panel: t.tourPanelTitle, chapters: t.tourChaptersTitle,
    };
    const head = make("div", "tour-head");
    const icon = make("span", "tour-icon");
    icon.innerHTML = ICONS[step];
    const title = make("h2", "", titles[step]);
    title.id = "tour-title";
    head.append(icon, title, make("span", "tour-count", `${this.index + 1} / ${this.steps.length}`));
    return head;
  }

  private body(step: Exclude<TourStep, "end">): HTMLElement[] {
    const t = this.d.texts();
    switch (step) {
      case "start": return this.startBody(t);
      case "listen": return [paragraph(t.tourListenStart), paragraph(t.tourListenSentence), paragraph(t.tourListenPlayer)];
      case "annotate": return [paragraph(t.tourAnnotateText)];
      case "edit": return [paragraph(t.tourEditText)];
      case "panel": return [paragraph(t.tourPanelOpen), paragraph(t.tourPanelReorder), paragraph(t.tourPanelDrag)];
      case "chapters": return [paragraph(t.tourChaptersText)];
    }
  }

  private startBody(t: Translations): HTMLElement[] {
    const chosen = this.d.openingMode();
    const question = make("div", "tour-question");
    const label = make("b", "", t.tourOpenFiles);
    label.id = "tour-question";
    question.append(label);
    if (!chosen) question.append(make("span", "tour-pill", t.tourChoose));

    const cards = make("div", "choice-cards");
    cards.setAttribute("role", "radiogroup");
    cards.setAttribute("aria-labelledby", "tour-question");
    const choices: [OpeningMode, string, string, string][] = [
      ["tabs", t.openingTab ?? "In a tab", t.openingTabHint ?? "Everything in the same window", TABS_PICTURE],
      ["windows", t.openingWindow ?? "In a new window", t.openingWindowHint ?? "One window per document", WINDOWS_PICTURE],
    ];
    cards.append(...choices.map(([mode, name, hint, picture]) => {
      const card = make("button", "ez-card choice-card tour-choice");
      card.type = "button";
      card.dataset["mode"] = mode;
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", String(mode === chosen));
      card.innerHTML = picture;
      card.append(make("span", "ez-card-label", name), make("span", "ez-card-sub", hint));
      card.addEventListener("click", () => {
        this.d.chooseOpening(mode);
        this.render();
        this.card.querySelector<HTMLElement>(`.tour-choice[data-mode="${mode}"]`)?.focus();
      });
      return card;
    }));

    const parts: HTMLElement[] = [paragraph(t.tourStartText), question, cards, make("p", "choice-note", t.tourChange)];
    if (this.asksDefault) {
      const row = this.checkbox("tour-default", this.makeDefault, (on) => { this.makeDefault = on; });
      const text = make("span");
      text.append(make("b", "", t.tourDefault), make("small", "", t.tourDefaultHint));
      row.append(text);
      parts.push(row);
    }
    return parts;
  }

  private checkbox(cls: string, on: boolean, change: (on: boolean) => void): HTMLLabelElement {
    const row = make("label", cls);
    const input = make("input");
    input.type = "checkbox";
    input.checked = on;
    input.addEventListener("change", () => change(input.checked));
    row.append(input);
    return row;
  }

  private button(cls: string, text: string, run: () => void): HTMLButtonElement {
    const b = make("button", cls, text);
    b.type = "button";
    b.addEventListener("click", run);
    return b;
  }

  private footer(): HTMLElement {
    const t = this.d.texts();
    const foot = make("div", "tour-foot");
    const next = this.button("btn btn-destructive tour-next", t.tourNext, () => this.go(this.index + 1));
    if (this.step === "start") {
      if (!this.d.openingMode()) next.setAttribute("aria-disabled", "true");
      foot.append(next);
      return foot;
    }
    if (!this.seen) {
      const never = this.checkbox("tour-never", this.never, (on) => { this.never = on; });
      never.append(t.tourNever);
      foot.append(never);
    }
    foot.append(
      this.button("btn btn-ghost tour-skip", t.tourSkip, () => this.close(this.never)),
      this.button("btn tour-back", t.tourBack, () => this.go(this.index - 1)),
      next,
    );
    return foot;
  }

  private endCard(): HTMLElement[] {
    const t = this.d.texts();
    const badge = make("div", "tour-badge");
    badge.innerHTML = ICON_CHECK;
    const title = make("h2", "", t.tourDoneTitle);
    title.id = "tour-title";
    const parts: HTMLElement[] = [badge, title, paragraph(t.tourDoneText.replace("{menu}", t.menuTools ?? "Tools"))];
    if (this.showsQuickLook) {
      const tip = make("div", "tour-tip");
      const text = make("span");
      text.append(make("b", "", t.tourPreviewTitle), make("small", "", t.tourPreviewText));
      tip.append(make("kbd", "", t.tourSpace), text, make("small", "tour-startup", t.tourPreviewStartup));
      parts.push(tip);
    }
    if (this.makeDefault && this.d.confirmsDefaultReader) parts.push(make("p", "choice-note", t.tourDefaultConfirm));
    parts.push(this.button("btn btn-destructive tour-next", t.tourStart, () => this.close(true)));
    return parts;
  }

  private close(seen: boolean): void {
    if (!this.root) return;
    if (seen) {
      try { localStorage.setItem(STORAGE_KEY, "seen"); } catch {}
    }
    window.removeEventListener("keydown", this.onKey, true);
    cancelAnimationFrame(this.frame);
    this.root.remove();
    document.body.classList.remove("touring");
    this.root = null;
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
    const panelRight = document.getElementById("page-sidebar")?.getBoundingClientRect().right ?? 0;
    const card = { width: this.card.offsetWidth, height: this.card.offsetHeight };
    const state = JSON.stringify([width, height, lit, panelRight, card]);
    if (state === this.drawn) return;
    this.drawn = state;
    const outlines = lit.map(outline);
    this.mask.setAttribute("viewBox", `0 0 ${width} ${height}`);
    this.mask.innerHTML = `<path class="tour-shade" fill-rule="evenodd" d="M0 0H${width}V${height}H0z${outlines.join("")}"/>${outlines.map((d) => `<path class="tour-ring" d="${d}"/>`).join("")}`;
    const at = cardPlace(this.step, lit, card, { width, height }, panelRight);
    this.card.style.left = `${at.left}px`;
    this.card.style.top = `${at.top}px`;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.altKey || document.querySelector(".modal-backdrop:not(.hidden)")) return;
    e.stopImmediatePropagation();
    if (e.key === "Enter" || e.key === " ") return;
    e.preventDefault();
    if (e.key === "Escape") {
      if (this.step === "start") this.nudge();
      else this.close(this.never || this.step === "end");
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
