import { ICON_CHEVRON_DOWN } from "./icons";

const FOLDED_KEY = "ezreader.panel.folded:";

export class FoldingSection {
  readonly el = document.createElement("section");
  readonly label = document.createElement("span");
  private readonly title = document.createElement("button");
  private readonly storageKey: string;
  private shut = false;
  private empty = false;
  private peeking = false;
  private held = false;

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
    try { this.shut = localStorage.getItem(this.storageKey) === "1"; } catch {}
    this.show();
  }

  get folded(): boolean { return this.el.classList.contains("folded"); }

  setFolded(folded: boolean): void {
    if (folded === this.folded) return;
    if (this.empty) this.peeking = !folded;
    else this.remember(folded);
    this.show();
    if (!folded) this.onUnfold();
  }

  setEmpty(empty: boolean): void {
    if (empty === this.empty) return;
    this.empty = empty;
    this.peeking = false;
    this.show();
  }

  holdOpen(on: boolean): void {
    this.held = on;
    this.show();
  }

  private remember(shut: boolean): void {
    this.shut = shut;
    try {
      if (shut) localStorage.setItem(this.storageKey, "1");
      else localStorage.removeItem(this.storageKey);
    } catch {}
  }

  private show(): void {
    const folded = !this.held && (this.empty ? !this.peeking : this.shut);
    this.el.classList.toggle("folded", folded);
    this.title.setAttribute("aria-expanded", String(!folded));
  }
}
