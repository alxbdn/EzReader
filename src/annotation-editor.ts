import {
  defaultToolState,
  type ActiveToolState,
  type Annotation,
  type CircleAnnotation,
  type FontFamilyValue,
  type HighlightAnnotation,
  type InkAnnotation,
  type RectAnnotation,
  type RgbColor,
  type SignatureAnnotation,
  type TextAnnotation,
  type ToolKind,
} from "./models";
import type { AnnotationSession } from "./annotation-session";
import type { Translations } from "./i18n";
import type { AppMode, ToolbarEvent } from "./toolbar";
import type { ScopePages } from "./adjust-view";
import { SIGNATURE_INK } from "./signature-ink";
import { StudioPanel, followTool } from "./studio-panel";
import { ToolRow, type SignatureChip, type StampChip } from "./tool-row";

export type ShapeAnnotation = RectAnnotation | CircleAnnotation | InkAnnotation;

export interface SelectionOwner {
  selectionLost(): void;
}

export class ToolSelection {
  readonly state: ActiveToolState = defaultToolState();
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

export type StylePanel = "text" | "shape" | "highlight" | "signature";

const ALL_PANELS: readonly StylePanel[] = ["text", "shape", "highlight", "signature"];

export interface StylePanels {
  showText(ann: TextAnnotation): void;
  showShape(ann: ShapeAnnotation, panel: "pencil" | "shapes"): void;
  showHighlight(ann: HighlightAnnotation): void;
  showSignature(color: RgbColor): void;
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
  return null;
}

export class AnnotationEditor {
  private target: Annotation | null = null;
  private shownPanel: StylePanel | null = null;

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

  restyle(style: ActiveToolState): void {
    const ann = this.target;
    if (!ann || !this.session.has(ann)) return;

    if (ann.kind === "text") {
      this.session.beginEdit(ann);
      ann.color = { ...style.color };
      ann.backgroundColor = style.textBackground ? { ...style.textBackground } : null;
      ann.fontFamily = style.fontFamily;
      if (style.fontName) ann.fontName = style.fontName;
      else delete ann.fontName;
      ann.fontSize = style.fontSize;
      ann.bold = style.bold;
      ann.italic = style.italic;
      ann.underline = style.underline;
      ann.alignment = style.alignment;
      if (ann.cover && this.view.fitTextWidth) {
        ann.width = Math.max(1, this.view.fitTextWidth(ann));
      }
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (isShape(ann)) {
      this.session.beginEdit(ann);
      ann.color = { ...style.shapeColor };
      ann.strokeWidth = ann.kind === "ink" ? Math.max(1, style.strokeWidth) : style.strokeWidth;
      ann.fillColor = style.fillColor ? { ...style.fillColor } : null;
      ann.opacity = style.opacity;
      this.view.redraw(ann.page);
      this.session.edited();
      return;
    }

    if (ann.kind === "highlight") {
      this.session.beginEdit(ann);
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
      this.session.beginEdit(ann);
      ann.color = { ...c };
      this.view.redraw(ann.page);
      this.session.edited();
    }
  }

  reorder(dir: "up" | "down"): void {
    const ann = this.target;
    if (!ann || (ann.kind !== "text" && !isShape(ann))) return;
    if (this.session.moveLayer(ann, dir === "up" ? 1 : -1)) {
      this.view.redraw(ann.page);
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
    }
  }
}

export interface AnnotationWorkbenchDeps extends EditorView {
  canSwitch?: () => boolean;
  onEvent?: (e: ToolbarEvent) => void;
  onPickAnnotation?: (ann: Annotation) => void;
  onStyleSync?: () => void;
}

export class AnnotationWorkbench {
  readonly tools = new ToolSelection();
  private readonly row: ToolRow;
  private readonly editor: AnnotationEditor;
  private readonly studio: StudioPanel;
  private pending = false;
  private studioTool: string | null = null;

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
      hide: (panel) => {
        if (panel === "text") this.row.hideTextStyles();
        else if (panel === "shape") this.row.hideShapeStyles();
        else if (panel === "highlight") this.row.hideHighlightStyles();
        else this.row.hideSignatureStyles();
      },
    });
    this.studio = new StudioPanel(this.row.options, {
      list: () => this.session.all(),
      selected: () => this.tools.selected,
      pick: (ann) => this.deps.onPickAnnotation?.(ann),
      remove: (ann) => this.removeAnnotation(ann),
      reorder: (ann, index) => {
        if (this.session.moveTo(ann, index)) this.deps.redraw(ann.page);
      },
    });

    this.studio.onCollapse = (collapsed) => this.row.setPanelCollapsed(collapsed);
    this.row.onExpand = () => this.studio.setCollapsed(false);
    this.row.setPanelCollapsed(this.studio.isCollapsed);
    this.row.onSync = (title, mode, group) => {
      this.studio.setOptions(title);
      this.studio.setShown(mode !== "read");
      const collapse = followTool(this.studioTool, group, mode === "read");
      this.studioTool = mode === "read" ? null : group;
      if (collapse !== null) this.studio.setCollapsed(collapse);
    };
    this.session.onContentChange(() => this.studio.refresh());
    this.session.onPendingChange((pending) => {
      this.pending = pending;
      this.row.setPending(pending);
    });
    this.tools.onSelect((ann) => this.studio.setSelected(ann));
    this.setLoaded(false);
  }

  get state(): ActiveToolState { return this.tools.state; }
  get tool(): ToolKind { return this.tools.tool; }
  get selected(): Annotation | null { return this.tools.selected; }
  get isPending(): boolean { return this.pending; }
  get toolRowEl(): HTMLElement { return this.row.row; }
  get studioEl(): HTMLElement { return this.studio.el; }
  get isPanelCollapsed(): boolean { return this.studio.isCollapsed; }

  mount(toolbarContainer: HTMLElement, studioContainer: HTMLElement): void {
    toolbarContainer.append(this.row.row);
    studioContainer.append(this.studio.el);
  }

  allowSwitch(): boolean {
    if (!this.pending) return true;
    this.row.shake();
    return false;
  }

  setMode(mode: AppMode): void {
    this.row.setMode(mode);
  }

  setLoaded(loaded: boolean): void {
    this.row.row.inert = !loaded;
  }

  clearActiveTool(): void {
    this.row.clearTool();
  }

  dropSelection(): void {
    this.editor.drop();
  }

  reorderSelected(dir: "up" | "down"): void {
    this.editor.reorder(dir);
  }

  removeAnnotation(ann: Annotation): void {
    if (!this.session.has(ann)) return;
    this.editor.removed(ann);
    this.session.remove(ann);
    this.deps.redraw(ann.page);
  }

  adoptTextStyle(
    style: Pick<ActiveToolState, "color" | "fontSize" | "bold" | "italic" | "underline"> & {
      fontFamily?: FontFamilyValue;
      fontName?: string | null;
      alignment?: ActiveToolState["alignment"];
    },
  ): void {
    this.row.showTextStyles({ ...style, backgroundColor: null });
  }

  togglePanel(): boolean {
    return this.studio.toggle();
  }

  applyTranslations(t: Translations): void {
    this.row.applyTranslations(t);
    this.studio.applyTranslations(t);
  }

  setSystemFonts(names: string[]): void { this.row.setSystemFonts(names); }
  setSignatures(list: SignatureChip[]): void { this.row.setSignatures(list); }
  setActiveSignature(id: string | null): void { this.row.setActiveSignature(id); }
  setStamps(list: StampChip[]): void { this.row.setStamps(list); }
  useStamp(id: string): void { this.row.useStamp(id); }
  setBookmarked(on: boolean): void { this.row.setBookmarked(on); }
  setRotateSource(pages: () => ScopePages | null): void { this.row.setRotateSource(pages); }
  refreshRotate(): void { this.row.refreshRotate(); }

  private handleRowEvent(e: ToolbarEvent): void {
    if (e.type === "tool-change") {
      this.tools.setTool(e.tool);
      this.editor.release();
      this.deps.onEvent?.(e);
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
