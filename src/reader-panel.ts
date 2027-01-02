import { slideIn } from "./motion";

export class ReaderPanel {
  readonly el = document.createElement("aside");

  constructor() {
    this.el.className = "epub-toc";
  }

  get open(): boolean { return !this.el.hidden; }

  setOpen(open: boolean): void {
    if (open === this.open) return;
    this.el.hidden = !open;
    if (!open) return;
    slideIn(this.el);
    this.el.querySelector(".current")?.scrollIntoView?.({ block: "nearest" });
  }
}
