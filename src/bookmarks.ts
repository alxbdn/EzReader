import { ICON_BOOKMARK, ICON_TRASH } from "./icons";
import type { Translations } from "./i18n";
import type { PageSlot } from "./tauri-bridge";

export interface BookmarkEntry {
  id: number;
  label: string;
  pageText?: string;
  hint?: string;
  active: boolean;
}

export function renderBookmarkRows(
  listEl: HTMLElement,
  titleEl: HTMLElement,
  entries: readonly BookmarkEntry[],
  removeLabel: string,
  rowClass = "epub-toc-entry epub-mark-row",
): void {
  listEl.replaceChildren();
  titleEl.hidden = listEl.hidden = entries.length === 0;
  for (const entry of entries) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = rowClass;
    if (entry.active) row.classList.add("current");
    row.dataset["mark"] = String(entry.id);
    const icon = document.createElement("span");
    icon.className = "epub-mark-icon";
    icon.innerHTML = ICON_BOOKMARK;
    const label = document.createElement("span");
    label.className = "epub-mark-label";
    label.textContent = entry.label;
    const remove = document.createElement("span");
    remove.className = "epub-mark-remove";
    remove.innerHTML = ICON_TRASH;
    remove.title = removeLabel;
    row.title = entry.hint ? `${entry.label}\n${entry.hint}` : entry.label;
    row.append(icon, label);
    if (entry.pageText) {
      const num = document.createElement("span");
      num.className = "epub-mark-page";
      num.textContent = entry.pageText;
      row.append(num);
    }
    row.append(remove);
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

export function syncBookmarkCorner(host: HTMLElement, marked: boolean, labels: BookmarkLabels): void {
  const corner = host.querySelector<HTMLElement>(":scope > .page-mark");
  if (!corner) return;
  corner.classList.toggle("on", marked);
  const title = marked ? labels.remove : labels.add;
  if (corner.title !== title) corner.title = title;
}

export interface BookmarkSnapshot {
  docKey: string;
  order: readonly number[];
  savedOrder: readonly number[];
  marks: readonly number[];
  names?: readonly (readonly [number, string])[];
}

const sameOrder = (a: readonly number[], b: readonly number[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

export class PageBookmarkStore {
  private docKey = "";
  private order: readonly number[] = [];
  private savedOrder: readonly number[] = [];
  private marks = new Set<number>();
  private names = new Map<number, string>();

  constructor(private readonly prefix = "ezreader.pdf.marks:") {}

  load(docKey: string, pageCount: number): number[] {
    this.clear();
    this.docKey = docKey;
    this.order = this.savedOrder = Array.from({ length: pageCount }, (_, i) => i + 1);
    if (!docKey) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(this.prefix + docKey) ?? "[]") as unknown;
      if (Array.isArray(raw)) {
        for (const item of raw as unknown[]) {
          const { page, name } = (typeof item === "object" && item ? item : { page: item }) as { page?: unknown; name?: unknown };
          if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > pageCount) continue;
          this.marks.add(page);
          if (typeof name === "string" && name) this.names.set(page, name);
        }
      }
    } catch {}
    return this.pages();
  }

  clear(): void {
    this.docKey = "";
    this.order = this.savedOrder = [];
    this.marks.clear();
    this.names.clear();
  }

  snapshot(): BookmarkSnapshot {
    return { docKey: this.docKey, order: this.order, savedOrder: this.savedOrder, marks: [...this.marks], names: [...this.names] };
  }

  restore(s: BookmarkSnapshot): void {
    this.docKey = s.docKey;
    this.order = s.order;
    this.savedOrder = s.savedOrder;
    this.marks = new Set(s.marks);
    this.names = new Map(s.names);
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

  rename(page: number, name: string): void {
    const id = this.order[page - 1];
    if (id === undefined || !this.marks.has(id)) return;
    if (name) this.names.set(id, name);
    else this.names.delete(id);
    this.save();
  }

  pageNames(): Map<number, string> {
    return new Map(this.pages().flatMap((page) => {
      const name = this.names.get(this.order[page - 1]!);
      return name ? [[page, name] as const] : [];
    }));
  }

  pages(): number[] {
    return this.order.flatMap((id, i) => (this.marks.has(id) ? [i + 1] : []));
  }

  private save(): void {
    if (!this.docKey || !sameOrder(this.order, this.savedOrder)) return;
    try {
      const names = this.pageNames();
      const list = this.pages().map((page) => (names.has(page) ? { page, name: names.get(page) } : page));
      if (list.length === 0) localStorage.removeItem(this.prefix + this.docKey);
      else localStorage.setItem(this.prefix + this.docKey, JSON.stringify(list));
    } catch {}
  }
}
