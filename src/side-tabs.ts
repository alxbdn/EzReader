import { ICON_CLOSE, ICON_DOC, ICON_FOLDER_OPEN, ICON_MODE_READ, ICON_PLUS } from "./icons";
import type { DocKind, DocTab } from "./doc-workspace";
import { splitFileName } from "./file-paths";
import type { OpenFolder } from "./open-folder";
import { buildRenameField, type RenameField } from "./rename-field";

const DRAG_THRESHOLD_PX = 5;

const ICON_OF: Record<DocKind, string> = { pdf: ICON_DOC, book: ICON_MODE_READ, page: ICON_DOC };

export interface SideTabsLabels {
  title: string;
  close: string;
  open: string;
  openHint: string;
  rename: string;
}

export interface SideTabsHandlers {
  activate(id: number): void;
  close(id: number): void;
  move(id: number, index: number): void;
  detach(id: number, screenX: number, screenY: number): void;
  open(): void;
  rename(id: number, stem: string): void;
  putAway(): void;
}

export class SideTabs {
  readonly el: HTMLElement;
  private title: HTMLElement;
  private folderBtn: HTMLButtonElement;
  private folderName: HTMLElement;
  private list: HTMLElement;
  private openBtn: HTMLButtonElement;
  private openLabel: HTMLElement;
  private labels: SideTabsLabels = { title: "Open files", close: "Close tab (Ctrl+W)", open: "Open a document", openHint: "Open documents in new tabs, or drop them here (Ctrl+O)", rename: "Double-click to rename (F2)" };
  private tabs: readonly DocTab<unknown>[] = [];
  private activeId: number | null = null;
  private folder: OpenFolder | null = null;
  private drag: { id: number; el: HTMLElement; pointerId: number; startX: number; startY: number; dragging: boolean; outside: boolean } | null = null;
  private suppressClick = false;
  private renaming: (RenameField & { id: number }) | null = null;
  private renamable = true;
  private seen = "";

  constructor(private readonly on: SideTabsHandlers, private readonly treeOf: (folder: OpenFolder) => HTMLElement = () => document.createElement("div")) {
    this.el = document.createElement("nav");
    this.el.className = "side-tabs sb-section";
    this.title = document.createElement("div");
    this.title.className = "sb-title";
    this.folderBtn = document.createElement("button");
    this.folderBtn.type = "button";
    this.folderBtn.className = "workspace-name";
    this.folderBtn.innerHTML = ICON_FOLDER_OPEN;
    this.folderName = document.createElement("span");
    this.folderBtn.append(this.folderName);
    this.folderBtn.addEventListener("click", () => this.on.putAway());
    this.list = document.createElement("div");
    this.list.className = "side-tabs-list";
    this.list.setAttribute("role", "tablist");
    this.list.setAttribute("aria-orientation", "vertical");
    this.openBtn = document.createElement("button");
    this.openBtn.type = "button";
    this.openBtn.className = "side-tab side-tab-open";
    this.openBtn.innerHTML = `<span class="side-tab-icon">${ICON_PLUS}</span>`;
    this.openLabel = document.createElement("span");
    this.openLabel.className = "side-tab-name";
    this.openBtn.append(this.openLabel);
    this.openBtn.addEventListener("click", () => this.on.open());
    this.el.append(this.title, this.folderBtn, this.list, this.openBtn);
    this.el.addEventListener("click", (e) => {
      if (!this.suppressClick) return;
      e.stopPropagation();
      e.preventDefault();
    }, true);
    this.applyTranslations({});
  }

  applyTranslations(labels: Partial<SideTabsLabels>): void {
    this.labels = { ...this.labels, ...Object.fromEntries(Object.entries(labels).filter(([, v]) => v)) };
    this.title.textContent = this.labels.title;
    this.openLabel.textContent = this.labels.open;
    this.openBtn.title = this.labels.openHint;
    this.redraw();
  }

  setDropTarget(on: boolean): void {
    this.el.classList.toggle("drop-target", on);
  }

  contains(x: number, y: number): boolean {
    if (this.el.offsetParent === null) return false;
    const r = this.el.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  render(tabs: readonly DocTab<unknown>[], activeId: number | null, folder: OpenFolder | null = null): void {
    this.tabs = folder ? [] : tabs;
    this.activeId = activeId;
    this.folder = folder;
    if (folder) { this.endDrag(); this.renaming = null; }
    if (!this.drag?.dragging && !this.renaming) this.redraw();
  }

  private redraw(): void {
    const { tabs, activeId, folder } = this;
    this.title.hidden = this.openBtn.hidden = folder !== null;
    this.folderBtn.hidden = folder === null;
    this.list.setAttribute("role", folder ? "group" : "tablist");
    this.folderName.textContent = folder?.name ?? "";
    this.folderBtn.title = folder?.path ?? "";
    const focused = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset["path"] : undefined;
    const items = folder ? [this.treeOf(folder)] : tabs.map((tab) => {
      const active = tab.id === activeId;
      const { title } = tab;
      const item = document.createElement("div");
      item.className = `side-tab${active ? " active" : ""}${tab.dirty ? " dirty" : ""}`;
      item.dataset["tab"] = String(tab.id);
      item.setAttribute("role", "tab");
      item.setAttribute("aria-selected", String(active));
      item.tabIndex = active ? 0 : -1;
      item.title = active && this.renamable && title ? `${title}\n${this.labels.rename}` : title;
      const icon = document.createElement("span");
      icon.className = "side-tab-icon";
      icon.innerHTML = ICON_OF[tab.kind];
      const name = document.createElement("span");
      name.className = "side-tab-name";
      name.textContent = title;
      const close = document.createElement("button");
      close.type = "button";
      close.className = "side-tab-close";
      close.innerHTML = ICON_CLOSE;
      close.title = this.labels.close;
      close.setAttribute("aria-label", this.labels.close);
      close.tabIndex = -1;
      close.addEventListener("pointerdown", (e) => e.stopPropagation());
      close.addEventListener("click", (e) => { e.stopPropagation(); this.on.close(tab.id); });
      if (title) item.append(icon, name, close);
      else { item.classList.add("loading"); item.append(icon, name); }
      item.addEventListener("pointerdown", (e) => this.press(e, tab.id, item));
      item.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); this.on.close(tab.id); } });
      item.addEventListener("dblclick", (e) => {
        if ((e.target as Element).closest(".side-tab-close")) return;
        this.startRename(tab.id);
      });
      item.addEventListener("keydown", (e) => {
        if (e.key === "F2") { e.preventDefault(); this.startRename(tab.id); return; }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
        e.preventDefault();
        const at = tabs.findIndex((t) => t.id === tab.id);
        const next = tabs[at + (e.key === "ArrowDown" ? 1 : -1)];
        if (next) { this.on.activate(next.id); requestAnimationFrame(() => this.focusActive()); }
      });
      return item;
    });
    this.list.replaceChildren(...items);
    if (focused !== undefined) Array.from(this.list.querySelectorAll<HTMLElement>(".tree-row")).find((row) => row.dataset["path"] === focused)?.focus();
    const now = this.list.querySelector<HTMLElement>(".tree-row.current") ?? this.list.querySelector<HTMLElement>(".side-tab.active");
    const seen = `${folder?.path ?? ""} ${now?.dataset["path"] ?? ""}`;
    if (seen !== this.seen || !folder) now?.scrollIntoView?.({ block: "nearest" });
    this.seen = seen;
  }

  setRenamable(on: boolean): void {
    if (this.renamable === on) return;
    this.renamable = on;
    if (!on) this.endRename(false);
    this.redraw();
  }

  get canRename(): boolean { return this.renamable; }

  startRename(id: number): void {
    const tab = this.tabs.find((t) => t.id === id);
    if (!tab || !tab.title || id !== this.activeId || !this.renamable || this.renaming) return;
    const item = this.list.querySelector<HTMLElement>(`.side-tab[data-tab="${id}"]`);
    const name = item?.querySelector<HTMLElement>(".side-tab-name");
    if (!item || !name) return;
    const [stem, ext] = splitFileName(tab.title);
    const { field, input } = buildRenameField(stem, this.labels.rename, (commit) => this.endRename(commit));
    const extEl = document.createElement("span");
    extEl.className = "side-tab-ext";
    extEl.textContent = ext;
    field.append(extEl);
    name.replaceWith(field);
    item.classList.add("renaming");
    this.renaming = { id, field, input };
    input.focus();
    input.select();
  }

  private endRename(commit: boolean): void {
    const r = this.renaming;
    if (!r) return;
    this.renaming = null;
    const stem = r.input.value.trim();
    const tab = this.tabs.find((t) => t.id === r.id);
    const [current] = splitFileName(tab?.title ?? "");
    this.redraw();
    if (commit && stem && stem !== current) this.on.rename(r.id, stem);
    this.focusActive();
  }

  private focusActive(): void {
    this.list.querySelector<HTMLElement>(".side-tab.active")?.focus();
  }

  private press(e: PointerEvent, id: number, el: HTMLElement): void {
    if (e.button !== 0 || this.drag || this.renaming) return;
    if (id !== this.activeId) this.on.activate(id);
    this.drag = { id, el, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, dragging: false, outside: false };
    window.addEventListener("pointermove", this.onMove);
    window.addEventListener("pointerup", this.onUp);
    window.addEventListener("pointercancel", this.onUp);
    window.addEventListener("keydown", this.onKey, true);
  }

  private readonly onMove = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    if (!d.dragging) {
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < DRAG_THRESHOLD_PX) return;
      d.dragging = true;
      d.el = this.list.querySelector<HTMLElement>(`.side-tab[data-tab="${d.id}"]`) ?? d.el;
      try { d.el.setPointerCapture(d.pointerId); } catch {}
      d.el.classList.add("dragging");
      document.body.classList.add("tab-dragging");
    }
    e.preventDefault();
    d.outside = e.clientX < 0 || e.clientY < 0 || e.clientX >= window.innerWidth || e.clientY >= window.innerHeight;
    d.el.classList.toggle("torn", d.outside);
    if (!d.outside) this.slide(e.clientY);
  };

  private readonly onUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId) return;
    this.endDrag();
    if (!d.dragging) return;
    this.suppressClick = true;
    setTimeout(() => { this.suppressClick = false; }, 0);
    if (e.type === "pointercancel") { this.redraw(); return; }
    if (d.outside) {
      if (this.tabs.length > 1) this.on.detach(d.id, e.screenX, e.screenY);
      this.redraw();
      return;
    }
    const index = [...this.list.children].indexOf(d.el);
    const before = this.tabs.findIndex((t) => t.id === d.id);
    if (index !== -1 && index !== before) this.on.move(d.id, index);
    else this.redraw();
  };

  private readonly onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !this.drag) return;
    e.preventDefault();
    e.stopPropagation();
    const dragging = this.drag.dragging;
    this.endDrag();
    if (dragging) this.redraw();
  };

  private endDrag(): void {
    const d = this.drag;
    if (!d) return;
    try { d.el.releasePointerCapture(d.pointerId); } catch {}
    window.removeEventListener("pointermove", this.onMove);
    window.removeEventListener("pointerup", this.onUp);
    window.removeEventListener("pointercancel", this.onUp);
    window.removeEventListener("keydown", this.onKey, true);
    d.el.classList.remove("dragging", "torn");
    d.el.style.transform = "";
    document.body.classList.remove("tab-dragging");
    this.drag = null;
  }

  private slide(y: number): void {
    const d = this.drag!;
    if (this.tabs.length < 2) return;
    const others = [...this.list.children].filter((c) => c !== d.el) as HTMLElement[];
    let index = others.length;
    for (let i = 0; i < others.length; i++) {
      const r = others[i]!.getBoundingClientRect();
      if (y < r.top + r.height / 2) { index = i; break; }
    }
    const current = [...this.list.children].indexOf(d.el);
    if (index !== current) this.list.insertBefore(d.el, others[index] ?? null);
    d.el.style.transform = "";
    const r = d.el.getBoundingClientRect();
    d.el.style.transform = `translateY(${Math.round(y - (r.top + r.height / 2))}px)`;
  }
}
