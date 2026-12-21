import { ICON_BOOKMARK, ICON_CLOSE } from "./icons";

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

export function syncPageRibbon(host: HTMLElement, marked: boolean, cls = "epub-ribbon pdf-ribbon"): void {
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

export class PageBookmarkStore {
  private docKey = "";
  private marks = new Set<number>();

  constructor(private readonly prefix = "ezreader.pdf.marks:") {}

  load(docKey: string, pageCount: number): number[] {
    this.docKey = docKey;
    this.marks.clear();
    if (!docKey) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(this.prefix + docKey) ?? "[]") as unknown;
      if (Array.isArray(raw)) {
        for (const item of raw) {
          const n = Number(item);
          if (Number.isInteger(n) && n >= 1 && (pageCount <= 0 || n <= pageCount)) {
            this.marks.add(n);
          }
        }
      }
    } catch {}
    return this.pages();
  }

  clear(): void {
    this.docKey = "";
    this.marks.clear();
  }

  has(page: number): boolean {
    return this.marks.has(page);
  }

  toggle(page: number): boolean {
    if (page < 1) return false;
    const added = !this.marks.has(page);
    if (added) this.marks.add(page);
    else this.marks.delete(page);
    this.save();
    return added;
  }

  remove(page: number): void {
    if (!this.marks.delete(page)) return;
    this.save();
  }

  pages(): number[] {
    return [...this.marks].sort((a, b) => a - b);
  }

  private save(): void {
    if (!this.docKey) return;
    try {
      const list = this.pages();
      if (list.length === 0) localStorage.removeItem(this.prefix + this.docKey);
      else localStorage.setItem(this.prefix + this.docKey, JSON.stringify(list));
    } catch {}
  }
}
