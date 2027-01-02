import {
  type ActiveToolState,
  type ToolKind,
  CSS_UNITS,
  MIN_SCALE,
  MAX_SCALE,
} from "./models";
import { getTranslations, type Translations } from "./i18n";
import { isMac } from "./platform";
import { MacMenu, type OpenReader } from "./mac-menu";
import { matchesShortcut, type KeyPress } from "./shortcuts";
import { PagesButton, ThemeSwitch, ZoomControl, type Spread } from "./view-controls";
import {
  ICON_INFO,
  ICON_TOOLBOX,
  ICON_ACTUAL_SIZE,
  ICON_SETTINGS,
  ICON_MODE_READ,
  ICON_MODE_ANNOTATE,
  ICON_MODE_EDIT,
  ICON_SIDEBAR,
  ICON_SAVE,
  ICON_UNDO,
  ICON_REDO,
  ICON_HAND,
  ICON_POINTER,
  ICON_EXPORT,
  ICON_COMPRESS_LAYERS,
  ICON_CIRCLE_CHECK,
  ICON_COPY,
  ICON_DOC,
  ICON_FOLDER,
  ICON_FIT_HEIGHT,
  ICON_FIT_WIDTH,
  ICON_FULLSCREEN,
  ICON_IDENTIFY,
  ICON_IMAGE,
  ICON_LOCK,
  ICON_MINUS,
  ICON_MOON,
  ICON_OCR,
  ICON_PAGES_1,
  ICON_PAGES_2,
  ICON_PAGES_2_EVEN,
  ICON_PLUS,
  ICON_PRESENT,
  ICON_PRINT,
  ICON_READ_ALOUD,
  ICON_SCROLL_HORIZONTAL,
  ICON_SCROLL_VERTICAL,
  ICON_SEARCH_MIRRORED,
  ICON_TOUR,
  ICON_TURN_LEFT,
  ICON_TURN_RIGHT,
  ICON_WATERMARK,
} from "./icons";
import { SearchPill } from "./search-pill";
import { BrightnessButton } from "./brightness-button";
import { Toolbox, type ToolboxTool } from "./toolbox";
import { blockedWhileProtected } from "./read-only";
import type { RedactTarget } from "./redact-finder";

export type AppMode = "read" | "annotate" | "edit";
export type PointerMode = "hand" | "select";

export type ToolbarEvent =
  | { type: "open" }
  | { type: "save" }
  | { type: "save-as" }
  | { type: "export" }
  | { type: "compress" }
  | { type: "watermark" }
  | { type: "identify-copy" }
  | { type: "bookmark" }
  | { type: "find-fields" }
  | { type: "add-folder" }
  | { type: "password" }
  | { type: "ocr" }
  | { type: "tour" }
  | { type: "rotate"; pages?: number[]; quarterTurns: number }
  | { type: "zoom-in" }
  | { type: "zoom-out" }
  | { type: "zoom-set"; scale: number }
  | { type: "zoom-reset" }
  | { type: "zoom-real" }
  | { type: "zoom-wheel"; px: number }
  | { type: "columns"; n: number | null; even?: boolean }
  | { type: "scroll-mode"; mode: "vertical" | "horizontal" }
  | { type: "info" }
  | { type: "fullscreen" }
  | { type: "present" }
  | { type: "read-aloud" }
  | { type: "fit-width" }
  | { type: "fit-height" }
  | { type: "mode-change"; mode: AppMode }
  | { type: "pointer-mode"; mode: PointerMode }
  | { type: "rename"; stem: string }
  | { type: "tool-change"; tool: ToolKind }
  | { type: "style-change"; style: ActiveToolState }
  | { type: "signature" }
  | { type: "sign-certificate" }
  | { type: "signature-use"; id: string }
  | { type: "signature-delete"; id: string }
  | { type: "draft-apply" }
  | { type: "image-browse" }
  | { type: "stamp-create" }
  | { type: "stamp-delete"; id: string }
  | { type: "stamp-size"; id: string; size: number }
  | { type: "adjust"; kind: "crop" | "straighten" }
  | { type: "draft-discard" }
  | { type: "pages" }
  | { type: "toggle-sidebar" }
  | { type: "select-all-pages" }
  | { type: "insert-blank" }
  | { type: "insert-pdf" }
  | { type: "extract-pages" }
  | { type: "split" }
  | { type: "print" }
  | { type: "settings" }
  | { type: "theme"; dark: boolean }
  | { type: "toggle-theme" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "duplicate" }
  | { type: "find" }
  | { type: "redact-search"; query: string }
  | { type: "redact-all"; target: RedactTarget; hide: boolean }
  | { type: "insert-image" }
  | { type: "insert-image-page" };

type EventHandler = (e: ToolbarEvent) => void;

export type ReaderTool = "read-aloud" | "zoom" | "search" | "export" | "brightness" | "pages" | "info";

const NO_TOOLS: ReadonlySet<ReaderTool> = new Set();

interface MenuItemDef {
  label: keyof Translations;
  icon: string;
  appMenu?: boolean;
  voices?: boolean;
  shortcut?: string;
  command: ToolbarEvent;
  action: () => void;
  requiresDoc?: boolean;
  readers?: readonly OpenReader[];
  mark?: { id: string; kind: "radio" | "check" };
}

interface MenuDef {
  id: string;
  label: keyof Translations;
  items: (MenuItemDef | null)[];
}

const GUARDED = new Set<ToolbarEvent["type"]>([
  "open", "save", "save-as", "export", "compress", "password", "ocr", "tour", "print", "settings", "split", "rotate",
  "insert-blank", "insert-pdf", "insert-image", "insert-image-page", "extract-pages", "present",
]);

export class Toolbar {
  private handlers: EventHandler[] = [];

  private menuBarEl: HTMLElement;
  private contextEl: HTMLElement;
  readonly search: SearchPill;

  private activeMenuId: string | null = null;
  private dropdowns = new Map<string, HTMLElement>();
  private menuButtons = new Map<string, HTMLButtonElement>();
  private docMenuEntries: [HTMLButtonElement, readonly OpenReader[]][] = [];
  private voiceEntries: HTMLElement[] = [];
  private docLoaded = false;
  private reader: OpenReader | null = null;
  private readerTools = NO_TOOLS;
  private markEntries = new Map<string, HTMLButtonElement>();
  private shortcutEls: [HTMLElement, string][] = [];

  private mode: AppMode = "read";
  private pointer: PointerMode = "select";
  private modeBtns: HTMLButtonElement[] = [];
  private pointerBtn!: HTMLButtonElement;
  private zoom!: ZoomControl;
  readonly brightness = new BrightnessButton();
  private pages!: PagesButton;
  private toolbox!: Toolbox;
  private sidebarBtn!: HTMLButtonElement;
  private saveBtn!: HTMLButtonElement;
  private exportBtn!: HTMLButtonElement;
  private speaker: HTMLButtonElement | null = null;
  private infoBtn!: HTMLButtonElement;
  private themeSwitch!: ThemeSwitch;
  private parts: [HTMLElement, ReaderTool | null][] = [];
  private rowFit: ResizeObserver | null = null;

  private macMenu: MacMenu | null = null;

  private _i18nText  = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();

  constructor() {
    this.menuBarEl = document.getElementById("menubar-row")!;
    this.contextEl = document.getElementById("context-toolbar")!;
    this.search = new SearchPill();
    this.buildMenuBar();
    if (isMac && "__TAURI_INTERNALS__" in window) {
      document.body.classList.add("mac");
      const welcomeKeys = document.querySelector(".welcome-shortcut");
      if (welcomeKeys) welcomeKeys.innerHTML = "<kbd>⌘</kbd> <kbd>O</kbd>";
      this.macMenu = new MacMenu(this.getMenuDefs().map((menu) => ({ ...menu, items: menu.items.filter((item) => !item?.voices) })), getTranslations("en"));
    }
    this.buildContextToolbar();
    this.setupMenuInteraction();
    this.setLoaded(false);
  }

  on(handler: EventHandler): void {
    this.handlers.push(handler);
  }

  private _lastT: Translations | null = null;

  applyTranslations(t: Translations): void {
    this._lastT = t;
    this._i18nText.forEach((key, el)  => { const v = t[key]; if (v !== undefined) el.textContent = v; });
    this._i18nTitle.forEach((key, el) => { const v = t[key]; if (v !== undefined) el.title = v; });
    const shift = t.kbdShift ?? "Shift";
    for (const [el, raw] of this.shortcutEls) el.textContent = raw.replace("Shift", shift);
    this.syncPointerBtn();
    this.zoom.applyTranslations(t);
    this.pages.applyTranslations(t);
    this.syncPagesTile();
    this.toolbox.setTitle(t.ttMore ?? "More tools");
    this.brightness.setTitle(t.settingsBrightness ?? "Page brightness");
    this.themeSwitch.applyTranslations(t);
    this.search.applyTranslations(t);
    this.macMenu?.applyTranslations(t);
  }

  private reg(el: HTMLElement, text?: keyof Translations, title?: keyof Translations): void {
    if (text)  this._i18nText.set(el, text);
    if (title) this._i18nTitle.set(el, title);
  }

  private emit(e: ToolbarEvent): void {
    if (this.refusedReadOnly(e)) return;
    if (GUARDED.has(e.type) && !this.allowed()) return;
    this.handlers.forEach((h) => h(e));
  }

  private readOnly = false;
  private readOnlyRefused: (() => void) | null = null;

  onReadOnlyRefused(cb: () => void): void { this.readOnlyRefused = cb; }

  get isReadOnly(): boolean { return this.readOnly; }

  setReadOnly(on: boolean): void {
    this.readOnly = on;
    document.body.classList.toggle("read-only", on);
    if (on && this.mode !== "read") {
      this.mode = "read";
      this.syncModeBtns();
      this.handlers.forEach((h) => h({ type: "mode-change", mode: "read" }));
    }
  }

  private refusedReadOnly(e: ToolbarEvent): boolean {
    if (!this.readOnly || !blockedWhileProtected(e)) return false;
    this.readOnlyRefused?.();
    return true;
  }

  private blocker: (() => void) | null = null;
  private guards: (() => boolean)[] = [];

  setBlocker(shake: (() => void) | null): void { this.blocker = shake; }

  addGuard(check: () => boolean): void { this.guards.push(check); }

  allowed(): boolean {
    if (this.blocker) { this.blocker(); return false; }
    return this.guards.every((check) => check());
  }

  get currentMode(): AppMode { return this.mode; }
  get pointerMode(): PointerMode { return this.pointer; }

  updateZoom(scale: number): void {
    this.showZoom(scale / CSS_UNITS * 100);
  }

  showZoom(percent: number): void {
    this.zoom.show(percent);
  }

  updateFitMode(_mode: "none" | "fit-width" | "fit-height" | "fit-page"): void {}

  updateLayout(columns: number, mode: "vertical" | "horizontal", even = false): void {
    const two = mode === "vertical" && columns >= 2;
    this.pages.show(!two ? "1" : even ? "2-even" : "2-odd");
    this.syncPagesTile();
    this.setMark("cols-1", mode === "vertical" && !two);
    this.setMark("cols-2", two && !even);
    this.setMark("cols-2-even", two && even);
    this.setMark("scroll-vertical", mode === "vertical");
    this.setMark("scroll-horizontal", mode === "horizontal");
  }

  private syncPagesTile(): void {
    this.toolbox.show("pages", { icon: this.pages.icon, title: this.pages.el.title });
  }

  private setMark(id: string, on: boolean): void {
    this.macMenu?.setMark(id, on);
    const entry = this.markEntries.get(id);
    if (!entry) return;
    entry.classList.toggle("marked", on);
    entry.setAttribute("aria-checked", String(on));
  }

  setInfoOpen(open: boolean): void {
    this.toolbox.show("info", { current: open });
    this.infoBtn.classList.toggle("active", open);
    this.infoBtn.setAttribute("aria-pressed", String(open));
  }

  setDocTitle(name: string | null, dirty: boolean): void {
    this.saveBtn.classList.toggle("dirty", !!name && dirty);
    document.title = name ? `${dirty ? "• " : ""}${name} – EzReader` : "EzReader";
  }

  private syncThemeMark(): void {
    this.setMark("dark-theme", document.documentElement.dataset["theme"] === "dark");
  }

  updateSidebar(visible: boolean): void {
    this.sidebarBtn.classList.toggle("active", visible);
    this.sidebarBtn.setAttribute("aria-pressed", String(visible));
    this.setMark("sidebar", visible);
  }

  setLoaded(loaded: boolean): void {
    this.contextEl.classList.toggle("tb-idle", !loaded);
    this.docLoaded = loaded;
    this.syncTools();
    this.syncDocMenu();
    this.macMenu?.setLoaded(loaded);
    if (!loaded) this.search.close();
  }

  setSpeaker(button: HTMLButtonElement): void {
    if (button === this.speaker) return;
    if (this.speaker) this.speaker.replaceWith(button);
    else this.sidebarBtn.after(button);
    this.speaker = button;
    this.syncTools();
    this.rowFit?.observe(button);
  }

  showReadAloud(available: boolean): void {
    for (const entry of this.voiceEntries) entry.hidden = !available;
  }

  setReader(reader: OpenReader | null, tools = NO_TOOLS): void {
    this.reader = reader;
    this.readerTools = tools;
    this.syncTools();
    this.syncDocMenu();
    this.macMenu?.setReader(reader);
  }

  private syncTools(): void {
    const speaker: [HTMLElement, ReaderTool][] = this.speaker ? [[this.speaker, "read-aloud"]] : [];
    for (const [el, tool] of [...this.parts, ...speaker]) {
      el.inert = !this.docLoaded && !(tool !== null && this.readerTools.has(tool));
    }
  }

  setConverting(on: boolean): void { this.exportBtn.disabled = on; }

  private syncDocMenu(): void {
    for (const [btn, readers] of this.docMenuEntries) btn.disabled = !(this.docLoaded || (this.reader !== null && readers.includes(this.reader)));
  }

  setSaving(on: boolean): void {
    this.saveBtn.classList.toggle("saving", on);
  }

  flashSave(result: "ok" | "error"): void {
    const cls = result === "ok" ? "save-ok" : "save-error";
    this.saveBtn.classList.remove("save-ok", "save-error");
    void this.saveBtn.offsetWidth;
    this.saveBtn.classList.add(cls);
    window.setTimeout(() => this.saveBtn.classList.remove(cls), 1200);
  }

  private sep(): HTMLElement {
    const d = document.createElement("div");
    d.className = "toolbar-sep";
    return d;
  }

  private segment(...children: HTMLElement[]): HTMLElement {
    const d = document.createElement("div");
    d.className = "toolbar-segment";
    d.append(...children);
    return d;
  }

  private btn(label: string, title: string, cls = "btn"): HTMLButtonElement {
    const b = document.createElement("button");
    b.className = cls;
    b.innerHTML = label;
    b.title = title;
    return b;
  }

  private getMenuDefs(): MenuDef[] {
    const menus: { id: string; label: keyof Translations; items: (Omit<MenuItemDef, "action"> | null)[] }[] = [
      {
        id: "file",
        label: "menuFile",
        items: [
          { label: "menuOpen", icon: ICON_DOC, shortcut: "Ctrl+O", command: { type: "open" } },
          { label: "folderAdd", icon: ICON_FOLDER, command: { type: "add-folder" } },
          null,
          { label: "btnSave", icon: ICON_SAVE, shortcut: "Ctrl+S", command: { type: "save" }, requiresDoc: true },
          { label: "menuSaveAs", icon: ICON_COPY, shortcut: "Ctrl+Shift+S", command: { type: "save-as" }, requiresDoc: true },
          null,
          { label: "menuExport", icon: ICON_EXPORT, command: { type: "export" }, requiresDoc: true, readers: isMac ? [] : ["book"] },
          { label: "menuPrintDialog", icon: ICON_PRINT, shortcut: "Ctrl+P", command: { type: "print" }, requiresDoc: true },
          null,
          { label: "menuSettingsDialog", icon: ICON_SETTINGS, shortcut: "Ctrl+,", command: { type: "settings" }, appMenu: true },
        ],
      },
      {
        id: "edit",
        label: "menuEdit",
        items: [
          { label: "menuUndo", icon: ICON_UNDO, shortcut: "Ctrl+Z", command: { type: "undo" }, requiresDoc: true },
          { label: "menuRedo", icon: ICON_REDO, shortcut: "Ctrl+Y", command: { type: "redo" }, requiresDoc: true },
          { label: "menuDuplicate", icon: ICON_COPY, shortcut: "Ctrl+D", command: { type: "duplicate" }, requiresDoc: true },
          null,
          { label: "menuFind", icon: ICON_SEARCH_MIRRORED, shortcut: "Ctrl+F", command: { type: "find" }, requiresDoc: true },
          { label: "menuSelectAllPages", icon: ICON_CIRCLE_CHECK, command: { type: "select-all-pages" }, requiresDoc: true },
          null,
          { label: "menuInsertBlank", icon: ICON_PLUS, command: { type: "insert-blank" }, requiresDoc: true },
          { label: "menuInsertPdf", icon: ICON_DOC, command: { type: "insert-pdf" }, requiresDoc: true },
          { label: "menuInsertImage", icon: ICON_IMAGE, command: { type: "insert-image" }, requiresDoc: true },
          { label: "menuInsertImagePage", icon: ICON_IMAGE, command: { type: "insert-image-page" }, requiresDoc: true },
          null,
          { label: "ctxRotateRight", icon: ICON_TURN_RIGHT, shortcut: "Ctrl+R", command: { type: "rotate", quarterTurns: 1 }, requiresDoc: true },
          { label: "sbRotateLeft", icon: ICON_TURN_LEFT, shortcut: "Ctrl+Shift+R", command: { type: "rotate", quarterTurns: -1 }, requiresDoc: true },
          null,
          { label: "menuExtractPages", icon: ICON_EXPORT, command: { type: "extract-pages" }, requiresDoc: true },
          { label: "menuSplit", icon: ICON_PAGES_2, command: { type: "split" }, requiresDoc: true },
        ],
      },
      {
        id: "view",
        label: "menuView",
        items: [
          { label: "menuZoomIn", icon: ICON_PLUS, shortcut: "Ctrl++", command: { type: "zoom-in" }, requiresDoc: true, readers: ["book", "web page", "Markdown file"] },
          { label: "menuZoomOut", icon: ICON_MINUS, shortcut: "Ctrl+-", command: { type: "zoom-out" }, requiresDoc: true, readers: ["book", "web page", "Markdown file"] },
          { label: "menuActualSize", icon: ICON_ACTUAL_SIZE, shortcut: "Ctrl+0", command: { type: "zoom-reset" }, requiresDoc: true, readers: ["book", "web page", "Markdown file"] },
          null,
          { label: "menuFitWidth", icon: ICON_FIT_WIDTH, command: { type: "fit-width" }, requiresDoc: true },
          { label: "menuFitHeight", icon: ICON_FIT_HEIGHT, command: { type: "fit-height" }, requiresDoc: true },
          null,
          { label: "ttPages1", icon: ICON_PAGES_1, command: { type: "columns", n: 1, even: false }, requiresDoc: true, readers: ["book"], mark: { id: "cols-1", kind: "radio" } },
          { label: "ttPages2", icon: ICON_PAGES_2, command: { type: "columns", n: 2, even: false }, requiresDoc: true, readers: ["book"], mark: { id: "cols-2", kind: "radio" } },
          { label: "ttPages2Even", icon: ICON_PAGES_2_EVEN, command: { type: "columns", n: 2, even: true }, requiresDoc: true, readers: ["book"], mark: { id: "cols-2-even", kind: "radio" } },
          null,
          { label: "ttScrollVertical", icon: ICON_SCROLL_VERTICAL, command: { type: "scroll-mode", mode: "vertical" }, requiresDoc: true, mark: { id: "scroll-vertical", kind: "radio" } },
          { label: "menuScrollHorizontal", icon: ICON_SCROLL_HORIZONTAL, command: { type: "scroll-mode", mode: "horizontal" }, requiresDoc: true, mark: { id: "scroll-horizontal", kind: "radio" } },
          null,
          { label: "menuPageSidebar", icon: ICON_SIDEBAR, command: { type: "toggle-sidebar" }, requiresDoc: true, readers: ["book", "web page", "Markdown file"], mark: { id: "sidebar", kind: "check" } },
          null,
          { label: "menuPresent", icon: ICON_PRESENT, shortcut: "F5", command: { type: "present" }, requiresDoc: true },
          { label: "menuFullscreen", icon: ICON_FULLSCREEN, shortcut: "F11", command: { type: "fullscreen" } },
          null,
          { label: "ttDarkTheme", icon: ICON_MOON, command: { type: "toggle-theme" }, mark: { id: "dark-theme", kind: "check" } },
        ],
      },
      {
        id: "tools",
        label: "menuTools",
        items: [
          { label: "btnCompress", icon: ICON_COMPRESS_LAYERS, shortcut: "Ctrl+Shift+E", command: { type: "compress" }, requiresDoc: true },
          { label: "menuProtect", icon: ICON_LOCK, command: { type: "password" }, requiresDoc: true },
          { label: "menuWatermark", icon: ICON_WATERMARK, command: { type: "watermark" }, requiresDoc: true },
          { label: "menuIdentify", icon: ICON_IDENTIFY, command: { type: "identify-copy" }, requiresDoc: true },
          null,
          { label: "menuOcr", icon: ICON_OCR, command: { type: "ocr" } },
          { label: "ttReadAloud", icon: ICON_READ_ALOUD, shortcut: "Ctrl+Shift+U", command: { type: "read-aloud" }, requiresDoc: true, readers: ["book", "Markdown file"], voices: true },
          null,
          { label: "tourMenu", icon: ICON_TOUR, command: { type: "tour" }, requiresDoc: true },
        ],
      },
    ];
    return menus.map((m) => ({ ...m, items: m.items.map((i) => i && { ...i, action: () => this.emit(i.command) }) }));
  }

  commandForKey(e: KeyPress): ToolbarEvent | null {
    this.shortcuts ??= this.getMenuDefs().flatMap((m) => m.items)
      .filter((i): i is MenuItemDef & { shortcut: string } => !!i?.shortcut)
      .map((i) => [i.shortcut, i.command] as [string, ToolbarEvent])
      .concat([["Ctrl+Shift+Z", { type: "redo" }]]);
    return this.shortcuts.find(([shortcut]) => matchesShortcut(shortcut, e))?.[1] ?? null;
  }

  private shortcuts: [string, ToolbarEvent][] | null = null;

  dispatch(e: ToolbarEvent): void { this.emit(e); }

  private buildMenuBar(): void {
    const menus = this.getMenuDefs();
    for (const menu of menus) {
      const wrapper = document.createElement("div");
      wrapper.className = "menubar-menu";
      wrapper.style.position = "relative";
      wrapper.style.display = "inline-block";

      const menuBtn = document.createElement("button");
      menuBtn.className = "menubar-item";
      menuBtn.dataset["menuId"] = menu.id;
      this.reg(menuBtn, menu.label);
      this.menuButtons.set(menu.id, menuBtn);

      const dropdown = document.createElement("div");
      dropdown.className = "menu-dropdown";

      for (const item of menu.items) {
        if (item === null) {
          const sep = document.createElement("div");
          sep.className = "menu-sep";
          dropdown.append(sep);
          continue;
        }

        const entry = document.createElement("button");
        entry.className = "menu-entry";
        entry.tabIndex = -1;

        const iconSpan = document.createElement("span");
        iconSpan.className = "menu-icon";
        iconSpan.innerHTML = item.icon;

        const labelSpan = document.createElement("span");
        labelSpan.className = "menu-label";
        this.reg(labelSpan, item.label);
        entry.append(iconSpan, labelSpan);

        if (item.mark) {
          entry.classList.add(`menu-${item.mark.kind}`);
          entry.setAttribute("role", item.mark.kind === "radio" ? "menuitemradio" : "menuitemcheckbox");
          entry.setAttribute("aria-checked", "false");
          this.markEntries.set(item.mark.id, entry);
        }

        if (item.shortcut) {
          const shortcutSpan = document.createElement("span");
          shortcutSpan.className = "shortcut";
          shortcutSpan.textContent = item.shortcut;
          this.shortcutEls.push([shortcutSpan, item.shortcut]);
          entry.append(shortcutSpan);
        }

        const action = item.action;
        entry.addEventListener("click", () => {
          this.closeAllMenus();
          action();
        });

        if (item.voices) {
          entry.hidden = true;
          this.voiceEntries.push(entry);
        }

        if (item.requiresDoc) {
          entry.disabled = true;
          this.docMenuEntries.push([entry, item.readers ?? []]);
        }

        dropdown.append(entry);
      }

      this.dropdowns.set(menu.id, dropdown);
      wrapper.append(menuBtn, dropdown);
      this.menuBarEl.append(wrapper);
    }
  }

  private setupMenuInteraction(): void {
    this.menuBarEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest(".menubar-item") as HTMLButtonElement | null;
      if (!btn) return;
      const id = btn.dataset["menuId"]!;
      if (this.activeMenuId === id) {
        this.closeAllMenus();
      } else {
        this.openMenu(id);
      }
    });

    this.menuBarEl.addEventListener("mouseover", (e) => {
      if (!this.activeMenuId) return;
      const btn = (e.target as HTMLElement).closest(".menubar-item") as HTMLButtonElement | null;
      if (!btn) return;
      const id = btn.dataset["menuId"]!;
      if (id !== this.activeMenuId) {
        this.openMenu(id);
      }
    });

    document.addEventListener("mousedown", (e) => {
      if (!this.activeMenuId) return;
      if (this.menuBarEl.contains(e.target as Node)) return;
      this.closeAllMenus();
    });

    document.addEventListener("keydown", (e) => {
      if (!this.activeMenuId) return;

      const dropdown = this.dropdowns.get(this.activeMenuId)!;
      const entries = Array.from(dropdown.querySelectorAll<HTMLButtonElement>(".menu-entry:not(:disabled, [hidden])"));
      const currentIdx = entries.indexOf(document.activeElement as HTMLButtonElement);

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.closeAllMenus();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = currentIdx < entries.length - 1 ? currentIdx + 1 : 0;
        entries[next]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const prev = currentIdx > 0 ? currentIdx - 1 : entries.length - 1;
        entries[prev]?.focus();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const menuIds = Array.from(this.menuButtons.keys());
        const curIdx = menuIds.indexOf(this.activeMenuId!);
        const nextIdx = e.key === "ArrowRight"
          ? (curIdx + 1) % menuIds.length
          : (curIdx - 1 + menuIds.length) % menuIds.length;
        this.openMenu(menuIds[nextIdx]);
      }
    });
  }

  private openMenu(id: string): void {
    if (this.activeMenuId && this.activeMenuId !== id) {
      this.dropdowns.get(this.activeMenuId)?.classList.remove("open");
      this.menuButtons.get(this.activeMenuId)?.classList.remove("open");
    }

    this.activeMenuId = id;
    const dropdown = this.dropdowns.get(id)!;
    const btn = this.menuButtons.get(id)!;
    dropdown.classList.add("open");
    btn.classList.add("open");

    requestAnimationFrame(() => {
      const rect = dropdown.getBoundingClientRect();
      if (rect.right > window.innerWidth) {
        dropdown.style.left = "auto";
        dropdown.style.right = "0";
      } else {
        dropdown.style.left = "0";
        dropdown.style.right = "auto";
      }
    });

    const first = dropdown.querySelector<HTMLButtonElement>(".menu-entry:not(:disabled, [hidden])");
    first?.focus();
  }

  private closeAllMenus(): void {
    if (!this.activeMenuId) return;
    this.dropdowns.get(this.activeMenuId)?.classList.remove("open");
    this.menuButtons.get(this.activeMenuId)?.classList.remove("open");
    this.activeMenuId = null;
  }

  private buildContextToolbar(): void {
    const main = document.createElement("div");
    main.className = "tb-row tb-main";
    this.contextEl.append(main);

    this.sidebarBtn = this.btn(ICON_SIDEBAR, "Show or hide the left panel", "icon-btn panel-toggle");
    this.reg(this.sidebarBtn, undefined, "ttPageSidebar");
    this.sidebarBtn.addEventListener("click", () => this.emit({ type: "toggle-sidebar" }));

    this.saveBtn = this.btn(ICON_SAVE, "Save (Ctrl+S)", "icon-btn tb-square tb-save");
    this.reg(this.saveBtn, undefined, "ttSave");
    this.saveBtn.addEventListener("click", () => this.emit({ type: "save" }));

    const undo = this.btn(ICON_UNDO, "Undo (Ctrl+Z)", "icon-btn");
    this.reg(undo, undefined, "ttUndo");
    undo.addEventListener("click", () => this.emit({ type: "undo" }));
    const redo = this.btn(ICON_REDO, "Redo (Ctrl+Y)", "icon-btn");
    this.reg(redo, undefined, "ttRedo");
    redo.addEventListener("click", () => this.emit({ type: "redo" }));

    this.pointerBtn = this.btn("", "", "icon-btn tb-square tb-toggle tb-pointer");
    this.pointerBtn.addEventListener("click", () => this.setPointerMode(this.pointer === "hand" ? "select" : "hand"));
    this.syncPointerBtn();

    this.zoom = new ZoomControl({
      wheel: (px) => this.emit({ type: "zoom-wheel", px }),
      set: (percent) => {
        const scale = percent / 100 * CSS_UNITS;
        this.updateZoom(scale);
        this.emit({ type: "zoom-set", scale });
      },
    }, { min: MIN_SCALE, max: MAX_SCALE });

    this.pages = new PagesButton((next: Spread) => {
      this.emit({ type: "columns", n: next === "1" ? 1 : 2, even: next === "2-even" });
    });

    const modeDefs: [AppMode, keyof Translations, string, string][] = [
      ["read", "modeRead", "Read", ICON_MODE_READ], ["annotate", "modeAnnotate", "Annotate", ICON_MODE_ANNOTATE], ["edit", "modeEdit", "Edit", ICON_MODE_EDIT],
    ];
    this.modeBtns = modeDefs.map(([mode, key, fb, icon]) => {
      const b = this.btn(icon, fb, "mode-btn");
      b.dataset["mode"] = mode;
      this.reg(b, undefined, key);
      b.addEventListener("click", () => this.setMode(mode));
      return b;
    });
    const modeSeg = this.segment(...this.modeBtns);
    modeSeg.classList.add("mode-segment");

    this.toolbox = this.buildToolbox();

    const action = (icon: string, title: string, key: keyof Translations, e: ToolbarEvent): HTMLButtonElement => {
      const b = this.btn(icon, title, "icon-btn");
      this.reg(b, undefined, key);
      b.addEventListener("click", () => this.emit(e));
      return b;
    };
    this.infoBtn = action(ICON_INFO, "Document info", "ttInfo", { type: "info" });
    const exportBtn = action(ICON_EXPORT, "Export or convert (pictures, Word, Excel…)", "ttExport", { type: "export" });
    exportBtn.classList.add("tb-square", "tb-export");
    this.exportBtn = exportBtn;
    const compress = action(ICON_COMPRESS_LAYERS, "Compress PDF", "ttCompress", { type: "compress" });
    const realSize = action(ICON_ACTUAL_SIZE, "Actual size (1:1)", "ttRealSize", { type: "zoom-real" });
    const history = this.segment(undo, redo);
    const actions = this.segment(
      compress,
      this.brightness.el,
      this.pages.el,
      realSize,
      this.infoBtn,
      action(ICON_SETTINGS, "Settings", "menuSettings", { type: "settings" }),
    );
    actions.classList.add("tb-actions");

    this.themeSwitch = new ThemeSwitch((dark) => this.emit({ type: "theme", dark }));
    this.syncThemeMark();
    if (typeof MutationObserver !== "undefined") {
      new MutationObserver(() => this.syncThemeMark())
        .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    }

    const right = document.createElement("div");
    right.className = "toolbar-group tb-right";
    right.append(this.toolbox.el, this.search.el, this.themeSwitch.el);

    const left = document.createElement("div");
    left.className = "toolbar-group tb-left";
    left.append(
      this.sidebarBtn, modeSeg, this.sep(),
      this.saveBtn, exportBtn, history, this.sep(),
      this.pointerBtn,
      this.zoom.el,
      actions,
    );
    main.append(left, right);
    this.parts = [
      [modeSeg, null], [this.saveBtn, null], [exportBtn, "export"], [history, null], [this.pointerBtn, null], [this.zoom.el, "zoom"],
      [compress, null], [this.brightness.el, "brightness"], [this.pages.el, "pages"], [realSize, null], [this.infoBtn, "info"],
      [this.toolbox.tile("compress"), null], [this.toolbox.tile("pages"), "pages"], [this.toolbox.tile("real-size"), null],
      [this.toolbox.tile("info"), "info"], [this.toolbox.last, "brightness"], [this.search.el, "search"],
    ];
    this.updateLayout(1, "vertical");
    this.syncModeBtns();

    if (typeof ResizeObserver !== "undefined") {
      this.rowFit = new ResizeObserver(() => this.fitMainRow(main));
      this.rowFit.observe(main);
      this.rowFit.observe(this.search.el);
    }
  }

  private buildToolbox(): Toolbox {
    const send = (e: ToolbarEvent) => () => this.emit(e);
    const tools: (ToolboxTool & { name: string; title?: keyof Translations })[] = [
      { id: "compress", icon: ICON_COMPRESS_LAYERS, name: "Compress", title: "ttCompress", run: send({ type: "compress" }) },
      { id: "pages", icon: this.pages.icon, name: "Pages", run: () => this.pages.el.click(), staysOpen: true },
      { id: "real-size", icon: ICON_ACTUAL_SIZE, name: "Actual size", title: "ttRealSize", run: send({ type: "zoom-real" }) },
      { id: "info", icon: ICON_INFO, name: "Document info", title: "ttInfo", run: send({ type: "info" }) },
      { id: "settings", icon: ICON_SETTINGS, name: "Settings", title: "menuSettings", run: send({ type: "settings" }) },
    ];
    const toolbox = new Toolbox(ICON_TOOLBOX, tools, this.brightness.createBar(), () => this.closeAllMenus());
    toolbox.setTitle("More tools");
    for (const { id, name, title } of tools) {
      toolbox.show(id, { title: name });
      if (title) this.reg(toolbox.tile(id), undefined, title);
    }
    return toolbox;
  }

  private fitMainRow(main: HTMLElement): void {
    const levels = ["tb-fold", "tb-dense", "tb-search-small"];
    const searchOpen = [250, 190, 160, 120];
    const pill = this.search.el;
    const open = pill.classList.contains("open");
    const [left, right] = Array.from(main.children) as HTMLElement[];
    const gapOf = (el: HTMLElement) => parseFloat(getComputedStyle(el).columnGap) || 0;
    const held = (group: HTMLElement): number => {
      const boxes = Array.from(group.children, (c) => c.getBoundingClientRect()).filter((r) => r.width > 0);
      return boxes.length > 0 ? Math.max(...boxes.map((r) => r.right)) - Math.min(...boxes.map((r) => r.left)) : 0;
    };
    const overflow = (level: number): number => {
      const style = getComputedStyle(main);
      const room = main.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const rightW = held(right) - pill.getBoundingClientRect().width + (open ? searchOpen[level] : 34);
      return held(left) + rightW + gapOf(main) - room;
    };
    main.classList.remove(...levels);
    let level = 0;
    while (level < levels.length && overflow(level) > 0) main.classList.add(levels[level++]);
    if (level === 0) this.toolbox.close();
    const w = `${searchOpen[level]}px`;
    if (pill.style.getPropertyValue("--search-open-w") !== w) pill.style.setProperty("--search-open-w", w);
  }

  setMode(mode: AppMode): void {
    const adjusting = document.getElementById("app")?.classList.contains("adjusting") ?? false;
    if ((mode === this.mode && !adjusting) || this.refusedReadOnly({ type: "mode-change", mode }) || !this.allowed()) return;
    this.mode = mode;
    this.syncModeBtns();
    this.emit({ type: "mode-change", mode });
  }

  private syncModeBtns(): void {
    for (const b of this.modeBtns) {
      const on = b.dataset["mode"] === this.mode;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  setPointerMode(mode: PointerMode): void {
    if (mode !== this.pointer) {
      this.pointer = mode;
      this.emit({ type: "pointer-mode", mode });
    }
    this.syncPointerBtn();
  }

  private syncPointerBtn(): void {
    const hand = this.pointer === "hand";
    const b = this.pointerBtn;
    if (b.dataset["pointer"] !== this.pointer) b.innerHTML = hand ? ICON_HAND : ICON_POINTER;
    b.dataset["pointer"] = this.pointer;
    b.title = hand
      ? this._lastT?.ttHand ?? "Hand mode. Click to switch to text selection"
      : this._lastT?.ttSelectText ?? "Text selection mode. Click to switch to the hand";
    b.setAttribute("aria-label", b.title);
  }
}
