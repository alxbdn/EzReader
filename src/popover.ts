const shown: Popover[] = [];
const EDGE = 8;
const DWELL_MS = 300;
const LEAVE_MS = 300;

export interface PopoverOptions {
  onOpen?: () => void;
  hover?: boolean;
  busy?: () => boolean;
}

function onPointerDown(e: Event): void {
  for (const p of [...shown].reverse()) if (!p.owns(e.target)) p.close();
}

function onKeyDown(e: KeyboardEvent): void {
  const top = shown[shown.length - 1];
  if (e.key !== "Escape" || !top || top.isBusy) return;
  e.preventDefault();
  e.stopPropagation();
  top.close();
  top.button.focus();
}

export class Popover {
  private pinned = false;
  private timer = 0;

  constructor(readonly button: HTMLButtonElement, private readonly panel: HTMLElement, private readonly opts: PopoverOptions = {}) {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => this.onClick());
    panel.addEventListener("pointerdown", () => { this.pinned = true; });
    panel.addEventListener("focusin", () => { this.pinned = true; });
    if (!opts.hover) return;
    for (const el of [button, panel]) {
      el.addEventListener("pointerenter", (e) => this.onEnter(e));
      el.addEventListener("pointerleave", () => this.onLeave());
    }
  }

  get isOpen(): boolean { return shown.includes(this); }
  get isBusy(): boolean { return this.opts.busy?.() ?? false; }

  owns(target: EventTarget | null): boolean {
    return target instanceof Node && (this.button.contains(target) || this.panel.contains(target));
  }

  open(): void {
    clearTimeout(this.timer);
    if (this.isOpen) return;
    for (const other of [...shown]) other.close();
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    shown.push(this);
    this.panel.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    this.opts.onOpen?.();
    this.keepInWindow();
  }

  close(): void {
    clearTimeout(this.timer);
    this.pinned = false;
    const at = shown.indexOf(this);
    if (at === -1) return;
    shown.splice(at, 1);
    this.panel.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
    if (shown.length > 0) return;
    document.removeEventListener("pointerdown", onPointerDown, true);
    document.removeEventListener("keydown", onKeyDown, true);
  }

  private onClick(): void {
    if (this.isOpen && this.pinned) { this.close(); return; }
    this.open();
    this.pinned = true;
  }

  private onEnter(e: PointerEvent): void {
    clearTimeout(this.timer);
    if (this.isOpen || e.pointerType === "touch" || e.buttons !== 0) return;
    this.timer = window.setTimeout(() => this.open(), DWELL_MS);
  }

  private onLeave(): void {
    clearTimeout(this.timer);
    if (this.isOpen && !this.pinned) this.timer = window.setTimeout(() => this.close(), LEAVE_MS);
  }

  private keepInWindow(): void {
    this.panel.style.marginLeft = "";
    const past = this.panel.getBoundingClientRect().right + EDGE - document.documentElement.clientWidth;
    if (past > 0) this.panel.style.marginLeft = `${-past}px`;
  }
}
