export interface ToolboxTool {
  id: string;
  icon: string;
  run: () => void;
  staysOpen?: boolean;
}

export interface TileLook {
  icon?: string;
  title?: string;
  on?: boolean;
  current?: boolean;
}

const COLUMNS = 3;
const KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Enter", " "]);

export class Toolbox {
  readonly el = document.createElement("div");
  readonly button = document.createElement("button");
  private readonly panel = document.createElement("div");
  private readonly tiles = new Map<string, HTMLButtonElement>();

  constructor(icon: string, tools: readonly ToolboxTool[], last: HTMLElement, private readonly beforeOpen: () => void) {
    this.el.className = "toolbox";
    this.button.type = "button";
    this.button.className = "icon-btn tb-square toolbox-btn";
    this.button.innerHTML = icon;
    this.button.setAttribute("aria-haspopup", "dialog");
    this.button.setAttribute("aria-expanded", "false");
    this.panel.className = "toolbox-panel";
    this.panel.setAttribute("role", "dialog");
    for (const tool of tools) this.panel.append(this.tile(tool));
    last.classList.add("toolbox-wide");
    this.panel.append(last);
    this.el.append(this.button, this.panel);

    this.button.addEventListener("click", () => { if (this.isOpen) this.close(); else this.open(); });
    this.panel.addEventListener("keydown", (e) => this.onKey(e));
    this.panel.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !this.el.contains(e.relatedTarget as Node)) this.close();
    });
    document.addEventListener("mousedown", (e) => {
      if (!this.el.contains(e.target as Node)) this.close();
    });
    window.addEventListener("blur", () => this.close());
  }

  get isOpen(): boolean { return this.panel.classList.contains("open"); }

  open(): void {
    this.beforeOpen();
    this.panel.classList.add("open");
    this.button.classList.add("open");
    this.button.setAttribute("aria-expanded", "true");
    this.tiles.values().next().value?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.panel.classList.remove("open");
    this.button.classList.remove("open");
    this.button.setAttribute("aria-expanded", "false");
  }

  setTitle(title: string): void {
    this.button.title = title;
    this.panel.setAttribute("aria-label", title);
  }

  label(id: string): HTMLElement {
    return this.tiles.get(id)!.querySelector<HTMLElement>(".toolbox-label")!;
  }

  show(id: string, look: TileLook): void {
    const tile = this.tiles.get(id)!;
    if (look.icon !== undefined) tile.querySelector(".toolbox-icon")!.innerHTML = look.icon;
    if (look.title !== undefined) tile.title = look.title;
    if (look.on !== undefined) tile.classList.toggle("on", look.on);
    if (look.current !== undefined) {
      tile.classList.toggle("current", look.current);
      tile.setAttribute("aria-pressed", String(look.current));
    }
  }

  private tile(tool: ToolboxTool): HTMLButtonElement {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "toolbox-tile";
    tile.dataset["tool"] = tool.id;
    const icon = document.createElement("span");
    icon.className = "toolbox-icon";
    icon.innerHTML = tool.icon;
    const label = document.createElement("span");
    label.className = "toolbox-label";
    tile.append(icon, label);
    tile.addEventListener("click", () => {
      if (!tool.staysOpen) this.close();
      tool.run();
    });
    this.tiles.set(tool.id, tile);
    return tile;
  }

  private onKey(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      this.close();
      this.button.focus();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (!KEYS.has(e.key)) return;
    e.stopPropagation();
    const tiles = Array.from(this.tiles.values());
    const at = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0 || e.key === "Enter" || e.key === " ") return;
    e.preventDefault();
    const last = tiles.length - 1;
    const next = e.key === "ArrowLeft" ? at - 1
      : e.key === "ArrowRight" ? at + 1
      : e.key === "ArrowUp" ? at - COLUMNS
      : e.key === "ArrowDown" ? at + COLUMNS
      : e.key === "Home" ? 0 : last;
    tiles[Math.min(last, Math.max(0, next))]?.focus();
  }
}
