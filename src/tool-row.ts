import {
  colorKey,
  defaultToolState,
  FONT_FAMILIES,
  HIGHLIGHT_PRESETS,
  INK_PRESETS,
  NOTE_PRESETS,
  SIGNATURE_PRESETS,
  STAMP_PRESETS,
  SYSTEM_FONTS,
  type ActiveToolState,
  type BrushKind,
  type FontFamilyValue,
  type HighlightStyle,
  type RedactShape,
  type RgbColor,
  type ShapeLook,
  type TextLook,
  type ToolKind,
} from "./models";
import type { Translations } from "./i18n";
import type { AppMode, ToolbarEvent } from "./toolbar";
import { MIN_MARK_MM } from "./annotation-geometry";
import { ColorRow, SliderRow } from "./color-row";
import { Popover } from "./popover";
import { brushSample, lookSample } from "./strokes";
import {
  ICON_TOOL_TEXT,
  ICON_TOOL_PENCIL,
  ICON_TOOL_SHAPES,
  ICON_TOOL_NOTE,
  ICON_TOOL_HIGHLIGHT,
  ICON_TOOL_SIGN,
  ICON_STYLE_FREEFORM,
  ICON_STYLE_STRAIGHT,
  ICON_STYLE_ERASER,
  ICON_HL_UNDERLINE,
  ICON_HL_STRIKEOUT,
  ICON_SHAPE_RECT,
  ICON_SHAPE_ELLIPSE,
  ICON_SHAPE_ARROW,
  ICON_CHECK,
  ICON_DISCARD,
  ICON_EDIT_TEXT,
  ICON_WATERMARK,
  ICON_IMAGE,
  ICON_REDACT_TEXT,
  ICON_REDACT_AREA,
  ICON_STAMP_CHECK,
  ICON_STAMP_CROSS,
  ICON_SHAPE_LASSO,
  ICON_SHAPE_POLY,
  ICON_CROP,
  ICON_STRAIGHTEN,
  ICON_ROTATE_PAGE,
  ICON_TURN_LEFT,
  ICON_TURN_RIGHT,
  ICON_PLUS,
  ICON_LOCK,
  ICON_UNLOCK,
  ICON_REDACT_EYE,
  ICON_EYE,
  ICON_SEARCH_MIRRORED,
  ICON_SHAPE_FRAME,
  ICON_SHAPE_RING,
  ICON_COPY,
  ICON_TRASH,
  ICON_STAMP,
  ICON_FORM,
  ICON_PRINT,
  ICON_PRESENT,
  ICON_TOUR,
} from "./icons";
import { tintedPng } from "./stamp-maker";
import { scopePages, type PageScope, type ScopePages } from "./adjust-view";
import { StampStore } from "./stamp-store";
import type { RedactPatternKind } from "./redact-patterns";
import type { RedactTarget } from "./redact-finder";

export type ToolGroup = "text" | "pencil" | "shapes" | "note" | "highlight" | "sign"
  | "etext" | "image" | "redact" | "stamp" | "rotate";
const MIN_STAMP_MM = 4;
const { stampSize: DEFAULT_STAMP_MM, markSize: DEFAULT_MARK_MM } = defaultToolState();
type RedactKind = "text" | "area";
type StampColorMode = "original" | "recolor";
type PencilStyle = "ink" | "line" | "eraser";
type ShapeStyle = "rect" | "circle" | "arrow";
type Key = keyof Translations;

interface SampleMenu<T> {
  el: HTMLElement;
  set: (current: T, kind: string, sample: (id: T, place: "opener" | "item") => string) => void;
}

const INK_COLORS: [string, string][] = INK_PRESETS;
const BACKGROUNDS: [string, string][] = [
  ["#ffffff", "White"], ["#fde047", "Yellow"], ["#fca5a5", "Pink"], ["#93c5fd", "Blue"], ["#86efac", "Green"],
];
const NOTE_COLORS: [string, string][] = NOTE_PRESETS;
const HIGHLIGHT_COLORS: [string, string][] = HIGHLIGHT_PRESETS;
const STAMP_COLORS: [string, string][] = STAMP_PRESETS;
const STAMP_MAX = StampStore.MAX;
export function defaultRotateScope(p: ScopePages | null): PageScope {
  return p && p.selection.length > 0 ? "selection" : "this";
}

export function colorName(t: Partial<Translations>, english: string): string {
  const key = colorKey(english);
  const v = key ? t[key] : undefined;
  return typeof v === "string" ? v : english;
}
const FONT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const SIGNATURE_INKS: [string, string][] = SIGNATURE_PRESETS;

export const BRUSHES: { id: BrushKind; key: Key; fb: string; width: number }[] = [
  { id: "pen", key: "brushBallpoint", fb: "Ballpoint pen", width: 2 },
  { id: "fountain", key: "brushFountain", fb: "Fountain pen", width: 4 },
  { id: "marker", key: "brushMarker", fb: "Marker", width: 8 },
  { id: "brush", key: "brushBrush", fb: "Brush", width: 8 },
  { id: "pencil", key: "brushPencil", fb: "Pencil", width: 5 },
  { id: "airbrush", key: "brushAirbrush", fb: "Airbrush", width: 12 },
];

export const LOOKS: { id: ShapeLook; key: Key; fb: string }[] = [
  { id: "clean", key: "lookClean", fb: "Clean" },
  { id: "quill", key: "brushFountain", fb: "Fountain pen" },
  { id: "brush", key: "brushBrush", fb: "Brush" },
  { id: "sketch", key: "lookSketch", fb: "Sketch" },
  { id: "dashed", key: "lookDashed", fb: "Dashed" },
  { id: "cartoon", key: "lookCartoon", fb: "Cartoon" },
];

export interface SignatureChip { id: string; dataUrl: string }
export interface StampChip { id: string; name: string; dataUrl: string; ratio: number }
export type MarkAction = "copy" | "delete";
export interface MarkTools { copies: "mark" | "words" | null }
export type StampSizes = Readonly<Record<string, number>>;

const FOLDS = ["fold-notes", "fold-labels", "fold-sliders", "fold-tight"];
const SEARCH_PAUSE_MS = 250;

interface FontControls {
  look: () => TextLook;
  font: HTMLSelectElement;
  installed: HTMLOptGroupElement;
  size: HTMLSelectElement;
  styles: (readonly ["bold" | "italic" | "underline" | "strikethrough", HTMLButtonElement])[];
}

interface StrokeControls { styles: HTMLElement; outline: ColorRow; fill: ColorRow; thickness: SliderRow; opacity: SliderRow }

export class ToolRow {
  readonly row: HTMLElement;
  readonly options: HTMLElement;

  private readonly state: ActiveToolState;
  private mode: AppMode = "read";
  private group: ToolGroup | null = null;
  private panel: ToolGroup | null = null;
  private pencilStyle: PencilStyle = "ink";
  private shapeStyle: ShapeStyle = "rect";
  private redactKind: RedactKind = "text";
  private customStamp: string | null = null;
  private stampColorMode: StampColorMode = "original";
  private stamps: StampChip[] = [];
  private stampImgs = new Map<string, HTMLImageElement>();

  private groupBtns = new Map<ToolGroup, HTMLButtonElement>();
  private readSeg: HTMLElement;
  private lockBtn: HTMLButtonElement;
  private locked = false;
  private annotateSeg: HTMLElement;
  private editSeg: HTMLElement;
  private panels = new Map<ToolGroup, HTMLElement>();
  private hint: HTMLElement;
  private validate: HTMLElement;
  private pending = false;
  private rotatePages: () => ScopePages | null = () => null;
  private rotateScope: PageScope = "this";
  private rotateScopeBtns = new Map<PageScope, HTMLButtonElement>();
  private rotateScopeSeg!: HTMLElement;

  private t: Translations = {} as Translations;
  private texts: [HTMLElement, Key, string][] = [];
  private titles: [HTMLElement, Key, string][] = [];
  private labels: [HTMLElement, Key, string][] = [];
  private colorRows: [ColorRow, Key, [string, string][], Key | null][] = [];
  private sliders: [SliderRow, Key, string][] = [];
  private fontGroups: [HTMLOptGroupElement, Key, string][] = [];

  private fontControls: FontControls[] = [];
  private textColor!: ColorRow;
  private textBg!: ColorRow;
  private styleBtns = new Map<string, HTMLButtonElement>();
  private lastStrokeWidth = 2;
  private readonly widths = { pencil: 2, shapes: 2 };
  private noteColor!: ColorRow;
  private noteInk!: ColorRow;
  private hlColor!: ColorRow;
  private hlOpacity!: SliderRow;
  private hlStyleBtns = new Map<HighlightStyle, HTMLButtonElement>();
  private stampColor!: ColorRow;
  private stampModeSeg!: HTMLElement;
  private stampModeBtns = new Map<StampColorMode, HTMLButtonElement>();
  private markBtns = new Map<string, HTMLButtonElement>();
  private stampList!: HTMLElement;
  private stampNew!: HTMLButtonElement;
  private stampSize!: SliderRow;
  private stampSizes: StampSizes = {};
  private redactBtns = new Map<RedactKind, HTMLButtonElement>();
  private redactShapes!: HTMLElement;
  private redactFinds!: HTMLElement[];
  private redactQuery!: HTMLInputElement;
  private redactCount!: HTMLElement;
  private redactEye!: HTMLButtonElement;
  private patternBtns = new Map<RedactPatternKind, HTMLButtonElement>();
  private searchTimer = 0;
  private sigList!: HTMLElement;
  private makers: HTMLElement[] = [];
  private actions!: HTMLElement;
  private actionBtns = new Map<MarkAction, HTMLButtonElement>();
  private markTools: MarkTools | null = null;
  private held = false;
  private loaded = true;
  private bookTools: HTMLElement | null = null;
  private editingInk = false;
  private editingArrow = false;
  private editingKind: ShapeStyle = "rect";
  private sigInk!: ColorRow;
  private signatures: SignatureChip[] = [];
  private brushMenu!: SampleMenu<BrushKind>;
  private lookMenu!: SampleMenu<ShapeLook>;
  private strokes = new Map<"pencil" | "shapes", StrokeControls>();
  moveBar: (change: () => number) => void = (change) => { change(); };
  onAction: ((action: MarkAction) => Promise<boolean> | void) | null = null;

  constructor(
    private emit: (e: ToolbarEvent) => void,
    private canSwitch: () => boolean,
    state: ActiveToolState = defaultToolState(),
  ) {
    this.state = state;
    this.row = document.createElement("div");
    this.row.className = "tb-row tb-tools";
    this.options = document.createElement("div");
    this.options.className = "tb-row tb-options";
    this.options.setAttribute("role", "toolbar");
    this.label(this.options, "studioTitle", "Options");
    this.options.hidden = true;

    const defs: [ToolGroup, string, Key, string][] = [
      ["text", ICON_TOOL_TEXT, "toolText", "Text"],
      ["pencil", ICON_TOOL_PENCIL, "toolPencil", "Pencil"],
      ["shapes", ICON_TOOL_SHAPES, "toolShapes", "Shapes"],
      ["note", ICON_TOOL_NOTE, "toolNote", "Sticky note"],
      ["highlight", ICON_TOOL_HIGHLIGHT, "toolHighlight", "Highlighter"],
      ["sign", ICON_TOOL_SIGN, "toolSign", "Sign"],
    ];
    this.readSeg = this.segment("tool-seg read-tools");
    this.lockBtn = this.actionButton("password", ICON_UNLOCK, "pwProtectOk", "Protect");
    this.readSeg.append(
      this.actionButton("print", ICON_PRINT, "menuPrint", "Print"),
      this.actionButton("find-fields", ICON_FORM, "toolForm", "Fill in", "ttForm", "Find the fields to fill in"),
      this.actionButton("present", ICON_PRESENT, "menuPresent", "Present", "ttPresent", "Present (F5)"),
      this.lockBtn,
      this.actionButton("tour", ICON_TOUR, "tourMenu", "Welcome tour"),
    );
    this.syncLock();

    this.annotateSeg = this.segment("tool-seg");
    for (const [g, icon, key, fb] of defs) this.annotateSeg.append(this.groupButton(g, icon, key, fb));
    this.editSeg = document.createElement("div");
    this.editSeg.className = "tool-seg edit-tools";
    const contentSeg = this.segment("");
    const pageSeg = this.segment("");
    const watermark = document.createElement("button");
    watermark.type = "button";
    watermark.className = "tool-btn";
    watermark.dataset["tool"] = "watermark";
    watermark.innerHTML = ICON_WATERMARK;
    const wmLabel = document.createElement("span");
    this.text(wmLabel, "toolWatermark", "Watermark");
    watermark.append(wmLabel);
    this.title(watermark, "ttWatermark", "Watermark: burn a text into every page of a copy");
    watermark.addEventListener("click", () => {
      if (!this.canSwitch()) return;
      if (this.group) this.clearTool();
      this.emit({ type: "watermark" });
    });
    contentSeg.append(
      this.groupButton("etext", ICON_EDIT_TEXT, "toolEditText", "Edit text"),
      this.groupButton("image", ICON_IMAGE, "toolImage", "Image"),
      this.groupButton("redact", ICON_REDACT_EYE, "toolRedact", "Redact", "ttRedact", "Redact: hide text or an area for good"),
      watermark,
      this.groupButton("stamp", ICON_STAMP, "toolStamp", "Stamps", "ttStamp", "Stamps: a check mark, a cross or one of your stamps"),
    );
    pageSeg.append(
      this.pageButton("crop", ICON_CROP, "toolCrop", "Crop"),
      this.pageButton("straighten", ICON_STRAIGHTEN, "toolStraighten", "Straighten"),
      this.groupButton("rotate", ICON_ROTATE_PAGE, "toolRotate", "Rotate"),
    );
    const sep = document.createElement("span");
    sep.className = "tool-sep";
    this.editSeg.append(contentSeg, sep, pageSeg);

    this.hint = document.createElement("span");
    this.hint.className = "tb-hint";
    this.validate = document.createElement("div");
    this.validate.className = "tb-validate";
    const ok = this.roundBtn("validate-btn", ICON_CHECK, "ttValidate", "Validate (Enter)");
    ok.addEventListener("click", () => this.emit({ type: "draft-apply" }));
    const no = this.roundBtn("discard-btn", ICON_DISCARD, "ttDiscard", "Discard (Esc)");
    no.addEventListener("click", () => this.emit({ type: "draft-discard" }));
    this.validate.append(ok, no);
    this.validate.addEventListener("animationend", () => this.validate.classList.remove("shake"));

    this.row.append(this.readSeg, this.annotateSeg, this.editSeg, this.hint, this.validate);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.fitRow()).observe(this.row);

    this.buildTextPanel();
    this.buildStrokePanel("pencil");
    this.buildStrokePanel("shapes");
    this.buildNotePanel();
    this.buildHighlightPanel();
    this.buildSignPanel();
    this.buildImagePanel();
    this.buildRedactPanel();
    this.buildStampPanel();
    this.buildRotatePanel();
    this.actions = this.buildActions();
    this.options.append(...new Set(this.panels.values()), this.actions);
    this.options.addEventListener("animationend", (e) => {
      if (e.target === this.options) this.options.classList.remove("leaving");
    });
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.fitOptions()).observe(this.options);

    this.syncAll();
  }

  getStyle(): ActiveToolState { return { ...this.state }; }
  get activeGroup(): ToolGroup | null { return this.group; }

  setLoaded(loaded: boolean): void {
    this.loaded = loaded;
    for (const el of [this.readSeg, this.annotateSeg, this.editSeg, this.validate]) el.inert = !loaded;
    this.syncBar();
  }

  showBookTools(tools: HTMLElement | null): void {
    if (tools === this.bookTools) return;
    this.bookTools?.remove();
    this.bookTools = tools;
    if (tools) this.row.append(tools);
    this.fitRow();
  }

  setMode(mode: AppMode): void {
    this.mode = mode;
    if (this.group) this.clearTool();
    this.panel = null;
    this.syncAll();
  }

  setProtected(on: boolean): void {
    if (on === this.locked) return;
    this.locked = on;
    this.syncLock();
    this.fitRow();
  }

  private syncLock(): void {
    const label = this.lockBtn.querySelector("span")!;
    label.textContent = this.locked ? this.tr("pwRemoveOk", "Remove protection") : this.tr("pwProtectOk", "Protect");
    this.lockBtn.innerHTML = this.locked ? ICON_LOCK : ICON_UNLOCK;
    this.lockBtn.append(label);
    this.lockBtn.classList.toggle("locked", this.locked);
    this.lockBtn.title = this.locked
      ? this.tr("ttLockOn", "Protected: remove the password")
      : this.tr("ttLockOff", "Protect with a password");
  }

  setPending(pending: boolean): void {
    this.pending = pending;
    this.validate.classList.toggle("on", pending);
    this.syncHint();
  }

  shake(): void {
    this.validate.classList.remove("shake");
    void this.validate.offsetWidth;
    this.validate.classList.add("shake");
    this.syncHint();
  }

  clearTool(): void {
    this.group = null;
    this.state.tool = "select";
    if (this.panel && !this.isSelectionPanel) this.panel = null;
    this.syncAll();
    this.emit({ type: "tool-change", tool: "select" });
  }

  showTextStyles(
    st: Pick<ActiveToolState, "color" | "fontSize" | "bold" | "italic" | "underline"> & {
      strikethrough?: boolean;
      fontFamily?: FontFamilyValue;
      fontName?: string | null;
      backgroundColor?: RgbColor | null;
      alignment?: ActiveToolState["alignment"];
    },
  ): void {
    this.state.color = { ...st.color };
    this.state.fontFamily = st.fontFamily ?? "helvetica";
    this.state.fontName = st.fontName ?? null;
    this.state.fontSize = st.fontSize;
    this.state.bold = st.bold;
    this.state.italic = st.italic;
    this.state.underline = st.underline;
    this.state.strikethrough = st.strikethrough ?? false;
    if (st.alignment !== undefined) this.state.alignment = st.alignment;
    if (st.backgroundColor !== undefined) this.state.textBackground = st.backgroundColor ? { ...st.backgroundColor } : null;
    this.selectionPanel = this.mode === "edit" ? "etext" : "text";
    this.panel = this.selectionPanel;
    this.syncAll();
  }

  hideTextStyles(): void {
    this.hideSelectionPanel("text");
    this.hideSelectionPanel("etext");
  }

  showShapeStyles(st: { kind?: string; arrow?: boolean; look?: ShapeLook; brush?: BrushKind; color: RgbColor; strokeWidth: number; fillColor?: RgbColor | null; opacity?: number }, panel: "pencil" | "shapes" = "shapes"): void {
    this.editingInk = st.kind === "ink";
    this.editingArrow = !!st.arrow;
    this.editingKind = st.arrow ? "arrow" : st.kind === "circle" ? "circle" : "rect";
    if (panel === "pencil") this.state.brush = st.brush ?? "pen";
    else this.state.look = st.look ?? "clean";
    this.state.shapeColor = { ...st.color };
    this.state.strokeWidth = st.strokeWidth;
    if (st.strokeWidth > 0) this.widths[panel] = st.strokeWidth;
    this.state.fillColor = st.fillColor ? { ...st.fillColor } : null;
    this.state.opacity = st.opacity ?? 1;
    this.selectionPanel = panel;
    this.panel = panel;
    this.syncAll();
  }

  hideShapeStyles(): void {
    this.hideSelectionPanel("pencil");
    this.hideSelectionPanel("shapes");
  }

  showSignatureStyles(color: RgbColor): void {
    this.state.signatureColor = { ...color };
    this.selectionPanel = "sign";
    this.panel = "sign";
    this.syncAll();
  }

  hideSignatureStyles(): void { this.hideSelectionPanel("sign"); }

  showHighlightStyles(st: { color: RgbColor; opacity: number; style?: HighlightStyle }): void {
    this.state.highlightColor = { ...st.color };
    this.state.highlightOpacity = st.opacity;
    this.state.highlightStyle = st.style ?? "highlight";
    this.selectionPanel = "highlight";
    this.panel = "highlight";
    this.syncAll();
  }

  hideHighlightStyles(): void { this.hideSelectionPanel("highlight"); }

  showNoteStyles(color: RgbColor, look: TextLook): void {
    this.state.noteColor = { ...color };
    this.state.noteText = { ...look, color: { ...look.color } };
    this.selectionPanel = "note";
    this.panel = "note";
    this.syncAll();
  }

  hideNoteStyles(): void { this.hideSelectionPanel("note"); }

  showStampStyles(color: RgbColor): void {
    this.state.stampColor = { ...color };
    this.selectionPanel = "stamp";
    this.panel = "stamp";
    this.syncAll();
  }

  hideStampStyles(): void { this.hideSelectionPanel("stamp"); }

  setMarkTools(tools: MarkTools | null): void {
    this.markTools = tools;
    this.syncAll();
  }

  holdBar(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    if (!held) this.syncBar();
  }

  get redactTarget(): string { return this.redactQuery.value.trim(); }

  setRedactMatches(query: string, count: number, hidden: boolean): void {
    if (query !== this.redactTarget) return;
    this.redactCount.textContent = query ? String(count) : "";
    this.redactCount.parentElement!.classList.toggle("searched", query !== "");
    this.redactEye.disabled = count === 0;
    this.redactEye.innerHTML = hidden ? ICON_REDACT_EYE : ICON_EYE;
    this.redactEye.setAttribute("aria-pressed", String(hidden));
    this.redactEye.title = hidden ? this.tr("ttRedactShow", "Show them again") : this.tr("ttRedactHide", "Hide all of them");
    this.redactEye.setAttribute("aria-label", this.redactEye.title);
  }

  setHiddenPatterns(hidden: ReadonlySet<RedactPatternKind>): void {
    for (const [kind, b] of this.patternBtns) this.press(b, hidden.has(kind));
  }

  setStampSizes(sizes: StampSizes): void {
    this.stampSizes = sizes;
    this.adoptStampSize();
    this.syncAll();
  }

  setSystemFonts(names: string[]): void {
    for (const { installed } of this.fontControls) {
      installed.replaceChildren(...SYSTEM_FONTS.filter((f) => names.includes(f.name)).map((f) => {
        const o = document.createElement("option");
        o.value = `sys:${f.name}`;
        o.textContent = f.name;
        o.style.fontFamily = `"${f.name}"`;
        return o;
      }));
      installed.hidden = installed.children.length === 0;
    }
    this.syncAll();
  }

  setSignatures(list: SignatureChip[]): void {
    this.signatures = list;
    this.renderSignatures();
  }

  private activeSignature: string | null = null;
  setActiveSignature(id: string | null): void {
    this.activeSignature = id;
    this.markChips(this.sigList, id);
  }

  private markChips(list: HTMLElement, active: string | null): void {
    list.querySelectorAll<HTMLElement>(".opt-chip").forEach((c) => this.press(c.querySelector<HTMLButtonElement>(".opt-tile")!, c.dataset.id === active));
  }

  setRotateSource(pages: () => ScopePages | null): void { this.rotatePages = pages; }

  refreshRotate(): void {
    if (this.group === "rotate") this.syncRotate();
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    for (const [el, key, fb] of this.texts) el.textContent = this.tr(key, fb);
    for (const [el, key, fb] of this.titles) { el.title = this.tr(key, fb); el.setAttribute("aria-label", el.title); }
    for (const [el, key, fb] of this.labels) el.setAttribute("aria-label", this.tr(key, fb));
    for (const [row, key, presets, noneKey] of this.colorRows) {
      row.setTitles(this.tr(key, ""), presets.map(([, n]) => colorName(this.t, n)),
        noneKey ? this.tr(noneKey, noneKey === "optNoOutline" ? "No outline" : "No background") : undefined,
        this.tr("optCustomColor", "Custom color"), this.tr("optEyedropper", "Pick a color from the screen"));
    }
    for (const [s, key, fb] of this.sliders) s.setLabel(this.tr(key, fb));
    for (const [g, key, fb] of this.fontGroups) g.label = this.tr(key, fb);
    if (this.redactQuery) this.redactQuery.placeholder = this.tr("redactFindPlaceholder", "Find a word…");
    this.renderSignatures();
    this.renderStamps();
    this.syncLock();
    this.syncAll();
  }

  private selectionPanel: ToolGroup | null = null;
  private get isSelectionPanel(): boolean { return this.panel !== null && this.panel === this.selectionPanel && this.group !== this.panel; }

  private hideSelectionPanel(p: ToolGroup): void {
    if (this.selectionPanel === p) this.selectionPanel = null;
    if (this.panel === p && this.group !== p) {
      this.panel = this.group && this.panels.has(this.group) ? this.group : null;
      this.syncAll();
    }
  }

  private toolFor(g: ToolGroup): ToolKind {
    switch (g) {
      case "text": return "text";
      case "pencil": return this.pencilStyle;
      case "shapes": return this.shapeStyle;
      case "note": return "note";
      case "highlight": return "highlight";
      case "sign": return "signature";
      case "redact": return this.redactKind === "text" ? "redact-text" : "redact";
      case "etext": return "etext";
      case "image": return "image";
      case "stamp": return "stamp";
      case "rotate": return "select";
    }
  }

  private pickGroup(g: ToolGroup): void {
    if (this.group === g) { this.clearTool(); return; }
    if (!this.canSwitch()) return;
    this.group = g;
    this.selectionPanel = null;
    this.panel = this.panels.has(g) ? g : null;
    this.state.tool = this.toolFor(g);
    if (g === "pencil" || g === "shapes") this.state.strokeWidth = this.widths[g];
    if (g === "rotate") this.rotateScope = defaultRotateScope(this.rotatePages());
    this.syncAll();
    this.emit({ type: "tool-change", tool: this.state.tool });
    if (g === "stamp") this.emit({ type: "style-change", style: this.getStyle() });
  }

  private pickRedact(kind: RedactKind): void {
    this.redactKind = kind;
    this.syncAll();
    if (this.group === "redact") {
      this.state.tool = this.toolFor("redact");
      this.emit({ type: "tool-change", tool: this.state.tool });
    }
  }

  private pickMark(mark: "check" | "cross"): void {
    this.state.stampMark = mark;
    this.customStamp = null;
    this.state.stampImage = null;
    this.adoptStampSize();
    this.changed();
  }

  private adoptStampSize(): void {
    if (this.customStamp) this.state.stampSize = this.stampSizes[this.customStamp] ?? DEFAULT_STAMP_MM;
    else this.state.markSize = this.stampSizes[this.state.stampMark] ?? DEFAULT_MARK_MM;
  }

  private pickStamp(id: string): void {
    this.customStamp = id;
    this.adoptStampSize();
    this.syncStampImage();
    this.changed();
  }

  private syncStampImage(): void {
    const chip = this.stamps.find((s) => s.id === this.customStamp);
    if (!chip) {
      this.customStamp = null;
      this.state.stampImage = null;
      return;
    }
    const data = chip.dataUrl.split(",")[1] ?? "";
    this.state.stampImage = { data, ratio: chip.ratio };
    if (this.stampColorMode !== "recolor") return;
    const img = this.stampImg(chip);
    const tint = () => {
      const tinted = tintedPng(img, this.state.stampColor);
      if (tinted && this.customStamp === chip.id && this.stampColorMode === "recolor") {
        this.state.stampImage = { data: tinted, ratio: chip.ratio };
      }
    };
    if (img.complete && img.naturalWidth) tint();
    else img.addEventListener("load", () => { tint(); this.emit({ type: "style-change", style: this.getStyle() }); }, { once: true });
  }

  private stampImg(chip: StampChip): HTMLImageElement {
    let img = this.stampImgs.get(chip.id);
    if (!img) {
      img = new Image();
      img.src = chip.dataUrl;
      this.stampImgs.set(chip.id, img);
    }
    return img;
  }

  private pickStyle(group: "pencil" | "shapes", style: PencilStyle | ShapeStyle): void {
    if (group === "pencil") this.pencilStyle = style as PencilStyle;
    else this.shapeStyle = style as ShapeStyle;
    this.syncAll();
    if (this.group === group) {
      this.state.tool = this.toolFor(group);
      this.emit({ type: "tool-change", tool: this.state.tool });
    }
  }

  private changed(): void {
    this.syncAll();
    this.emit({ type: "style-change", style: this.getStyle() });
  }

  private buildFontControls(look: () => TextLook): HTMLElement {
    const font = document.createElement("select");
    font.className = "opt-select";
    this.title(font, "optFont", "Font");
    const standard = document.createElement("optgroup");
    this.fontGroups.push([standard, "optFontsStandard", "Standard"]);
    for (const f of FONT_FAMILIES) {
      const o = document.createElement("option");
      o.value = f.value;
      o.textContent = f.label;
      o.style.fontFamily = f.css;
      standard.append(o);
    }
    const installed = document.createElement("optgroup");
    this.fontGroups.push([installed, "optFontsInstalled", "On this computer"]);
    installed.hidden = true;
    font.append(standard, installed);
    font.addEventListener("change", () => {
      const v = font.value;
      const sys = v.startsWith("sys:") ? SYSTEM_FONTS.find((f) => f.name === v.slice(4)) : undefined;
      look().fontName = sys ? sys.name : null;
      look().fontFamily = sys ? sys.fallback : v as FontFamilyValue;
      this.changed();
    });
    const size = document.createElement("select");
    size.className = "opt-select opt-size";
    this.title(size, "optSize", "Size");
    for (const n of FONT_SIZES) {
      const o = document.createElement("option");
      o.value = String(n);
      o.textContent = String(n);
      size.append(o);
    }
    size.addEventListener("change", () => {
      look().fontSize = Number(size.value);
      this.changed();
    });

    const letters: ["bold" | "italic" | "underline" | "strikethrough", string, Key, string][] = [
      ["bold", "B", "ttBold", "Bold"], ["italic", "I", "ttItalic", "Italic"], ["underline", "U", "ttUnderline", "Underline"],
      ["strikethrough", "S", "hlStrikeout", "Strikeout"],
    ];
    const tiles = document.createElement("div");
    tiles.className = "opt-tiles";
    const box = this.segment("opt-box");
    tiles.append(this.pick(font), this.pick(size), box);
    const styles = letters.map(([k, label, key, fb]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `opt-btn opt-${k}`;
      b.textContent = label;
      this.title(b, key, fb);
      b.addEventListener("click", () => { look()[k] = !look()[k]; this.changed(); });
      box.append(b);
      return [k, b] as const;
    });
    this.fontControls.push({ look, font, installed, size, styles });
    return tiles;
  }

  private syncFontControls({ look, font, installed, size, styles }: FontControls): void {
    const st = look();
    font.value = st.fontName ? `sys:${st.fontName}` : st.fontFamily;
    if (st.fontName && font.value !== `sys:${st.fontName}`) {
      const o = document.createElement("option");
      o.value = `sys:${st.fontName}`;
      o.textContent = st.fontName;
      installed.append(o);
      installed.hidden = false;
      font.value = o.value;
    }
    size.value = String(st.fontSize);
    if (size.value !== String(st.fontSize)) {
      const o = document.createElement("option");
      o.value = o.textContent = String(st.fontSize);
      size.append(o);
      size.value = o.value;
    }
    for (const [k, b] of styles) this.press(b, st[k]);
  }

  private buildTextPanel(): void {
    const p = this.panelEl("text");
    this.panels.set("etext", p);
    const fonts = this.buildFontControls(() => this.state);
    this.textColor = this.colorRow("optTextColor", INK_COLORS, null, (c) => {
      if (c) this.state.color = c;
      this.changed();
    });
    this.textBg = this.fillRow((c) => {
      this.state.textBackground = c;
      this.changed();
    });
    p.append(fonts, this.textColor.el, this.textBg.el);
  }

  private fillRow(onPick: (c: RgbColor | null) => void): ColorRow {
    return this.colorRow("optBackground", BACKGROUNDS, "optNoBackground", onPick, true);
  }

  private pick(select: HTMLSelectElement): HTMLElement {
    const wrap = document.createElement("span");
    wrap.className = "opt-pick";
    wrap.append(select);
    return wrap;
  }

  private buildStrokePanel(group: "pencil" | "shapes"): void {
    const p = this.panelEl(group);
    const shapes = group === "shapes";
    const choices: [string, string, Key, string][] = shapes
      ? [["rect", ICON_SHAPE_FRAME, "shapeFrame", "Frame"], ["circle", ICON_SHAPE_RING, "shapeRing", "Circle"], ["arrow", ICON_SHAPE_ARROW, "shapeArrow", "Arrow"]]
      : [
        ["ink", ICON_STYLE_FREEFORM, "styleFreeform", "Freeform"],
        ["line", ICON_STYLE_STRAIGHT, "styleStraight", "Straight"],
        ["eraser", ICON_STYLE_ERASER, "styleEraser", "Eraser"],
      ];
    const styles = this.segment("opt-box");
    for (const [style, icon, key, fb] of choices) {
      const b = this.optButton(icon, key, fb);
      b.dataset["style"] = style;
      b.addEventListener("click", () => this.pickStyle(group, style as PencilStyle | ShapeStyle));
      this.styleBtns.set(`${group}:${style}`, b);
      styles.append(b);
    }

    const outline = this.colorRow("optOutline", INK_COLORS, shapes ? "optNoOutline" : null, (c) => {
      if (c) {
        this.state.shapeColor = c;
        if (this.state.strokeWidth === 0) this.state.strokeWidth = this.lastStrokeWidth;
      } else {
        if (this.state.strokeWidth > 0) this.lastStrokeWidth = this.state.strokeWidth;
        this.state.strokeWidth = 0;
      }
      this.changed();
    });
    const fill = this.fillRow((c) => {
      this.state.fillColor = c;
      this.changed();
    });
    const thickness = this.slider(1, 12, " px", "optThickness", "Thickness", (v) => {
      this.state.strokeWidth = v;
      if (v > 0) this.lastStrokeWidth = this.widths[group] = v;
      this.changed();
    });
    const opacity = this.slider(10, 100, " %", "optOpacity", "Opacity", (v) => {
      this.state.opacity = v / 100;
      this.changed();
    });
    this.strokes.set(group, { styles, outline, fill, thickness, opacity });
    p.append(styles, shapes ? this.buildLooks() : this.buildBrushes(), outline.el, fill.el, thickness.el, opacity.el);
  }

  private sampleMenu<T extends string>(
    name: [Key, string],
    choices: { id: T; key: Key; fb: string }[],
    layout: string,
    onPick: (id: T) => void,
  ): SampleMenu<T> {
    const el = document.createElement("div");
    el.className = "opt-drop";
    const open = document.createElement("button");
    open.type = "button";
    open.className = "opt-tile opt-opener sample-open";
    this.title(open, ...name);
    const list = document.createElement("div");
    list.className = `opt-menu ${layout}`;
    list.setAttribute("role", "listbox");
    this.label(list, ...name);
    const menu = new Popover(open, list);
    const buttons = new Map<T, HTMLButtonElement>();
    for (const { id, key, fb } of choices) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sample-item";
      b.dataset["sample"] = id;
      b.setAttribute("role", "option");
      const text = document.createElement("span");
      this.text(text, key, fb);
      b.append(text);
      b.addEventListener("click", () => {
        menu.close();
        onPick(id);
      });
      buttons.set(id, b);
      list.append(b);
    }
    el.append(open, list);
    let drawn = "";
    return {
      el,
      set: (current, kind, sample) => {
        for (const [id, b] of buttons) {
          b.classList.toggle("active", id === current);
          b.setAttribute("aria-selected", String(id === current));
        }
        const now = `${kind}:${current}`;
        if (now === drawn) return;
        drawn = now;
        const show = (on: HTMLElement, id: T, place: "opener" | "item"): void => {
          on.querySelector("svg")?.remove();
          on.insertAdjacentHTML("afterbegin", sample(id, place));
        };
        show(open, current, "opener");
        for (const [id, b] of buttons) show(b, id, "item");
      },
    };
  }

  private buildBrushes(): HTMLElement {
    this.brushMenu = this.sampleMenu(["optBrush", "Brush"], BRUSHES, "sample-list", (id) => {
      this.state.brush = id;
      this.state.strokeWidth = this.widths.pencil = BRUSHES.find((b) => b.id === id)!.width;
      this.changed();
    });
    return this.brushMenu.el;
  }

  private buildLooks(): HTMLElement {
    this.lookMenu = this.sampleMenu(["optLook", "Style"], LOOKS, "sample-grid", (id) => {
      this.state.look = id;
      this.changed();
    });
    return this.lookMenu.el;
  }

  private buildNotePanel(): void {
    const p = this.panelEl("note");
    const fonts = this.buildFontControls(() => this.state.noteText);
    this.noteInk = this.colorRow("optTextColor", INK_COLORS, null, (c) => {
      if (c) this.state.noteText.color = c;
      this.changed();
    });
    this.text(this.noteInk.caption(), "optFont", "Font");
    this.noteColor = this.colorRow("optColor", NOTE_COLORS, null, (c) => {
      if (c) this.state.noteColor = c;
      this.changed();
    });
    this.text(this.noteColor.caption(), "toolNote", "Sticky note");
    p.append(fonts, this.noteInk.el, this.noteColor.el);
  }

  private buildHighlightPanel(): void {
    const p = this.panelEl("highlight");
    const styleSeg = this.segment("opt-box");
    const styles: [HighlightStyle, string, Key, string][] = [
      ["highlight", ICON_TOOL_HIGHLIGHT, "hlHighlight", "Highlight"],
      ["underline", ICON_HL_UNDERLINE, "hlUnderline", "Underline"],
      ["strikeout", ICON_HL_STRIKEOUT, "hlStrikeout", "Strikeout"],
    ];
    for (const [style, icon, key, fb] of styles) {
      const b = this.optButton(icon, key, fb);
      b.dataset["hlStyle"] = style;
      b.addEventListener("click", () => {
        this.state.highlightStyle = style;
        this.changed();
      });
      this.hlStyleBtns.set(style, b);
      styleSeg.append(b);
    }
    this.hlColor = this.colorRow("optColor", HIGHLIGHT_COLORS, null, (c) => {
      if (c) this.state.highlightColor = c;
      this.changed();
    });
    this.hlOpacity = this.slider(10, 100, " %", "optOpacity", "Opacity", (v) => { this.state.highlightOpacity = v / 100; this.changed(); });
    p.append(styleSeg, this.hlColor.el, this.hlOpacity.el);
  }

  private buildSignPanel(): void {
    const p = this.panelEl("sign");
    this.sigList = this.chipList("sig-chips");
    const create = this.tile(ICON_PLUS, "sigNew", "New signature", () => this.emit({ type: "signature" }));
    create.classList.add("sig-new");
    this.sigInk = this.colorRow("optInk", SIGNATURE_INKS, null, (c) => {
      if (c) this.state.signatureColor = c;
      this.changed();
    });
    const certificate = this.tile(ICON_LOCK, "certSignBtn", "Certificate…", () => this.emit({ type: "sign-certificate" }));
    certificate.dataset["action"] = "sign-certificate";
    this.title(certificate, "ttCertSign", "Sign this PDF with a digital certificate (PAdES)");
    this.makers.push(this.sigList, create, certificate);
    p.append(this.sigList, create, this.sigInk.el, certificate);
  }

  private buildImagePanel(): void {
    const p = this.panelEl("image");
    const note = document.createElement("span");
    note.className = "opt-note";
    this.text(note, "imageDropHere", "or drop it on the page");
    p.append(this.tile(ICON_IMAGE, "imageChoose", "Choose a picture…", () => this.emit({ type: "image-browse" })), note);
  }

  private buildRedactPanel(): void {
    const p = this.panelEl("redact");
    const kinds: [RedactKind, string, Key, string][] = [
      ["text", ICON_REDACT_TEXT, "redactText", "Text"],
      ["area", ICON_REDACT_AREA, "redactArea", "An area"],
    ];
    const kindSeg = this.segment("opt-box");
    for (const [kind, icon, key, fb] of kinds) {
      const b = this.optButton(icon, key, fb);
      b.dataset["redact"] = kind;
      b.addEventListener("click", () => this.pickRedact(kind));
      this.redactBtns.set(kind, b);
      kindSeg.append(b);
    }
    const shapes: [RedactShape, string, Key, string][] = [
      ["rect", ICON_SHAPE_RECT, "shapeRect", "Rectangle"],
      ["ellipse", ICON_SHAPE_ELLIPSE, "shapeEllipse", "Ellipse"],
      ["lasso", ICON_SHAPE_LASSO, "styleFreeform", "Freeform"],
      ["poly", ICON_SHAPE_POLY, "shapeStretch", "Stretchable"],
    ];
    this.redactShapes = this.segment("opt-box");
    for (const [shape, icon, key, fb] of shapes) {
      const b = this.optButton(icon, key, fb);
      b.dataset["shape"] = shape;
      b.addEventListener("click", () => { this.state.redactShape = shape; this.changed(); });
      this.styleBtns.set(`redact:${shape}`, b);
      this.redactShapes.append(b);
    }

    const patterns: [RedactPatternKind, Key, string][] = [
      ["email", "redactPatternEmail", "Emails"],
      ["phone", "redactPatternPhone", "Phones"],
      ["iban", "redactPatternIban", "IBAN"],
      ["card", "redactPatternCard", "Cards"],
      ["id", "redactPatternId", "ID / SSN"],
    ];
    const patternSeg = this.segment("opt-box");
    for (const [kind, key, fb] of patterns) {
      const b = this.optButton("", key, fb);
      b.dataset["pattern"] = kind;
      b.addEventListener("click", () => this.toggleRedaction({ pattern: kind }, b));
      this.patternBtns.set(kind, b);
      patternSeg.append(b);
    }
    const field = this.buildRedactField();
    const all = document.createElement("div");
    all.className = "opt-labelled";
    const label = document.createElement("span");
    label.className = "opt-label";
    this.text(label, "redactHideAll", "Hide all");
    all.append(label, patternSeg);
    this.redactFinds = [field, all];

    const note = document.createElement("span");
    note.className = "opt-note opt-aside";
    this.text(note, "redactForGood", "Erased for good when you save");
    p.append(kindSeg, this.redactShapes, field, all, note);
  }

  private buildRedactField(): HTMLElement {
    const field = document.createElement("div");
    field.className = "opt-find";
    field.innerHTML = ICON_SEARCH_MIRRORED;
    this.redactQuery = document.createElement("input");
    this.redactQuery.type = "text";
    this.redactQuery.spellcheck = false;
    this.redactQuery.placeholder = "Find a word…";
    this.label(this.redactQuery, "redactFindPlaceholder", "Find a word…");
    this.redactCount = document.createElement("span");
    this.redactCount.className = "opt-find-count";
    this.redactCount.setAttribute("role", "status");
    this.redactEye = document.createElement("button");
    this.redactEye.type = "button";
    this.redactEye.className = "opt-find-eye";
    field.append(this.redactQuery, this.redactCount, this.redactEye);
    this.redactQuery.addEventListener("input", () => {
      clearTimeout(this.searchTimer);
      if (!this.redactTarget) { this.setRedactMatches("", 0, false); return; }
      this.redactEye.setAttribute("aria-pressed", "false");
      this.searchTimer = window.setTimeout(() => this.emit({ type: "redact-search", query: this.redactTarget }), SEARCH_PAUSE_MS);
    });
    this.redactQuery.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      if (this.redactTarget) this.redact({ query: this.redactTarget }, true);
    });
    this.redactEye.addEventListener("click", () => this.toggleRedaction({ query: this.redactTarget }, this.redactEye));
    this.setRedactMatches("", 0, false);
    return field;
  }

  private toggleRedaction(target: RedactTarget, pressed: HTMLElement): void {
    this.redact(target, pressed.getAttribute("aria-pressed") !== "true");
  }

  private redact(target: RedactTarget, hide: boolean): void {
    clearTimeout(this.searchTimer);
    this.emit({ type: "redact-all", target, hide });
  }

  private buildActions(): HTMLElement {
    const box = this.segment("opt-box opt-actions");
    for (const [action, icon] of [["copy", ICON_COPY], ["delete", ICON_TRASH]] as [MarkAction, string][]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "opt-btn";
      b.innerHTML = icon;
      this.actionBtns.set(action, b);
    }
    this.title(this.actionBtns.get("delete")!, "ttDeleteAnnotation", "Delete this annotation");
    for (const [action, b] of this.actionBtns) {
      b.dataset["mark"] = action;
      b.addEventListener("click", () => void this.runAction(action, b));
      box.append(b);
    }
    return box;
  }

  private async runAction(action: MarkAction, b: HTMLButtonElement): Promise<void> {
    if (!await this.onAction?.(action) || action !== "copy") return;
    b.innerHTML = ICON_CHECK;
    setTimeout(() => { b.innerHTML = ICON_COPY; }, 1200);
  }

  private syncActions(): void {
    const tools = this.markTools;
    this.actions.hidden = tools === null;
    if (!tools) return;
    const copy = this.actionBtns.get("copy")!;
    copy.hidden = tools.copies === null;
    copy.title = tools.copies === "words" ? this.tr("selCopyText", "Copy text") : `${this.tr("menuDuplicate", "Duplicate")} (Ctrl+D)`;
    copy.setAttribute("aria-label", copy.title);
  }

  private buildRotatePanel(): void {
    const p = this.panelEl("rotate");
    this.rotateScopeSeg = this.segment("opt-box");
    for (const scope of ["this", "selection", "all"] as PageScope[]) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "opt-btn";
      b.dataset["scope"] = scope;
      b.addEventListener("click", () => { this.rotateScope = scope; this.syncRotate(); });
      this.rotateScopeBtns.set(scope, b);
      this.rotateScopeSeg.append(b);
    }
    const turns = this.segment("opt-box");
    for (const [icon, key, fb, ttKey, ttFb, quarterTurns] of [
      [ICON_TURN_LEFT, "turnLeft", "Left", "sbRotateLeft", "Rotate left", -1],
      [ICON_TURN_RIGHT, "turnRight", "Right", "ctxRotateRight", "Rotate right", 1],
    ] as [string, Key, string, Key, string, number][]) {
      const b = this.optButton(icon, key, fb);
      this.title(b, ttKey, ttFb);
      b.dataset["turn"] = String(quarterTurns);
      b.addEventListener("click", () => this.turn(quarterTurns));
      turns.append(b);
    }
    this.label(this.rotateScopeSeg, "pagesScope", "Pages");
    p.append(this.rotateScopeSeg, turns);
  }

  private turn(quarterTurns: number): void {
    const where = this.rotatePages();
    if (!where) return;
    if (this.rotateScope === "selection" && where.selection.length === 0) this.rotateScope = "this";
    this.syncRotate();
    this.emit({ type: "rotate", pages: scopePages(this.rotateScope, where), quarterTurns });
  }

  private syncRotate(): void {
    const p = this.rotatePages() ?? { current: 1, selection: [], total: 1 };
    if (this.rotateScope === "selection" && p.selection.length === 0) this.rotateScope = "this";
    if (this.rotateScope === "all" && p.total < 2) this.rotateScope = "this";
    const labels: Record<PageScope, string> = {
      this: this.tr("rotateThisPage", "This page"),
      selection: this.tr("scopeSelection", "Selection ({n})").replace("{n}", String(p.selection.length)),
      all: this.tr("scopeAll", "All ({n})").replace("{n}", String(p.total)),
    };
    for (const [k, b] of this.rotateScopeBtns) {
      b.textContent = labels[k];
      this.press(b, k === this.rotateScope);
    }
    this.rotateScopeBtns.get("selection")!.hidden = p.selection.length === 0;
    this.rotateScopeBtns.get("all")!.hidden = p.total < 2;
  }

  private buildStampPanel(): void {
    const p = this.panelEl("stamp");
    const marks = this.segment("opt-box");
    for (const [mark, icon, key, fb] of [
      ["check", ICON_STAMP_CHECK, "toolCheck", "Check mark"], ["cross", ICON_STAMP_CROSS, "toolCross", "Cross"],
    ] as ["check" | "cross", string, Key, string][]) {
      const b = this.optButton(icon, key, fb);
      b.dataset["mark"] = mark;
      b.addEventListener("click", () => this.pickMark(mark));
      this.markBtns.set(mark, b);
      marks.append(b);
    }
    this.stampList = this.chipList("stamp-chips");
    const tiles = document.createElement("div");
    tiles.className = "opt-tiles";
    this.stampNew = this.tile(ICON_PLUS, "stampCreate", "Create…", () => this.emit({ type: "stamp-create" }));
    this.stampNew.classList.add("stamp-new");
    this.title(this.stampNew, "ttStampCreate", "Create a stamp from a PNG, JPEG or SVG picture");
    tiles.append(marks, this.stampList, this.stampNew);

    this.stampModeSeg = this.segment("opt-box");
    for (const [mode, key, fb] of [["original", "stmOriginal", "Original"], ["recolor", "stmRecolor", "Recolor"]] as [StampColorMode, Key, string][]) {
      const b = this.optButton("", key, fb);
      b.addEventListener("click", () => {
        this.stampColorMode = mode;
        this.syncStampImage();
        this.changed();
      });
      this.stampModeBtns.set(mode, b);
      this.stampModeSeg.append(b);
    }
    this.stampColor = this.colorRow("optColor", STAMP_COLORS, null, (c) => {
      if (c) this.state.stampColor = c;
      this.syncStampImage();
      this.changed();
    });
    this.stampSize = this.slider(MIN_MARK_MM, 80, " mm", "optSize", "Size", (v) => {
      const id = this.customStamp ?? this.state.stampMark;
      if (this.customStamp) this.state.stampSize = v;
      else this.state.markSize = v;
      this.stampSizes = { ...this.stampSizes, [id]: v };
      this.emit({ type: "stamp-size", id, size: v });
      this.changed();
    });
    this.makers.push(tiles, this.stampSize.el);
    p.append(tiles, this.stampModeSeg, this.stampColor.el, this.stampSize.el);
  }

  setStamps(list: StampChip[]): void {
    this.stamps = list;
    for (const id of [...this.stampImgs.keys()]) if (!list.some((s) => s.id === id)) this.stampImgs.delete(id);
    if (this.customStamp && !list.some((s) => s.id === this.customStamp)) {
      this.customStamp = null;
      this.state.stampImage = null;
    }
    this.renderStamps();
    this.syncAll();
  }

  useStamp(id: string): void {
    if (this.group !== "stamp") this.pickGroup("stamp");
    this.pickStamp(id);
  }

  private renderStamps(): void {
    this.stampList.replaceChildren(...this.stamps.map((s) =>
      this.chip("stamp-chip", s, s.name, this.tr("stampDelete", "Delete this stamp"),
        () => this.pickStamp(s.id), () => this.emit({ type: "stamp-delete", id: s.id }))));
    this.stampNew.hidden = this.stamps.length >= STAMP_MAX;
  }

  private renderSignatures(): void {
    this.sigList.replaceChildren(...this.signatures.map((s) =>
      this.chip("sig-chip", s, this.tr("sigUse", "Place this signature"), this.tr("sigDelete", "Delete this signature"),
        () => this.emit({ type: "signature-use", id: s.id }), () => this.emit({ type: "signature-delete", id: s.id }))));
    this.setActiveSignature(this.activeSignature);
  }

  private chipList(cls: string): HTMLElement {
    const list = document.createElement("div");
    list.className = `opt-tiles opt-chips ${cls}`;
    list.addEventListener("wheel", (e) => { list.scrollLeft += e.deltaX || e.deltaY; }, { passive: true });
    return list;
  }

  private chip(cls: string, picture: { id: string; dataUrl: string }, name: string, deleteName: string, onUse: () => void, onDelete: () => void): HTMLElement {
    const chip = document.createElement("div");
    chip.className = `opt-chip ${cls}`;
    chip.dataset.id = picture.id;
    const use = document.createElement("button");
    use.type = "button";
    use.className = `opt-tile ${cls}-use`;
    use.title = name;
    use.setAttribute("aria-label", name);
    const img = document.createElement("img");
    img.src = picture.dataUrl;
    img.alt = "";
    use.append(img);
    use.addEventListener("click", onUse);
    const del = document.createElement("button");
    del.type = "button";
    del.className = "opt-chip-del";
    del.innerHTML = ICON_DISCARD;
    del.title = deleteName;
    del.setAttribute("aria-label", deleteName);
    del.addEventListener("click", onDelete);
    chip.append(use, del);
    return chip;
  }

  private syncAll(): void {
    this.readSeg.hidden = this.mode !== "read";
    this.annotateSeg.hidden = this.mode !== "annotate";
    this.editSeg.hidden = this.mode !== "edit";
    for (const [g, b] of this.groupBtns) {
      const on = g === this.group;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", String(on));
    }
    const shown = this.panel ? this.panels.get(this.panel) : undefined;
    for (const el of this.panels.values()) el.hidden = el !== shown;
    if (this.panel === "rotate") this.syncRotate();
    const editing = this.isSelectionPanel;
    for (const el of this.makers) el.hidden = editing;

    const st = this.state;
    for (const controls of this.fontControls) this.syncFontControls(controls);
    this.textColor.set(st.color);
    this.textBg.set(st.textBackground);
    this.textBg.el.hidden = this.panel === "etext";
    this.syncStrokes(editing);
    this.noteColor.set(st.noteColor);
    this.noteInk.set(st.noteText.color);
    this.hlColor.set(st.highlightColor);
    this.hlOpacity.set(st.highlightOpacity * 100);
    for (const [style, b] of this.hlStyleBtns) {
      this.press(b, style === st.highlightStyle);
    }
    for (const [k, b] of this.styleBtns) {
      const [g, style] = k.split(":");
      const current = g === "pencil" ? this.pencilStyle : g === "shapes" ? this.shapeStyle : st.redactShape;
      this.press(b, style === current);
    }
    this.stampColor.set(st.stampColor);
    for (const [k, b] of this.redactBtns) this.press(b, k === this.redactKind);
    this.redactShapes.hidden = this.redactKind !== "area";
    for (const el of this.redactFinds) el.hidden = this.redactKind === "area";
    const custom = this.customStamp !== null && !editing;
    for (const [m, b] of this.markBtns) this.press(b, !custom && m === st.stampMark);
    this.markChips(this.stampList, this.customStamp);
    this.stampModeSeg.hidden = !custom;
    for (const [m, b] of this.stampModeBtns) this.press(b, m === this.stampColorMode);
    this.stampColor.el.hidden = custom && this.stampColorMode === "original";
    this.stampSize.setMin(custom ? MIN_STAMP_MM : MIN_MARK_MM);
    this.stampSize.set(custom ? st.stampSize : st.markSize);
    this.sigInk.set(st.signatureColor);
    this.syncHint();
    this.syncActions();
    this.syncBar();
  }

  private syncStrokes(editing: boolean): void {
    const st = this.state;
    for (const [group, c] of this.strokes) {
      const shapes = group === "shapes";
      const erasing = !shapes && !editing && this.pencilStyle === "eraser";
      c.outline.set(shapes && st.strokeWidth === 0 ? null : st.shapeColor);
      c.outline.offerNone(editing && !this.editingInk);
      if (shapes) c.thickness.setMin(editing && !this.editingInk ? 0 : 1);
      c.fill.set(st.fillColor);
      c.thickness.set(st.strokeWidth);
      c.opacity.set(st.opacity * 100);
      c.styles.hidden = editing;
      for (const el of [c.outline.el, c.thickness.el, c.opacity.el]) el.hidden = erasing;
      c.fill.el.hidden = erasing || (editing ? this.editingArrow : (shapes ? this.shapeStyle === "arrow" : this.pencilStyle !== "ink"));
    }
    this.brushMenu.el.hidden = !editing && this.pencilStyle === "eraser";
    this.brushMenu.set(st.brush, "line", (id, place) => (place === "item" ? brushSample(id, 150, 34) : brushSample(id, 62, 20)));
    const kind = editing ? this.editingKind : this.shapeStyle;
    this.lookMenu.set(st.look, kind, (id, place) => (place === "item" ? lookSample(id, kind, 92, 50) : lookSample(id, kind, 44, 24)));
  }

  private syncBar(): void {
    const bar = this.options;
    const show = this.loaded && this.mode !== "read" && (this.markTools !== null || this.panel !== null);
    if (!this.held && show === bar.hidden) {
      this.moveBar(() => {
        bar.hidden = !show;
        return show ? bar.offsetHeight : 0;
      });
      bar.classList.toggle("leaving", !show);
    }
    this.fitOptions();
  }

  private fitOptions(): void {
    const bar = this.options;
    if (bar.hidden || bar.clientWidth === 0) return;
    bar.classList.remove(...FOLDS);
    for (const fold of FOLDS) {
      if (bar.scrollWidth <= bar.clientWidth) return;
      bar.classList.add(fold);
    }
  }

  get hintText(): string { return this.hint.textContent ?? ""; }

  private syncHint(): void {
    const hints: Record<ToolGroup, [Key, string]> = {
      text: ["hintText", "Click on the page to type. Enter places the text, Shift+Enter starts a new line."],
      pencil: this.pencilStyle === "eraser"
        ? ["hintEraser", "Drag across a stroke to erase it."]
        : ["hintPencil", "Draw on the page."],
      shapes: ["hintShapes", "Drag on the page to draw."],
      note: ["hintNote", "Click to stick a note, or drag to set its size. Double-click its top bar to give it a title."],
      highlight: ["hintHighlight", "Select text to highlight it. Select it again to remove the highlight."],
      sign: ["hintSign", "Pick a signature, then click where it goes."],
      redact: this.redactKind === "text"
        ? ["hintRedactText", "Select text to redact it. Select it again to undo."]
        : ["hintRedact", "Drag over what must disappear."],
      etext: ["hintEditText", "Click existing text to replace it."],
      image: ["hintImage", "Browse for a picture, or drop one on the page."],
      stamp: ["hintStamp", "Click on the page to stamp."],
      rotate: ["hintRotate", "Pick the pages, then turn them left or right."],
    };
    const hint: [Key, string] | null = this.pending ? ["hintPending", "Validate or discard your changes to continue."]
      : this.group ? hints[this.group] : null;
    this.hint.textContent = hint ? this.tr(...hint) : "";
    this.fitRow();
  }

  private fitRow(): void {
    const row = this.row;
    row.classList.remove("tools-nohint", "tools-icons");
    if (row.hidden || row.clientWidth === 0) return;
    if (this.hint.scrollWidth > this.hint.clientWidth) row.classList.add("tools-nohint");
    if (row.scrollWidth > row.clientWidth) row.classList.add("tools-icons");
  }

  private tr(key: Key, fb: string): string {
    const v = this.t[key];
    return typeof v === "string" ? v : fb;
  }

  private text(el: HTMLElement, key: Key, fb: string): void {
    el.textContent = fb;
    this.texts.push([el, key, fb]);
  }

  private title(el: HTMLElement, key: Key, fb: string): void {
    el.title = fb;
    el.setAttribute("aria-label", fb);
    this.titles.push([el, key, fb]);
  }

  private label(el: HTMLElement, key: Key, fb: string): void {
    el.setAttribute("aria-label", fb);
    this.labels.push([el, key, fb]);
  }

  private press(b: HTMLButtonElement, on: boolean): void {
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  }

  private segment(cls: string): HTMLElement {
    const d = document.createElement("div");
    d.className = `toolbar-segment ${cls}`;
    return d;
  }

  private groupButton(g: ToolGroup, icon: string, key: Key, fb: string, ttKey: Key = key, ttFb: string = fb): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tool-btn";
    b.dataset["group"] = g;
    b.innerHTML = icon;
    const label = document.createElement("span");
    this.text(label, key, fb);
    b.append(label);
    this.title(b, ttKey, ttFb);
    b.addEventListener("click", () => this.pickGroup(g));
    this.groupBtns.set(g, b);
    return b;
  }

  private actionButton(type: "print" | "find-fields" | "present" | "password" | "tour", icon: string, key: Key, fb: string, ttKey: Key = key, ttFb: string = fb): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tool-btn";
    b.dataset["action"] = type;
    b.innerHTML = icon;
    const label = document.createElement("span");
    this.text(label, key, fb);
    b.append(label);
    this.title(b, ttKey, ttFb);
    b.addEventListener("click", () => this.emit({ type }));
    return b;
  }

  private pageButton(kind: "crop" | "straighten", icon: string, key: Key, fb: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tool-btn";
    b.dataset["adjust"] = kind;
    b.innerHTML = icon;
    const label = document.createElement("span");
    this.text(label, key, fb);
    b.append(label);
    this.title(b, key, fb);
    b.addEventListener("click", () => {
      if (!this.canSwitch()) return;
      if (this.group) this.clearTool();
      this.emit({ type: "adjust", kind });
    });
    return b;
  }

  private optButton(icon: string, key: Key, fb: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = icon ? "opt-btn opt-style" : "opt-btn";
    b.innerHTML = icon;
    const label = document.createElement("span");
    this.text(label, key, fb);
    b.append(label);
    this.title(b, key, fb);
    return b;
  }

  private tile(icon: string, key: Key, fb: string, onClick: () => void): HTMLButtonElement {
    const b = this.optButton(icon, key, fb);
    b.className = "opt-tile";
    b.addEventListener("click", onClick);
    return b;
  }

  private roundBtn(cls: string, icon: string, key: Key, fb: string): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.innerHTML = icon;
    this.title(b, key, fb);
    return b;
  }

  private panelEl(g: ToolGroup): HTMLElement {
    const p = document.createElement("div");
    p.className = "opt-panel";
    p.dataset["options"] = g;
    p.hidden = true;
    this.panels.set(g, p);
    return p;
  }

  private colorRow(key: Key, presets: [string, string][], noneKey: Key | null, onPick: (c: RgbColor | null) => void, labelled = false): ColorRow {
    const row = new ColorRow({
      title: key, presets, customTitle: "Custom color", labelled, onPick,
      ...(noneKey ? { noneTitle: noneKey === "optNoOutline" ? "No outline" : "No background" } : {}),
    });
    this.colorRows.push([row, key, presets, noneKey]);
    return row;
  }

  private slider(min: number, max: number, unit: string, key: Key, fb: string, onChange: (v: number) => void): SliderRow {
    const s = new SliderRow(min, max, unit, onChange);
    s.setLabel(fb);
    this.sliders.push([s, key, fb]);
    return s;
  }
}
