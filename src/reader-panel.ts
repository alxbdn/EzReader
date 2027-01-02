import { ICON_SIDEBAR } from "./icons";
import type { Translations } from "./i18n";
import { slideIn } from "./motion";

export interface ReaderPanelOptions {
  storageKey: string;
  openAtFirst: boolean;
  toggled(open: boolean): void;
}

export class ReaderPanel {
  readonly el = document.createElement("aside");
  readonly button = document.createElement("button");

  constructor(private readonly options: ReaderPanelOptions) {
    this.el.className = "epub-toc";
    this.button.type = "button";
    this.button.className = "icon-btn tb-square panel-toggle";
    this.button.innerHTML = ICON_SIDEBAR;
    this.button.addEventListener("click", () => {
      const open = !this.open;
      this.setOpen(open);
      if (open) slideIn(this.el);
      try { localStorage.setItem(options.storageKey, open ? "1" : "0"); } catch {}
      options.toggled(open);
    });
    let stored: string | null = null;
    try { stored = localStorage.getItem(options.storageKey); } catch {}
    this.setOpen(stored === null ? options.openAtFirst : stored === "1");
  }

  get open(): boolean { return !this.el.hidden; }

  setOpen(open: boolean): void {
    this.el.hidden = !open;
    this.button.classList.toggle("active", open);
    this.button.setAttribute("aria-pressed", String(open));
    if (open) this.el.querySelector(".current")?.scrollIntoView?.({ block: "nearest" });
  }

  applyTranslations(t: Translations | null): void {
    this.button.title = t?.ttPageSidebar ?? "Show or hide the left panel";
    this.button.setAttribute("aria-label", this.button.title);
  }
}
