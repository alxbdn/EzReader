import { describeAnnotation } from "./annotation-label";
import type { Translations } from "./i18n";
import { ICON_TRASH } from "./icons";
import type { Annotation, HighlightAnnotation } from "./models";
import { FoldingSection } from "./panel-section";

const ROW_PITCH = 34;
const ROWS_SHOWN = 5;
const ROWS_AROUND = 8;

export interface AnnotationListHooks {
  list(): Annotation[];
  selected(): Annotation | null;
  locked(): boolean;
  pick(ann: Annotation): void;
  remove(ann: Annotation): void;
  textUnder(ann: HighlightAnnotation): Promise<string>;
}

const EXAMPLE: HighlightAnnotation = { kind: "highlight", page: 1, x: 0, y: 0, width: 0, height: 0, rects: [], color: { r: 1, g: 1, b: 0 }, opacity: 1 };

const topOf = (ann: Annotation): number => ann.y + ("height" in ann ? ann.height ?? 0 : 0);

export function readingOrder(anns: readonly Annotation[]): Annotation[] {
  return [...anns].sort((a, b) => a.page - b.page || topOf(b) - topOf(a) || a.x - b.x);
}

export class AnnotationList {
  private readonly section = new FoldingSection("annotations", () => this.refresh());
  private readonly listEl = document.createElement("nav");
  private readonly emptyEl = document.createElement("div");
  private readonly above = document.createElement("div");
  private readonly below = document.createElement("div");
  private t: Translations = {} as Translations;
  private items: Annotation[] = [];
  private rows = new Map<Annotation, HTMLElement>();
  private texts = new WeakMap<Annotation, { source: string; text: string }>();
  private queued = false;
  private stale = false;
  private demo = false;
  private generation = 0;

  constructor(private readonly hooks: AnnotationListHooks) {
    this.listEl.className = "sb-marks";
    this.emptyEl.className = "sb-marks-empty";
    this.section.el.append(this.listEl, this.emptyEl);
    this.listEl.addEventListener("scroll", () => this.queue(), { passive: true });
    this.listEl.addEventListener("click", (e) => {
      const ann = this.annotationAt(e);
      if (!ann) return;
      if ((e.target as Element).closest(".epub-mark-remove")) this.hooks.remove(ann);
      else this.hooks.pick(ann);
    });
    this.listEl.addEventListener("keydown", (e) => {
      const ann = this.annotationAt(e);
      if (!ann || e.key !== "Delete" || this.hooks.locked()) return;
      e.preventDefault();
      e.stopPropagation();
      const index = this.items.indexOf(ann);
      this.hooks.remove(ann);
      this.render();
      const next = this.items[Math.min(index, this.items.length - 1)];
      if (next) this.rows.get(next)?.focus();
    });
    this.applyTranslations(this.t);
  }

  get el(): HTMLElement { return this.section.el; }

  applyTranslations(t: Translations): void {
    this.t = t;
    this.section.label.textContent = t.studioAnnotations ?? "Annotations";
    this.emptyEl.textContent = t.studioNoAnnotations ?? "No annotations yet.";
    this.rows.clear();
    this.render();
  }

  documentLoaded(): void {
    this.generation++;
    this.refresh();
  }

  refresh(): void {
    this.stale = true;
    this.queue();
  }

  demonstrate(on: boolean): void {
    if (on === this.demo) return;
    this.demo = on;
    this.section.holdOpen(on);
    this.render();
  }

  setSelected(ann: Annotation | null): void {
    const index = ann ? this.items.indexOf(ann) : -1;
    if (index !== -1) {
      const top = index * ROW_PITCH;
      const { scrollTop, clientHeight } = this.listEl;
      if (top < scrollTop) this.listEl.scrollTop = top;
      else if (top + ROW_PITCH > scrollTop + clientHeight) this.listEl.scrollTop = top + ROW_PITCH - clientHeight;
    }
    this.renderWindow();
  }

  private queue(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      if (this.stale) this.render();
      else this.renderWindow();
    });
  }

  private annotationAt(e: Event): Annotation | undefined {
    const row = (e.target as Element).closest<HTMLElement>(".sb-mark");
    return [...this.rows].find(([, el]) => el === row)?.[0];
  }

  private render(): void {
    this.stale = false;
    this.items = readingOrder(this.hooks.list());
    if (this.demo && this.items.length === 0) this.items = [EXAMPLE];
    this.listEl.hidden = this.items.length === 0;
    this.emptyEl.hidden = this.items.length > 0;
    this.section.setEmpty(this.items.length === 0);
    this.section.el.classList.toggle("locked", this.hooks.locked());
    this.renderWindow();
  }

  private renderWindow(): void {
    const first = Math.max(0, Math.min(Math.floor(this.listEl.scrollTop / ROW_PITCH), this.items.length - ROWS_SHOWN) - ROWS_AROUND);
    const shown = this.items.slice(first, first + ROWS_SHOWN + 2 * ROWS_AROUND);
    const after = this.items.length - first - shown.length;
    const selected = this.hooks.selected();
    const rows = new Map(shown.map((ann) => [ann, this.rows.get(ann) ?? this.buildRow()]));
    this.rows = rows;
    for (const [ann, row] of rows) {
      this.fillRow(row, ann);
      row.classList.toggle("current", ann === selected);
    }
    this.above.style.height = `${first * ROW_PITCH - 2}px`;
    this.below.style.height = `${after * ROW_PITCH - 2}px`;
    const wanted = [...(first ? [this.above] : []), ...rows.values(), ...(after ? [this.below] : [])];
    if (wanted.length === this.listEl.children.length && wanted.every((el, i) => this.listEl.children[i] === el)) return;
    const focused = document.activeElement;
    this.listEl.replaceChildren(...wanted);
    if (focused instanceof HTMLElement && focused !== document.activeElement && this.listEl.contains(focused)) focused.focus({ preventScroll: true });
  }

  private buildRow(): HTMLElement {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "sb-mark";
    for (const name of ["icon", "label", "page", "remove"]) {
      const part = document.createElement("span");
      part.className = `epub-mark-${name}`;
      row.append(part);
    }
    const remove = row.lastElementChild as HTMLElement;
    remove.innerHTML = ICON_TRASH;
    remove.title = this.t.ttDeleteAnnotation ?? "Delete this annotation";
    return row;
  }

  private fillRow(row: HTMLElement, ann: Annotation): void {
    const { icon, key, fb, quote } = describeAnnotation(ann);
    const named = this.t[key];
    const name = typeof named === "string" ? named : fb;
    const text = (ann.kind === "highlight" ? this.textOf(ann) : quote ?? "").replace(/\s+/g, " ").trim();
    const look = JSON.stringify([key, name, text, ann.page]);
    if (row.dataset["look"] === look) return;
    row.dataset["look"] = look;
    const [iconEl, label, page] = row.children as unknown as HTMLElement[];
    iconEl!.innerHTML = icon;
    label!.textContent = text || name;
    page!.textContent = String(ann.page);
    row.title = text ? `${name}\n${text}` : name;
  }

  private textOf(ann: HighlightAnnotation): string {
    const source = JSON.stringify([this.generation, ann.page, ann.rects]);
    const known = this.texts.get(ann);
    if (known?.source === source) return known.text;
    const entry = { source, text: known?.text ?? "" };
    this.texts.set(ann, entry);
    void this.hooks.textUnder(ann).catch(() => "").then((text) => {
      if (this.texts.get(ann) !== entry || entry.text === text) return;
      entry.text = text;
      const row = this.rows.get(ann);
      if (row) this.fillRow(row, ann);
    });
    return entry.text;
  }
}
