import type { TocEntry } from "./epub-book";
import { ICON_CHEVRON_RIGHT } from "./icons";
import { FoldingSection } from "./panel-section";

interface Row {
  entry: TocEntry;
  parents: number[];
  el: HTMLElement;
  toggle: HTMLButtonElement | null;
}

export class ContentsTree {
  private readonly section = new FoldingSection("contents");
  readonly el = this.section.el;
  private readonly list = document.createElement("nav");
  private rows: Row[] = [];
  private readonly closed = new Set<number>();
  private current = -1;

  constructor(private readonly picked: (entry: TocEntry) => void) {
    this.list.className = "epub-toc-list contents-tree";
    this.el.append(this.list);
  }

  setTitle(title: string): void {
    this.section.label.textContent = title;
    this.list.setAttribute("aria-label", title);
  }

  show(entries: readonly TocEntry[]): void {
    this.closed.clear();
    this.current = -1;
    this.rows = [];
    const open: number[] = [];
    entries.forEach((entry, i) => {
      while (open.length > 0 && entries[open.at(-1)!]!.depth >= entry.depth) open.pop();
      const hasChildren = (entries[i + 1]?.depth ?? -1) > entry.depth;
      this.rows.push(this.row(entry, i, [...open], hasChildren));
      open.push(i);
    });
    const roots = this.rows.filter((r) => r.parents.length === 0);
    this.rows.forEach((r, i) => { if (r.toggle && !(roots.length === 1 && r === roots[0])) this.closed.add(i); });
    this.list.replaceChildren(...this.rows.map((r) => r.el));
    this.el.hidden = entries.length === 0;
    this.refresh();
  }

  setCurrent(index: number): void {
    if (index === this.current) return;
    this.current = index;
    this.refresh();
    const shown = this.rows[this.shownFor(index)];
    if (shown) shown.el.scrollIntoView({ block: "nearest" });
  }

  private row(entry: TocEntry, index: number, parents: number[], hasChildren: boolean): Row {
    const el = document.createElement("div");
    el.className = "contents-row";
    el.style.setProperty("--depth", String(Math.min(parents.length, 5)));
    let toggle: HTMLButtonElement | null = null;
    if (hasChildren) {
      toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "contents-toggle";
      toggle.innerHTML = ICON_CHEVRON_RIGHT;
      toggle.setAttribute("aria-label", entry.label);
      toggle.addEventListener("click", () => {
        if (!this.closed.delete(index)) this.closed.add(index);
        this.refresh();
      });
      el.append(toggle);
    }
    const link = document.createElement("button");
    link.type = "button";
    link.className = "contents-entry";
    link.textContent = entry.label;
    link.title = entry.label;
    link.addEventListener("click", () => this.picked(entry));
    el.append(link);
    return { entry, parents, el, toggle };
  }

  private shownFor(index: number): number {
    return this.rows[index]?.parents.find((p) => this.closed.has(p)) ?? index;
  }

  private refresh(): void {
    const shown = this.shownFor(this.current);
    this.rows.forEach(({ el, parents, toggle }, i) => {
      el.hidden = parents.some((p) => this.closed.has(p));
      el.classList.toggle("current", i === shown);
      if (i === shown) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
      toggle?.setAttribute("aria-expanded", String(!this.closed.has(i)));
    });
  }
}
