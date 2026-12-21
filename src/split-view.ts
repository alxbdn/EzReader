import { ICON_EYE, ICON_PEN } from "./icons";
import { splitFileName } from "./file-paths";
import { VIEWER_PADDING } from "./window-fit";

const ICON_SPLIT = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>`;

export interface CompanionSource {
  path: string;
  password: string | null;
  page: number;
}

export interface CompanionViewer {
  isLoaded(): boolean;
  load(path: string): Promise<void>;
  loadWithPassword(path: string, password: string): Promise<void>;
  setScale(scale: number): Promise<void>;
  goToPage(page: number, behavior?: ScrollBehavior): void;
  close(): Promise<void>;
  readonly pageWidthPt: number;
  onResizeCb?: () => void;
}

export interface SplitViewHost {
  source(id: number): CompanionSource | null;
  title(id: number): string;
  activate(id: number): void;
  rename(stem: string): void;
  canRename(): boolean;
  compare?(activeId: number, companionId: number): void;
}

export interface SplitViewLabels {
  editing: string;
  clickToEdit: string;
  dropTitle: string;
  dropHint: string;
  rename: string;
  syncScroll: string;
  compare: string;
}

export class SplitView {
  readonly companionEl: HTMLElement;
  private readonly divider: HTMLElement;
  private readonly dropEl: HTMLElement;
  private readonly mainPill: HTMLElement;
  private readonly companionPill: HTMLElement;
  private readonly splitBar: HTMLElement;
  private readonly syncBtn: HTMLButtonElement;
  private readonly compareBtn: HTMLButtonElement;
  private syncScrollEnabled = false;
  private syncingScroll = false;
  private companionDown: { x: number; y: number } | null = null;
  private labels: SplitViewLabels = {
    editing: "editing",
    clickToEdit: "click to edit",
    dropTitle: "Open side by side",
    dropHint: "Release to show {name} next to {other}",
    rename: "Double-click to rename (F2)",
    syncScroll: "Sync scroll",
    compare: "Compare",
  };
  private viewer: CompanionViewer | null = null;
  private shown: { id: number; path: string } | null = null;
  private activeId: number | null = null;
  private companionId: number | null = null;
  private renaming: HTMLInputElement | null = null;
  private loading = 0;

  constructor(
    private readonly mainEl: HTMLElement,
    private readonly host: SplitViewHost,
    private readonly createViewer: (el: HTMLElement) => CompanionViewer,
  ) {
    this.divider = document.createElement("div");
    this.divider.className = "split-divider";
    this.divider.hidden = true;
    this.companionEl = document.createElement("div");
    this.companionEl.className = "viewer-scroll companion-scroll";
    this.companionEl.hidden = true;
    this.mainEl.after(this.divider, this.companionEl);
    this.mainPill = this.pill("main");
    this.companionPill = this.pill("companion");
    this.splitBar = document.createElement("div");
    this.splitBar.className = "split-actions";
    this.splitBar.hidden = true;
    this.syncBtn = document.createElement("button");
    this.syncBtn.type = "button";
    this.syncBtn.className = "split-action-btn";
    this.syncBtn.dataset["splitAction"] = "sync";
    this.syncBtn.setAttribute("aria-pressed", "false");
    this.syncBtn.textContent = this.labels.syncScroll;
    this.syncBtn.addEventListener("click", () => this.toggleSyncScroll());
    this.compareBtn = document.createElement("button");
    this.compareBtn.type = "button";
    this.compareBtn.className = "split-action-btn";
    this.compareBtn.dataset["splitAction"] = "diff";
    this.compareBtn.textContent = this.labels.compare;
    this.compareBtn.addEventListener("click", () => {
      if (this.activeId !== null && this.companionId !== null) this.host.compare?.(this.activeId, this.companionId);
    });
    this.splitBar.append(this.syncBtn, this.compareBtn);
    this.dropEl = document.createElement("div");
    this.dropEl.className = "split-drop";
    this.dropEl.hidden = true;
    document.body.append(this.mainPill, this.companionPill, this.splitBar, this.dropEl);
    this.companionEl.addEventListener("pointerdown", (e) => {
      if (e.target === this.companionEl) { this.companionDown = null; return; }
      this.companionDown = { x: e.clientX, y: e.clientY };
    }, true);
    this.companionEl.addEventListener("pointerup", (e) => {
      const start = this.companionDown;
      this.companionDown = null;
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5) return;
      const sel = window.getSelection()?.toString() ?? "";
      if (sel.length > 0) return;
      this.activateCompanion();
    }, true);
    this.companionPill.addEventListener("click", () => this.activateCompanion());
    this.mainPill.addEventListener("click", () => this.startRename());
    for (const [pane, pill] of [[this.mainEl, this.mainPill], [this.companionEl, this.companionPill]] as const) {
      pane.addEventListener("pointerenter", () => pill.classList.add("near"));
      pane.addEventListener("pointerleave", () => pill.classList.remove("near"));
    }
    const place = () => this.place();
    new ResizeObserver(place).observe(this.mainEl);
    new ResizeObserver(place).observe(this.companionEl);
    window.addEventListener("resize", place);
    this.mainEl.addEventListener("scroll", () => {
      place();
      this.mirrorScroll(this.mainEl, this.companionEl);
    }, { passive: true });
    this.companionEl.addEventListener("scroll", () => {
      this.mirrorScroll(this.companionEl, this.mainEl);
    }, { passive: true });
  }

  get isShown(): boolean { return !this.companionEl.hidden; }
  get isSyncScroll(): boolean { return this.syncScrollEnabled; }

  toggleSyncScroll(force?: boolean): void {
    this.syncScrollEnabled = force ?? !this.syncScrollEnabled;
    this.syncBtn.classList.toggle("active", this.syncScrollEnabled);
    this.syncBtn.setAttribute("aria-pressed", String(this.syncScrollEnabled));
  }

  private mirrorScroll(src: HTMLElement, dst: HTMLElement): void {
    if (!this.syncScrollEnabled || this.syncingScroll || !this.isShown) return;
    const srcMax = src.scrollHeight - src.clientHeight;
    const dstMax = dst.scrollHeight - dst.clientHeight;
    if (srcMax <= 0 || dstMax <= 0) return;
    const ratio = src.scrollTop / srcMax;
    this.syncingScroll = true;
    dst.scrollTop = Math.round(ratio * dstMax);
    requestAnimationFrame(() => { this.syncingScroll = false; });
  }

  applyTranslations(labels: Partial<SplitViewLabels>): void {
    this.labels = { ...this.labels, ...Object.fromEntries(Object.entries(labels).filter(([, v]) => v)) };
    this.updatePills();
  }

  render(activeId: number | null, companionId: number | null): void {
    this.activeId = activeId;
    this.companionId = companionId;
    const source = companionId === null ? null : this.host.source(companionId);
    if (companionId === null || !source) {
      this.hide();
      return;
    }
    this.show();
    if (this.shown?.id !== companionId || this.shown.path !== source.path) void this.load(companionId, source);
    this.updatePills();
  }

  showDrop(name: string, other: string): void {
    const zone = this.mainEl.getBoundingClientRect();
    const half = zone.width / 2;
    Object.assign(this.dropEl.style, {
      left: `${zone.left + half}px`, top: `${zone.top}px`, width: `${half}px`, height: `${zone.height}px`,
    });
    const hint = this.labels.dropHint.replace("{name}", name).replace("{other}", other);
    this.dropEl.innerHTML = `<div class="split-drop-zone"><span class="split-drop-tile">${ICON_SPLIT}</span><span class="split-drop-title"></span><span class="split-drop-hint"></span></div>`;
    this.dropEl.querySelector(".split-drop-title")!.textContent = this.labels.dropTitle;
    this.dropEl.querySelector(".split-drop-hint")!.textContent = hint;
    this.dropEl.hidden = false;
  }

  hideDrop(): void {
    this.dropEl.hidden = true;
  }

  isOverViewer(x: number, y: number): boolean {
    for (const el of [this.mainEl, this.companionEl]) {
      if (el.hidden || el.offsetParent === null) continue;
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    }
    return false;
  }

  private pill(kind: "main" | "companion"): HTMLElement {
    const el = document.createElement("button");
    el.type = "button";
    el.className = `pane-pill pane-pill-${kind}`;
    el.hidden = true;
    el.addEventListener("pointerenter", () => el.classList.add("near"));
    el.addEventListener("pointerleave", () => el.classList.remove("near"));
    return el;
  }

  private activateCompanion(): void {
    if (this.companionId !== null) this.host.activate(this.companionId);
  }

  private show(): void {
    if (this.isShown) return;
    this.divider.hidden = false;
    this.companionEl.hidden = false;
    this.mainPill.hidden = false;
    this.companionPill.hidden = false;
    this.splitBar.hidden = false;
    document.body.classList.add("split-view");
    requestAnimationFrame(() => this.place());
  }

  private hide(): void {
    this.hideDrop();
    this.endRename(false);
    if (!this.isShown && !this.shown) return;
    this.divider.hidden = true;
    this.companionEl.hidden = true;
    this.mainPill.hidden = true;
    this.companionPill.hidden = true;
    this.splitBar.hidden = true;
    document.body.classList.remove("split-view");
    this.shown = null;
    this.loading++;
    if (this.viewer?.isLoaded()) void this.viewer.close();
  }

  private async load(id: number, source: CompanionSource): Promise<void> {
    const run = ++this.loading;
    this.shown = { id, path: source.path };
    this.viewer ??= this.createViewer(this.companionEl);
    const viewer = this.viewer;
    viewer.onResizeCb = () => void this.fit();
    try {
      if (source.password) await viewer.loadWithPassword(source.path, source.password);
      else await viewer.load(source.path);
    } catch {
      if (run === this.loading) this.shown = null;
      return;
    }
    if (run !== this.loading) return;
    await this.fit();
    if (source.page > 1) viewer.goToPage(source.page, "instant");
  }

  private async fit(): Promise<void> {
    const viewer = this.viewer;
    if (!viewer?.isLoaded() || this.companionEl.hidden) return;
    const width = this.companionEl.clientWidth - VIEWER_PADDING;
    if (width > 0) await viewer.setScale(width / viewer.pageWidthPt);
  }

  private updatePills(): void {
    this.syncBtn.textContent = this.labels.syncScroll;
    this.compareBtn.textContent = this.labels.compare;
    this.compareBtn.hidden = !this.host.compare;
    const partner = this.companionId;
    if (this.activeId === null || partner === null) return;
    if (!this.renaming) this.fillPill(this.mainPill, ICON_PEN, this.host.title(this.activeId), this.labels.editing);
    this.mainPill.title = this.host.canRename() ? this.labels.rename : "";
    this.fillPill(this.companionPill, ICON_EYE, this.host.title(partner), this.labels.clickToEdit);
  }

  private fillPill(pill: HTMLElement, icon: string, name: string, hint: string): void {
    pill.innerHTML = `<span class="pane-pill-icon">${icon}</span><span class="pane-pill-name"></span><span class="pane-pill-hint"></span>`;
    pill.querySelector(".pane-pill-name")!.textContent = name;
    pill.querySelector(".pane-pill-hint")!.textContent = `· ${hint}`;
  }

  private place(): void {
    if (!this.isShown) return;
    for (const [pane, pill] of [[this.mainEl, this.mainPill], [this.companionEl, this.companionPill]] as const) {
      const r = pane.getBoundingClientRect();
      pill.style.left = `${r.left + r.width / 2}px`;
      pill.style.top = `${r.top + 8}px`;
      pill.style.maxWidth = `${Math.max(120, r.width - 32)}px`;
    }
    const divRect = this.divider.getBoundingClientRect();
    this.splitBar.style.left = `${divRect.left + divRect.width / 2}px`;
    this.splitBar.style.bottom = `14px`;
  }

  private startRename(): void {
    if (this.renaming || this.activeId === null || !this.host.canRename()) return;
    const [stem, ext] = splitFileName(this.host.title(this.activeId));
    const field = document.createElement("label");
    field.className = "pane-pill-field";
    const input = document.createElement("input");
    input.className = "pane-pill-input";
    input.value = stem;
    input.spellcheck = false;
    input.autocomplete = "off";
    input.setAttribute("aria-label", this.labels.rename);
    input.size = Math.max(4, stem.length);
    const extEl = document.createElement("span");
    extEl.textContent = ext;
    field.append(input, extEl);
    this.mainPill.querySelector(".pane-pill-name")?.replaceWith(field);
    this.mainPill.querySelector(".pane-pill-hint")?.remove();
    this.mainPill.classList.add("renaming");
    this.renaming = input;
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); this.endRename(true); }
      else if (e.key === "Escape") { e.preventDefault(); this.endRename(false); }
    });
    input.addEventListener("input", () => { input.size = Math.max(4, input.value.length); });
    input.addEventListener("blur", () => this.endRename(true));
    for (const type of ["click", "pointerdown"] as const) field.addEventListener(type, (e) => e.stopPropagation());
    input.focus();
    input.select();
  }

  private endRename(commit: boolean): void {
    const input = this.renaming;
    if (!input) return;
    this.renaming = null;
    this.mainPill.classList.remove("renaming");
    const stem = input.value.trim();
    const [current] = splitFileName(this.activeId === null ? "" : this.host.title(this.activeId));
    this.updatePills();
    if (commit && stem && stem !== current) this.host.rename(stem);
  }
}
