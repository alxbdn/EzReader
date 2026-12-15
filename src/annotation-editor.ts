import {
  defaultToolState,
  type ActiveToolState,
  type Annotation,
  type CircleAnnotation,
  type HighlightAnnotation,
  type InkAnnotation,
  type RectAnnotation,
  type RgbColor,
  type SignatureAnnotation,
  type TextAnnotation,
  type ToolKind,
} from "./models";
import type { AnnotationSession } from "./annotation-session";
import { SIGNATURE_INK } from "./signature-ink";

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
