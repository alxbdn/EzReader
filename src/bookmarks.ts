import { ICON_BOOKMARK, ICON_CLOSE } from "./icons";
import type { Translations } from "./i18n";
import type { PageSlot } from "./tauri-bridge";

export interface BookmarkEntry {
  id: number;
  label: string;
  pageText: string;
  active: boolean;
}

export function renderBookmarkRows(
  listEl: HTMLElement,
  titleEl: HTMLElement,
  entries: readonly BookmarkEntry[],
  removeLabel: string,
): void {
  listEl.replaceChildren();
  titleEl.hidden = listEl.hidden = entries.length === 0;
  for (const entry of entries) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "epub-toc-entry epub-mark-row";
    if (entry.active) row.classList.add("current");
    row.dataset["mark"] = String(entry.id);
    const icon = document.createElement("span");
    icon.className = "epub-mark-icon";
    icon.innerHTML = ICON_BOOKMARK;
    const label = document.createElement("span");
    label.className = "epub-mark-label";
    label.textContent = entry.label;
    const num = document.createElement("span");
    num.className = "epub-mark-page";
    num.textContent = entry.pageText;
    const remove = document.createElement("span");
    remove.className = "epub-mark-remove";
    remove.innerHTML = ICON_CLOSE;
    remove.title = removeLabel;
    row.title = entry.label;
    row.append(icon, label, num, remove);
    listEl.append(row);
  }
}

export interface BookmarkLabels {
  add: string;
  remove: string;
}

export function bookmarkLabels(t: Translations | null): BookmarkLabels {
  return {
    add: t?.ttEpubBookmark ?? "Bookmark this page (Ctrl+B)",
    remove: t?.ttEpubBookmarkRemove ?? "Remove the bookmark (Ctrl+B)",
  };
}

export function buildBookmarkCorner(cls = "page-mark"): HTMLElement {
  const corner = document.createElement("span");
  corner.className = cls;
  corner.setAttribute("aria-hidden", "true");
  return corner;
}

export function syncPageRibbon(host: HTMLElement, marked: boolean, labels: BookmarkLabels, cls = "epub-ribbon pdf-ribbon"): void {
  const corner = host.querySelector<HTMLElement>(":scope > .page-mark");
  const title = marked ? labels.remove : labels.add;
  if (corner && corner.title !== title) corner.title = title;
  const existing = host.querySelector<HTMLElement>(":scope > .pdf-ribbon, :scope > .pdf-thumb-ribbon");
  if (marked) {
    if (!existing) {
      const ribbon = document.createElement("span");
      ribbon.className = cls;
      ribbon.setAttribute("aria-hidden", "true");
      host.append(ribbon);
    }
  } else {
    existing?.remove();
  }
}

export interface BookmarkSnapshot {
  docKey: string;
  order: readonly number[];
  savedOrder: readonly number[];
  marks: readonly number[];
}

const sameOrder = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

export class PageBookmarkStore {
  private docKey = "";
  private order: readonly number[] = [];
  private savedOrder: readonly number[] = [];
  private marks = new Set<number>();

  constructor(private readonly prefix = "ezreader.pdf.marks:") {}

  load(docKey: string, pageCount: number): number[] {
    this.clear();
    this.docKey = docKey;
    this.order = this.savedOrder = Array.from({ length: pageCount }, (_, i) => i + 1);
    if (!docKey) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(this.prefix + docKey) ?? "[]") as unknown;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          const page = Number(item);
          if (Number.isInteger(page) && page >= 1 && page <= pageCount) this.marks.add(page);
        }
      }
    } catch {}
    return this.pages();
  }

  clear(): void {
    this.docKey = "";
    this.order = this.savedOrder = [];
    this.marks.clear();
  }

  snapshot(): BookmarkSnapshot {
    return { docKey: this.docKey, order: this.order, savedOrder: this.savedOrder, marks: [...this.marks] };
  }

  restore(s: BookmarkSnapshot): void {
    this.docKey = s.docKey;
    this.order = s.order;
    this.savedOrder = s.savedOrder;
    this.marks = new Set(s.marks);
  }

  get pageOrder(): readonly number[] { return this.order; }

  restoreOrder(order: readonly number[]): void {
    this.order = order;
    this.save();
  }

  follow(slots: readonly PageSlot[]): void {
    let next = Math.max(0, ...this.order, ...this.savedOrder, ...this.marks);
    this.order = slots.map((slot) => (slot.kind === "original" ? this.order[slot.page - 1] : undefined) ?? ++next);
  }

  detachFromFile(): void {
    this.docKey = "";
  }

  savedTo(docKey: string): void {
    this.docKey = docKey;
    this.savedOrder = this.order;
    this.save();
  }

  renamedTo(docKey: string): void {
    try { localStorage.removeItem(this.prefix + this.docKey); } catch {}
    this.savedTo(docKey);
  }

  has(page: number): boolean {
    const id = this.order[page - 1];
    return id !== undefined && this.marks.has(id);
  }

  toggle(page: number): boolean {
    const id = this.order[page - 1];
    if (id === undefined) return false;
    const added = !this.marks.has(id);
    if (added) this.marks.add(id);
    else this.marks.delete(id);
    this.save();
    return added;
  }

  remove(page: number): void {
    if (this.has(page)) this.toggle(page);
  }

  pages(): number[] {
    return this.order.flatMap((id, i) => (this.marks.has(id) ? [i + 1] : []));
  }

  private save(): void {
    if (!this.docKey || !sameOrder(this.order, this.savedOrder)) return;
    try {
      const list = this.pages();
      if (list.length === 0) localStorage.removeItem(this.prefix + this.docKey);
      else localStorage.setItem(this.prefix + this.docKey, JSON.stringify(list));
    } catch {}
  }
}
