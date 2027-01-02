import { ICON_CLOSE, ICON_FOLDER_OPEN, ICON_HOME } from "./icons";
import type { OpenFolder } from "./open-folder";

export interface WorkspaceTabsHandlers {
  home(): void;
  menu(button: HTMLElement): void;
  show(folder: OpenFolder): void;
  close(folder: OpenFolder): void;
}

export interface WorkspaceTabsLabels {
  home: string;
  workspaces: string;
  close: string;
}

function iconButton(className: string, icon: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.innerHTML = icon;
  return button;
}

function name(button: HTMLElement, label: string): void {
  button.title = label;
  button.setAttribute("aria-label", label);
}

export class WorkspaceTabs {
  readonly el = document.createElement("nav");
  private readonly homeBtn = iconButton("ws-square ws-home", ICON_HOME);
  private readonly menuBtn = iconButton("ws-square", ICON_FOLDER_OPEN);
  private readonly list = document.createElement("div");
  private labels: WorkspaceTabsLabels = { home: "Home", workspaces: "Workspaces", close: "Close tab (Ctrl+W)" };
  private redraw: () => void = () => {};

  constructor(private readonly on: WorkspaceTabsHandlers) {
    this.el.className = "ws-tabs";
    this.homeBtn.addEventListener("click", () => this.on.home());
    this.menuBtn.setAttribute("aria-haspopup", "menu");
    this.menuBtn.setAttribute("aria-expanded", "false");
    this.menuBtn.addEventListener("click", () => this.on.menu(this.menuBtn));
    this.list.className = "ws-list";
    this.list.addEventListener("wheel", (e) => {
      if (e.ctrlKey || this.list.scrollWidth <= this.list.clientWidth) return;
      e.preventDefault();
      this.list.scrollLeft += e.deltaX + e.deltaY;
    }, { passive: false });
    this.el.append(this.homeBtn, this.menuBtn, this.list);
    this.applyTranslations({});
  }

  applyTranslations(labels: Partial<WorkspaceTabsLabels>): void {
    this.labels = { ...this.labels, ...Object.fromEntries(Object.entries(labels).filter(([, v]) => v)) };
    name(this.homeBtn, this.labels.home);
    name(this.menuBtn, this.labels.workspaces);
    this.redraw();
  }

  render(folders: readonly OpenFolder[], shown: OpenFolder | null, isDirty: (folder: OpenFolder) => boolean): void {
    this.redraw = () => {
      const atHome = shown === null && folders.length > 0;
      this.homeBtn.classList.toggle("active", atHome);
      this.homeBtn.setAttribute("aria-pressed", String(atHome));
      this.list.replaceChildren(...folders.map((folder) => this.tab(folder, folder === shown, isDirty(folder))));
      this.list.querySelector(".active")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    };
    this.redraw();
  }

  private tab(folder: OpenFolder, active: boolean, dirty: boolean): HTMLElement {
    const tab = document.createElement("div");
    tab.className = `ws-tab${active ? " active" : ""}${dirty ? " dirty" : ""}`;
    const open = iconButton("ws-open", ICON_FOLDER_OPEN);
    open.title = folder.path;
    open.setAttribute("aria-pressed", String(active));
    const label = document.createElement("span");
    label.textContent = folder.name;
    open.append(label);
    open.addEventListener("click", () => this.on.show(folder));
    tab.addEventListener("auxclick", (e) => { if (e.button === 1) { e.preventDefault(); this.on.close(folder); } });
    tab.append(open);
    if (!active) return tab;
    const close = iconButton("ws-close", ICON_CLOSE);
    name(close, this.labels.close);
    close.addEventListener("click", () => this.on.close(folder));
    tab.append(close);
    return tab;
  }
}
