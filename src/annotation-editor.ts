import {
  defaultToolState,
  type ActiveToolState,
  type Annotation,
  type CircleAnnotation,
  type FontFamilyValue,
  type HighlightAnnotation,
  type InkAnnotation,
  type NoteAnnotation,
  type RectAnnotation,
  type RgbColor,
  type SignatureAnnotation,
  type StampAnnotation,
  type TextAnnotation,
  type ToolKind,
} from "./models";
import type { AnnotationSession } from "./annotation-session";
import type { Translations } from "./i18n";
import type { AppMode, ToolbarEvent } from "./toolbar";
import type { ScopePages } from "./adjust-view";
import { SIGNATURE_INK } from "./signature-ink";
import { copyable } from "./annotation-clipboard";
import { noteLook, setNoteLook } from "./sticky-note";
import type { RedactPatternKind } from "./redact-patterns";
import { ToolRow, type MarkAction, type MarkTools, type SignatureChip, type StampChip, type StampSizes } from "./tool-row";

export type ShapeAnnotation = RectAnnotation | CircleAnnotation | InkAnnotation;

export interface SelectionOwner {
  selectionLost(): void;
}

export class ToolSelection {
  readonly state: ActiveToolState = defaultToolState();
  floating = true;
  private _selected: Annotation | null = null;
  private owner: SelectionOwner | null = null;
  private selectHandlers: ((ann: Annotation | null) => void)[] = [];

  onSelect(h: (ann: Annotation | null) => void): void { this.selectHandlers.push(h); }

  get tool(): ToolKind { return this.state.tool; }

  setTool(tool: ToolKind): void {
    this.state.tool = tool;
  }

  setStyle(style: Partial<ActiveToolState>): void {
    Object.assign(this.state, style);
  }

  get selected(): Annotation | null { return this._selected; }

  select(ann: Annotation | null, owner: SelectionOwner | null = null): void {
    const next = ann ? owner : null;
    if (ann === this._selected && next === this.owner) return;
    const prev = this.owner;
    this._selected = ann;
    this.owner = next;
    if (prev && prev !== next) prev.selectionLost();
    this.selectHandlers.forEach((h) => h(ann));
  }

  refreshSelection(ann: Annotation): void {
    if (this._selected === ann) this.selectHandlers.forEach((h) => h(ann));
  }

  deselectOnPage(page: number): void {
    if (this._selected?.page === page) this.select(null);
  }
}

export type StylePanel = "text" | "shape" | "highlight" | "signature" | "note" | "stamp";

const ALL_PANELS: readonly StylePanel[] = ["text", "shape", "highlight", "signature", "note", "stamp"];

export interface StylePanels {
  showText(ann: TextAnnotation): void;
  showShape(ann: ShapeAnnotation, panel: "pencil" | "shapes"): void;
  showHighlight(ann: HighlightAnnotation): void;
  showSignature(color: RgbColor): void;
  showNote(ann: NoteAnnotation): void;
  showStamp(ann: StampAnnotation): void;
  hide(panel: StylePanel): void;
}

export interface EditorView {
  redraw(page: number): void;
  fitTextWidth?(ann: TextAnnotation): number;
}

function isShape(ann: Annotation): ann is ShapeAnnotation {
  return ann.kind === "rect" || ann.kind === "circle" || ann.kind === "ink";
}

function panelOf(ann: Annotation | null): StylePanel | null {
  if (!ann) return null;
  if (ann.kind === "text") return "text";
  if (isShape(ann)) return "shape";
  if (ann.kind === "highlight") return "highlight";
  if (ann.kind === "signature" && ann.vector) return "signature";
  if (ann.kind === "note" || ann.kind === "stamp") return ann.kind;
  return null;
}

export class AnnotationEditor {
  private target: Annotation | null = null;
  private shownPanel: StylePanel | null = null;
  private openEdit: Annotation | null = null;

  constructor(
    private readonly tools: ToolSelection,
    private readonly session: AnnotationSession,
    private readonly view: EditorView,
    private readonly panels: StylePanels,
  ) {
    this.tools.onSelect((ann) => this.sync(ann));
  }

  get editing(): Annotation | null { return this.target; }

  drop(): void {
    this.target = null;
    this.shownPanel = null;
    this.tools.select(null);
    for (const panel of ALL_PANELS) this.panels.hide(panel);
  }

  release(): void {
    this.target = null;
  }

  removed(ann: Annotation): void {
    if (this.target === ann) {
      const panel = this.shownPanel ?? panelOf(ann);
      this.target = null;
      this.shownPanel = null;
      if (panel) this.panels.hide(panel);
    }
    if (this.tools.selected === ann) this.tools.select(null);
  }

  settle(): void { this.openEdit = null; }

  resync(): void { this.sync(this.tools.selected); }

  private beginEdit(ann: Annotation): void {
    if (this.openEdit !== ann) this.session.beginEdit(ann);
    this.openEdit = ann;
  }

  restyle(style: ActiveToolState): void {
    const ann = this.target;
    if (!ann || !this.session.has(ann)) return;

    if (ann.kind === "text") {
      this.beginEdit(ann);
      ann.color = { ...style.color };
      ann.backgroundColor = style.textBackground ? { ...style.textBackground } : null;
      ann.fontFamily = style.fontFamily;
      if (style.fontName) ann.fontName = style.fontName;
      else delete ann.fontName;
      ann.fontSize = style.fontSize;
      ann.bold = style.bold;
      ann.italic = style.italic;
      ann.underline = style.underline;
      if (style.strikethrough) ann.strikethrough = true;
      else delete ann.strikethrough;
      ann.alignment = style.alignment;
      if (ann.cover && this.view.fitTextWidth) {
        ann.width = Math.max(1, this.view.fitTextWidth(ann));
      }
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (isShape(ann)) {
      this.beginEdit(ann);
      ann.color = { ...style.shapeColor };
      ann.strokeWidth = ann.kind === "ink" ? Math.max(1, style.strokeWidth) : style.strokeWidth;
      ann.fillColor = style.fillColor ? { ...style.fillColor } : null;
      ann.opacity = style.opacity;
      if (ann.kind === "ink" && !ann.arrow) {
        if (style.brush === "pen") delete ann.brush;
        else ann.brush = style.brush;
      } else if (style.look === "clean") {
        delete ann.look;
      } else {
        ann.look = style.look;
      }
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (ann.kind === "highlight") {
      this.beginEdit(ann);
      ann.color = { ...style.highlightColor };
      ann.opacity = style.highlightOpacity;
      if (style.highlightStyle === "highlight") delete ann.style;
      else ann.style = style.highlightStyle;
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (ann.kind === "signature" && ann.vector) {
      const c = style.signatureColor;
      if (ann.color && ann.color.r === c.r && ann.color.g === c.g && ann.color.b === c.b) return;
      this.beginEdit(ann);
      ann.color = { ...c };
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (ann.kind === "note" || ann.kind === "stamp") {
      this.beginEdit(ann);
      ann.color = { ...(ann.kind === "note" ? style.noteColor : style.stampColor) };
      if (ann.kind === "note") setNoteLook(ann, style.noteText);
      this.view.redraw(ann.page);
      this.session.edited();
    }
  }

  private sync(ann: Annotation | null): void {
    const next = panelOf(ann);
    if (!ann || !next) {
      this.target = null;
      if (this.shownPanel) {
        this.panels.hide(this.shownPanel);
        this.shownPanel = null;
      }
      return;
    }
    this.target = ann;
    if (this.shownPanel && this.shownPanel !== next) {
      this.panels.hide(this.shownPanel);
    }
    this.shownPanel = next;
    if (ann.kind === "text") {
      this.panels.showText(ann);
    } else if (isShape(ann)) {
      this.panels.showShape(ann, ann.kind === "ink" && !ann.arrow ? "pencil" : "shapes");
    } else if (ann.kind === "highlight") {
      this.panels.showHighlight(ann);
    } else if (ann.kind === "signature") {
      this.panels.showSignature((ann as SignatureAnnotation).color ?? SIGNATURE_INK);
    } else if (ann.kind === "note") {
      this.panels.showNote(ann);
    } else if (ann.kind === "stamp") {
      this.panels.showStamp(ann);
    }
  }
}

export interface AnnotationWorkbenchDeps extends EditorView {
  canSwitch?: () => boolean;
  onEvent?: (e: ToolbarEvent) => void;
  moveBar?: (change: () => number) => void;
  duplicate?: (ann: Annotation) => void;
  copyWords?: (ann: HighlightAnnotation) => Promise<boolean>;
  onStyleSync?: () => void;
}

export class AnnotationWorkbench {
  readonly tools = new ToolSelection();
  private readonly row: ToolRow;
  private readonly editor: AnnotationEditor;
  private pending = false;

  constructor(
    private readonly session: AnnotationSession,
    private readonly deps: AnnotationWorkbenchDeps,
  ) {
    this.row = new ToolRow(
      (e) => this.handleRowEvent(e),
      () => (this.deps.canSwitch ? this.deps.canSwitch() : this.allowSwitch()),
      this.tools.state,
    );
    this.editor = new AnnotationEditor(this.tools, this.session, this.deps, {
      showText: (ann) => this.row.showTextStyles(ann),
      showShape: (ann, panel) => this.row.showShapeStyles(ann, panel),
      showHighlight: (ann) => this.row.showHighlightStyles(ann),
      showSignature: (color) => this.row.showSignatureStyles(color),
      showNote: (ann) => this.row.showNoteStyles(ann.color, noteLook(ann)),
      showStamp: (ann) => this.row.showStampStyles(ann.color),
      hide: (panel) => {
        if (panel === "text") this.row.hideTextStyles();
        else if (panel === "shape") this.row.hideShapeStyles();
        else if (panel === "highlight") this.row.hideHighlightStyles();
        else if (panel === "signature") this.row.hideSignatureStyles();
        else if (panel === "note") this.row.hideNoteStyles();
        else this.row.hideStampStyles();
      },
    });
    if (this.deps.moveBar) this.row.moveBar = this.deps.moveBar;
    this.row.onAction = (action) => this.runAction(action);
    this.row.options.addEventListener("pointerdown", () => this.editor.settle(), true);
    for (const type of ["pointerup", "pointercancel", "change", "keyup", "click"]) {
      this.row.options.addEventListener(type, () => this.editor.settle());
    }
    this.session.onContentChange(() => this.syncMarkTools());
    this.session.onPendingChange((pending) => {
      this.pending = pending;
      this.row.setPending(pending);
    });
    this.tools.onSelect(() => {
      this.editor.settle();
      this.syncMarkTools();
    });
    this.setLoaded(false);
  }

  get state(): ActiveToolState { return this.tools.state; }
  get tool(): ToolKind { return this.tools.tool; }
  get selected(): Annotation | null { return this.tools.selected; }
  get isPending(): boolean { return this.pending; }
  get optionsEl(): HTMLElement { return this.row.options; }

  mount(toolbarContainer: HTMLElement, pageArea: HTMLElement): void {
    toolbarContainer.append(this.row.row, this.row.options);
    const release = () => setTimeout(() => this.row.holdBar(false), 0);
    pageArea.addEventListener("pointerdown", () => this.row.holdBar(true), true);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
  }

  allowSwitch(): boolean {
    if (!this.pending) return true;
    this.row.shake();
    return false;
  }

  setMode(mode: AppMode): void {
    this.tools.floating = mode === "read";
    this.row.setMode(mode);
    this.editor.resync();
    this.syncMarkTools();
    if (this.tools.selected) this.deps.redraw(this.tools.selected.page);
  }

  setLoaded(loaded: boolean): void {
    this.row.setLoaded(loaded);
  }

  showBookTools(tools: HTMLElement | null): void {
    this.row.showBookTools(tools);
  }

  clearActiveTool(): void {
    this.row.clearTool();
  }

  dropSelection(): void {
    this.editor.drop();
  }

  private syncMarkTools(): void {
    this.row.setMarkTools(this.markTools());
  }

  private markTools(): MarkTools | null {
    const ann = this.tools.selected;
    if (!ann || !this.session.has(ann) || (this.tools.tool !== "select" && ann.kind !== "highlight")) return null;
    return { copies: ann.kind === "highlight" ? "words" : copyable(ann) ? "mark" : null };
  }

  private async runAction(action: MarkAction): Promise<boolean> {
    const ann = this.tools.selected;
    if (!ann) return false;
    if (action === "delete") this.removeAnnotation(ann);
    else if (ann.kind === "highlight") return await this.deps.copyWords?.(ann) ?? false;
    else this.deps.duplicate?.(ann);
    return false;
  }

  removeAnnotation(ann: Annotation): void {
    if (!this.session.has(ann)) return;
    this.editor.removed(ann);
    this.session.remove(ann);
    this.deps.redraw(ann.page);
  }

  adoptTextStyle(
    style: Pick<ActiveToolState, "color" | "fontSize" | "bold" | "italic" | "underline"> & {
      strikethrough?: boolean;
      fontFamily?: FontFamilyValue;
      fontName?: string | null;
      alignment?: ActiveToolState["alignment"];
    },
  ): void {
    this.row.showTextStyles({ ...style, backgroundColor: null });
  }

  applyTranslations(t: Translations): void {
    this.row.applyTranslations(t);
  }

  setSystemFonts(names: string[]): void { this.row.setSystemFonts(names); }
  setSignatures(list: SignatureChip[]): void { this.row.setSignatures(list); }
  setActiveSignature(id: string | null): void { this.row.setActiveSignature(id); }
  setStamps(list: StampChip[]): void { this.row.setStamps(list); }
  setStampSizes(sizes: StampSizes): void { this.row.setStampSizes(sizes); }
  useStamp(id: string): void { this.row.useStamp(id); }
  setRedactMatches(query: string, count: number, hidden: boolean): void { this.row.setRedactMatches(query, count, hidden); }
  setHiddenPatterns(hidden: ReadonlySet<RedactPatternKind>): void { this.row.setHiddenPatterns(hidden); }
  get redactQuery(): string { return this.row.redactTarget; }
  setProtected(on: boolean): void { this.row.setProtected(on); }
  setRotateSource(pages: () => ScopePages | null): void { this.row.setRotateSource(pages); }
  refreshRotate(): void { this.row.refreshRotate(); }

  private handleRowEvent(e: ToolbarEvent): void {
    if (e.type === "tool-change") {
      this.tools.setTool(e.tool);
      this.editor.release();
      this.deps.onEvent?.(e);
      this.syncMarkTools();
      return;
    }
    if (e.type === "style-change") {
      this.deps.onStyleSync?.();
      this.editor.restyle(this.tools.state);
      this.deps.onEvent?.(e);
      return;
    }
    this.deps.onEvent?.(e);
  }
}
