import type { Translations } from "./i18n";
import { scopePages, type PageScope, type ScopePages } from "./adjust-view";
import { ICON_ROTATE_LEFT, ICON_ROTATE_PAGE, ICON_ROTATE_RIGHT } from "./icons";

type Key = keyof Translations;

export function defaultRotateScope(p: ScopePages): PageScope {
  return p.selection.length > 0 ? "selection" : "this";
}

export class RotateMenu {
  readonly el: HTMLElement;
  readonly button: HTMLButtonElement;
  private readonly pop: HTMLElement;
  private readonly scopeSeg: HTMLElement;
  private readonly scopeBtns = new Map<PageScope, HTMLButtonElement>();
  private readonly turnBtns: [HTMLButtonElement, Key, string, number][] = [];
  private readonly label: HTMLElement;
  private scope: PageScope = "this";
  private pages: ScopePages = { current: 1, selection: [], total: 1 };
  private t: Partial<Translations> = {};

  constructor(
    private readonly canOpen: () => boolean,
    private readonly where: () => ScopePages | null,
    private readonly rotate: (pages: number[], quarterTurns: number) => void,
  ) {
    this.el = document.createElement("div");
    this.el.className = "rotate-wrap";

    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "tool-btn";
    this.button.dataset["tool"] = "rotate";
    this.button.innerHTML = ICON_ROTATE_PAGE;
    this.button.setAttribute("aria-haspopup", "true");
    this.button.setAttribute("aria-expanded", "false");
    this.label = document.createElement("span");
    this.button.append(this.label);
    this.button.addEventListener("click", () => this.toggle());

    this.pop = document.createElement("div");
    this.pop.className = "rotate-pop";
    this.pop.setAttribute("role", "dialog");

    this.scopeSeg = document.createElement("div");
    this.scopeSeg.className = "toolbar-segment rotate-scope";
    this.scopeSeg.setAttribute("role", "group");
    for (const scope of ["this", "selection", "all"] as PageScope[]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tool-btn";
      b.dataset["scope"] = scope;
      b.addEventListener("click", () => { this.scope = scope; this.sync(); });
      this.scopeBtns.set(scope, b);
      this.scopeSeg.append(b);
    }

    const turns = document.createElement("div");
    turns.className = "rotate-turns";
    for (const [icon, key, fb, quarterTurns] of [
      [ICON_ROTATE_LEFT, "sbRotateLeft", "Rotate left", -1],
      [ICON_ROTATE_RIGHT, "ctxRotateRight", "Rotate right", 1],
    ] as [string, Key, string, number][]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn adj-btn";
      b.dataset["turn"] = String(quarterTurns);
      b.innerHTML = icon;
      b.append(document.createElement("span"));
      b.addEventListener("click", () => this.turn(quarterTurns));
      this.turnBtns.push([b, key, fb, quarterTurns]);
      turns.append(b);
    }

    this.pop.append(this.scopeSeg, turns);
    this.el.append(this.button, this.pop);

    document.addEventListener("mousedown", (e) => {
      if (this.isOpen && !this.el.contains(e.target as Node)) this.close();
    }, true);
    document.addEventListener("keydown", (e) => {
      if (this.isOpen && e.key === "Escape") { this.close(); this.button.focus(); }
    });
    this.setTranslations({});
  }

  get isOpen(): boolean { return this.pop.classList.contains("open"); }

  setTranslations(t: Partial<Translations>): void {
    this.t = t;
    this.label.textContent = this.tr("toolRotate", "Rotate");
    this.button.title = this.label.textContent;
    this.scopeSeg.setAttribute("aria-label", this.tr("pagesScope", "Pages"));
    for (const [b, key, fb, quarterTurns] of this.turnBtns) {
      const text = this.tr(key, fb);
      b.querySelector("span")!.textContent = text;
      b.title = `${text} (${quarterTurns > 0 ? "Ctrl+R" : "Ctrl+Shift+R"})`;
    }
    this.sync();
  }

  toggle(): void {
    if (this.isOpen) this.close(); else this.open();
  }

  open(): void {
    const where = this.where();
    if (!where || !this.canOpen()) return;
    this.pages = where;
    this.scope = defaultRotateScope(where);
    this.sync();
    this.pop.classList.add("open");
    this.button.classList.add("active");
    this.button.setAttribute("aria-expanded", "true");
  }

  close(): void {
    this.pop.classList.remove("open");
    this.button.classList.remove("active");
    this.button.setAttribute("aria-expanded", "false");
  }

  private turn(quarterTurns: number): void {
    const where = this.where();
    if (!where) { this.close(); return; }
    this.pages = where;
    if (this.scope === "selection" && where.selection.length === 0) this.scope = "this";
    this.sync();
    this.rotate(scopePages(this.scope, where), quarterTurns);
  }

  private sync(): void {
    const p = this.pages;
    const labels: Record<PageScope, string> = {
      this: this.tr("scopeThis", "This one"),
      selection: this.tr("scopeSelection", "Selection ({n})").replace("{n}", String(p.selection.length)),
      all: this.tr("scopeAll", "All ({n})").replace("{n}", String(p.total)),
    };
    for (const [k, b] of this.scopeBtns) {
      b.textContent = labels[k];
      b.classList.toggle("active", k === this.scope);
      b.setAttribute("aria-pressed", String(k === this.scope));
    }
    this.scopeBtns.get("selection")!.hidden = p.selection.length === 0;
    this.scopeBtns.get("all")!.hidden = p.total < 2;
    this.scopeSeg.hidden = p.total < 2;
  }

  private tr(key: Key, fb: string): string {
    const v = this.t[key];
    return typeof v === "string" ? v : fb;
  }
}
