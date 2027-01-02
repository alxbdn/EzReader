import type { Translations } from "./i18n";
import { ICON_CLOSE, ICON_FOLDER, ICON_PLUS } from "./icons";
import type { SavedFolder } from "./open-folder";

export interface FolderBarHandlers {
  open(folder: SavedFolder): void;
  forget(folder: SavedFolder): void;
  add(): void;
}

export class FolderBar {
  readonly el = document.createElement("div");
  private readonly list = document.createElement("div");
  private readonly addBtn = document.createElement("button");
  private readonly addLabel = document.createElement("span");
  private folders: readonly SavedFolder[] = [];
  private active: string | null = null;
  private forgetLabel = "Remove from the bar";

  constructor(private readonly on: FolderBarHandlers) {
    this.el.className = "folder-bar";
    this.list.className = "folder-bar-list";
    this.list.addEventListener("wheel", (e) => {
      if (e.ctrlKey || this.list.scrollWidth <= this.list.clientWidth) return;
      e.preventDefault();
      this.list.scrollLeft += e.deltaX + e.deltaY;
    }, { passive: false });
    this.addBtn.type = "button";
    this.addBtn.className = "folder-add";
    this.addBtn.innerHTML = ICON_PLUS;
    this.addBtn.append(this.addLabel);
    this.addBtn.addEventListener("click", () => this.on.add());
    this.el.append(this.list, this.addBtn);
    this.applyTranslations(null);
  }

  show(folders: readonly SavedFolder[], active: string | null): void {
    this.folders = folders;
    this.active = active;
    this.list.replaceChildren(...folders.map((folder) => this.item(folder)));
    this.list.querySelector(".active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }

  contains(x: number, y: number): boolean {
    const bar = this.el.closest(".epub-bar");
    if (!bar || this.el.offsetParent === null) return false;
    const r = bar.getBoundingClientRect();
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  setDropTarget(on: boolean): void {
    this.addBtn.classList.toggle("drop", on);
  }

  applyTranslations(t: Translations | null): void {
    this.addLabel.textContent = t?.folderDrop ?? "Add this folder";
    this.addBtn.title = t?.folderAdd ?? "Add a folder…";
    this.addBtn.setAttribute("aria-label", this.addBtn.title);
    this.forgetLabel = t?.folderForget ?? "Remove from the bar";
    this.show(this.folders, this.active);
  }

  private item(folder: SavedFolder): HTMLElement {
    const active = folder.path === this.active;
    const item = document.createElement("div");
    item.className = `folder-item${active ? " active" : ""}`;
    const open = document.createElement("button");
    open.type = "button";
    open.className = "folder-open";
    open.title = folder.path;
    open.setAttribute("aria-pressed", String(active));
    open.innerHTML = ICON_FOLDER;
    const name = document.createElement("span");
    name.textContent = folder.name;
    open.append(name);
    open.addEventListener("click", () => this.on.open(folder));
    item.append(open);
    if (!active) return item;
    const forget = document.createElement("button");
    forget.type = "button";
    forget.className = "folder-forget";
    forget.innerHTML = ICON_CLOSE;
    forget.title = this.forgetLabel;
    forget.setAttribute("aria-label", this.forgetLabel);
    forget.addEventListener("click", () => this.on.forget(folder));
    item.append(forget);
    return item;
  }
}
