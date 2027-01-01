import { ICON_CHEVRON_DOWN } from "./icons";

const FOLDED_KEY = "ezreader.panel.folded:";

export class FoldingSection {
  readonly el = document.createElement("section");
  readonly label = document.createElement("span");
  private readonly title = document.createElement("button");
  private readonly storageKey: string;

  constructor(id: string, private readonly onUnfold: () => void = () => {}) {
    this.storageKey = FOLDED_KEY + id;
    this.el.className = `sb-section sb-${id}`;
    this.title.type = "button";
    this.title.className = "sb-title";
    const chevron = document.createElement("span");
    chevron.className = "sb-chevron";
    chevron.innerHTML = ICON_CHEVRON_DOWN;
    this.title.append(this.label, chevron);
    this.title.addEventListener("click", () => this.setFolded(!this.folded));
    this.el.append(this.title);
    let folded = false;
    try { folded = localStorage.getItem(this.storageKey) === "1"; } catch {}
    this.show(folded);
  }

  get folded(): boolean { return this.el.classList.contains("folded"); }

  setFolded(folded: boolean): void {
    if (folded === this.folded) return;
    this.show(folded);
    try {
      if (folded) localStorage.setItem(this.storageKey, "1");
      else localStorage.removeItem(this.storageKey);
    } catch {}
    if (!folded) this.onUnfold();
  }

  private show(folded: boolean): void {
    this.el.classList.toggle("folded", folded);
    this.title.setAttribute("aria-expanded", String(!folded));
  }
}
