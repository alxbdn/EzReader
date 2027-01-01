import { STAMP_OUTLINES } from "./stamp-marks";
import {
  canvasToPdf,
  fontCss,
  hexToRgb,
  pdfToCanvas,
  rgbToCss,
  rgbToHex,
  textDecoration,
  type ActiveToolState,
  type Annotation,
  type CircleAnnotation,
  type HighlightAnnotation,
  type HighlightStyle,
  type ImageAnnotation,
  type InkAnnotation,
  type NoteAnnotation,
  type RectAnnotation,
  type RedactAnnotation,
  type RgbColor,
  type SignatureAnnotation,
  type InkVector,
  type StampAnnotation,
  type TextAlignmentValue,
  type TextAnnotation,
  type ToolKind,
  type FontFamilyValue,
  DRAW_TOOLS,
  HIGHLIGHT_PRESETS,
  INK_PRESETS,
  NOTE_PRESETS,
  SIGNATURE_PRESETS,
  STAMP_PRESETS,
  type TextCover,
} from "./models";
import { ICON_CHECK, ICON_CHEVRON_DOWN, ICON_COPY, ICON_TRASH } from "./icons";
import { textUnder, type Box } from "./highlight-text";
import { HsvPicker, pickScreenColor } from "./color-row";
import { copyable } from "./annotation-clipboard";
import { leavesTextEditor } from "./shortcuts";
import {
  bodyRect, foldRect, lookFont, NOTE_H, NOTE_LINE, NOTE_MIN_H, NOTE_MIN_W, NOTE_PAD, NOTE_W, noteHeading, noteLook, noteMaxScroll,
  notePartAt, paintNote, setNoteLook, titleRect, wrapLines, type NotePart, type NoteRect,
} from "./sticky-note";
import { drawVector } from "./signature-ink";
import {
  annotationAt,
  boundsOf,
  handleAt,
  handlePosition,
  handlesFor,
  highlightAt,
  outlineOf,
  rectBounds,
  resizer,
  selectionBox,
  selectionPad,
  setOutline,
  shiftInside,
  shiftWithinReach,
  vertexAt,
  type PageView,
  type ResizeHandle,
} from "./annotation-geometry";
import { buildRibbonPolygon, strokeHitSegment } from "./ink-geometry";
import { drawingOf, isDrawn, smoothArrow, type Drawn, type DrawnAnnotation } from "./strokes";
import type { AnnotationSession } from "./annotation-session";
import type { SelectionOwner, ShapeAnnotation, ToolSelection } from "./annotation-editor";

export type { ShapeAnnotation };

export class OverlayHost {
  private readonly pickHandlers: ((ann: Annotation, overlay: CanvasOverlay) => void)[] = [];
  private readonly keyTargets = new Set<(e: KeyboardEvent) => void>();
  private listening = false;

  onPick(h: (ann: Annotation, overlay: CanvasOverlay) => void): void { this.pickHandlers.push(h); }
  get hasPickListeners(): boolean { return this.pickHandlers.length > 0; }
  picked(ann: Annotation, overlay: CanvasOverlay): void { for (const h of this.pickHandlers) h(ann, overlay); }

  listenForKeys(h: (e: KeyboardEvent) => void): () => void {
    if (!this.listening) {
      this.listening = true;
      window.addEventListener("keydown", this.onKeyDown);
    }
    this.keyTargets.add(h);
    return () => { this.keyTargets.delete(h); };
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    for (const h of [...this.keyTargets]) if (this.keyTargets.has(h)) h(e);
  };
}

export interface SelectionPillLabels {
  customColor: string;
  eyedropper: string;
  color: string;
  copyText: string;
  duplicate: string;
  delete: string;
  noteTitle: string;
  noteWrite: string;
  noteFold: string;
  noteUnfold: string;
  colorName: (english: string) => string;
}

let pillLabels: SelectionPillLabels = {
  color: "Color", customColor: "Custom color", eyedropper: "Pick a color from the screen", copyText: "Copy text", duplicate: "Duplicate (Ctrl+D)", delete: "Delete (Del)",
  noteTitle: "Title", noteWrite: "Write here", noteFold: "Fold", noteUnfold: "Unfold",
  colorName: (n) => n,
};
let pillLabelsVersion = 0;

export function setSelectionPillLabels(labels: SelectionPillLabels): void {
  pillLabels = labels;
  pillLabelsVersion++;
}

const palettes: Partial<Record<Annotation["kind"], [string, string][]>> = {
  highlight: HIGHLIGHT_PRESETS,
  rect: INK_PRESETS,
  circle: INK_PRESETS,
  ink: INK_PRESETS,
  text: INK_PRESETS,
  note: NOTE_PRESETS,
  stamp: STAMP_PRESETS,
  signature: SIGNATURE_PRESETS,
};

export function annotationColor(ann: Annotation): RgbColor | null {
  if (ann.kind === "signature") return ann.vector && ann.color ? ann.color : null;
  return "color" in ann ? ann.color : null;
}

const PICKER_H = 190;
const COPY_NUDGE_PT = 12;
const FOLD_MS = 160;
const CLICK_SLOP = 3;
const noteScroll = new WeakMap<NoteAnnotation, number>();
const noteTextHeight = new WeakMap<NoteAnnotation, number>();

const pictures = new Map<string, HTMLImageElement>();

export function pictureSrc(b64: string): string {
  return `data:image/${b64.startsWith("/9j/") ? "jpeg" : "png"};base64,${b64}`;
}

export interface PageTextItem {
  text: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
  family: FontFamilyValue;
  background: RgbColor;
}

const PDF_CHAR_W: Record<string, number> = { helvetica: 0.5, times: 0.45, courier: 0.6 };

interface PdfViewport {
  convertToViewportPoint(pdfX: number, pdfY: number): number[];
  convertToPdfPoint(viewX: number, viewY: number): number[];
  rotation: number;
}

const HANDLE_R = 4;
const SELECT = "#E53935";
const HANDLE_CURSORS: Record<ResizeHandle, string> = {
  nw: "nw-resize", n: "n-resize",  ne: "ne-resize",
  e:  "e-resize",  se: "se-resize", s:  "s-resize",
  sw: "sw-resize", w:  "w-resize",
};

function endsEditOnly(ev: MouseEvent): void {
  if ((ev.target as Element | null)?.classList?.contains("page-annotation-canvas")) ev.stopPropagation();
}

const awaitingFoldButtons = new Set<CanvasOverlay>();

function placeFoldButtons(): void {
  const changes = [...awaitingFoldButtons].flatMap((overlay) => overlay.foldButtonChanges());
  awaitingFoldButtons.clear();
  for (const change of changes) change();
}

const strokePaths = new WeakMap<Drawn, Path2D>();

function strokePath(part: Drawn): Path2D {
  let path = strokePaths.get(part);
  if (!path) {
    path = new Path2D();
    for (const line of part.lines) {
      line.forEach(([x, y], i) => (i === 0 ? path!.moveTo(x, y) : path!.lineTo(x, y)));
      if (part.closed) path.closePath();
    }
    strokePaths.set(part, path);
  }
  return path;
}

function paintStrokes(ctx: CanvasRenderingContext2D, drawing: Drawn[], alpha: number): void {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const part of drawing) {
    ctx.globalAlpha = alpha * (part.opacity ?? 1);
    const path = strokePath(part);
    if (part.fill) {
      ctx.fillStyle = rgbToCss(part.fill);
      ctx.fill(path);
    }
    if (part.stroke) {
      ctx.strokeStyle = rgbToCss(part.stroke);
      ctx.lineWidth = part.width ?? 1;
      ctx.setLineDash(part.dash ?? []);
      ctx.stroke(path);
    }
  }
}

export class CanvasOverlay implements SelectionOwner, PageView {
  private canvas: HTMLCanvasElement;
  private container: HTMLElement;
  private ctx: CanvasRenderingContext2D;
  private hctx: CanvasRenderingContext2D | null;

  private get style(): ActiveToolState { return this.tools.state; }
  private activeTool: ToolKind = "select";
  private editingAnn: Annotation | null = null;
  private noteEditor: { ann: NoteAnnotation; part: "title" | "body"; field: HTMLInputElement | HTMLTextAreaElement; close: (keep: boolean) => void } | null = null;
  private readonly foldButtons = new Map<NoteAnnotation, { button: HTMLButtonElement; shown: string }>();
  private readonly unfolding = new WeakMap<NoteAnnotation, number>();
  private readonly foldRuns = new WeakMap<NoteAnnotation, object>();
  private pillAsked: { ann: Annotation; x: number; y: number } | null = null;

  private isDrawing = false;
  private startX = 0;
  private startY = 0;
  private inkPts: [number, number][] = [];
  private inkPressures: number[] = [];
  private lastPressure = 0.5;
  private isPen = false;
  private barrelErasing = false;
  private erasedDuringDrag = new Set<Annotation>();
  private lastErasePt: [number, number] | null = null;

  private get selected(): Annotation | null {
    const s = this.tools.selected;
    return s && this.shown && s.page === this.currentPage ? s : null;
  }
  private set selected(ann: Annotation | null) {
    if (ann) this.tools.select(ann, this);
    else if (this.selected) this.tools.select(null);
  }
  private dragging = false;
  private resizeTo: ((pdfX: number, pdfY: number) => void) | null = null;
  private dragTarget: Annotation | null = null;
  private dragOrigX = 0;
  private dragOrigY = 0;
  private dragOffsetX = 0;
  private dragOffsetY = 0;
  private dragStartPdfX = 0;
  private dragStartPdfY = 0;
  private dragBaseX = 0;
  private dragBaseY = 0;
  private tracking = false;
  private static readonly byContainer = new WeakMap<HTMLElement, CanvasOverlay>();
  private changeNotified = true;
  private vertexDrag: { ann: RedactAnnotation; index: number; pts: [number, number][] } | null = null;

  private currentPage = 1;
  private pageHeightPt = 841;
  scale = 1.5;
  private viewport: PdfViewport | null = null;
  rotation = 0;

  private readonly stopKeys: () => void;
  private pill: HTMLElement | null = null;
  private pillFor: Annotation | null = null;
  private pillKey = "";
  private recoloring = false;
  private paintPill: (hex: string) => void = () => {};
  private pillLang = -1;
  private containerDownPos: { x: number; y: number } | null = null;

  onHoverCursor: ((offsetX: number, offsetY: number) => string) | null = null;

  private shown = false;

  private get committed(): readonly Annotation[] {
    return this.shown ? this.session.forPage(this.currentPage) : [];
  }

  constructor(
    canvas: HTMLCanvasElement,
    container: HTMLElement,
    private readonly tools: ToolSelection,
    private readonly session: AnnotationSession,
    private readonly highlightCanvas: HTMLCanvasElement | null = null,
    private readonly events: OverlayHost = new OverlayHost(),
  ) {
    this.canvas = canvas;
    this.container = container;
    this.ctx = this.canvas.getContext("2d")!;
    this.hctx = highlightCanvas?.getContext("2d") ?? null;

    this.canvas.addEventListener("pointerdown",  this.onPointerMeta);
    this.canvas.addEventListener("pointermove",  this.onPointerMeta);
    this.canvas.addEventListener("mousedown",    this.onMouseDown);
    this.canvas.addEventListener("mousemove",    this.onMouseMove);
    this.canvas.addEventListener("mouseup",      this.onMouseUp);
    this.canvas.addEventListener("dblclick",     this.onDblClick);
    this.canvas.addEventListener("contextmenu",  this.onContextMenu);
    this.stopKeys = events.listenForKeys(this.onKeyDown);

    CanvasOverlay.byContainer.set(container, this);
    container.addEventListener("mousemove", this.onContainerMouseMove);
    container.addEventListener("mousedown", this.onContainerMouseDown);
    container.addEventListener("mouseup",   this.onContainerMouseUp);
    container.addEventListener("contextmenu", this.onContainerContextMenu);
    container.addEventListener("wheel", this.onWheel, { passive: false });

    this.applyPointerEvents(this.activeTool);
  }

  private notifyChangeOnce(changing: Annotation): void {
    if (this.changeNotified) return;
    this.changeNotified = true;
    this.session.beginEdit(changing);
  }
  select(ann: Annotation): void {
    if (!this.committed.includes(ann)) return;
    this.selected = ann;
    this.redrawCommitted();
    this.tools.refreshSelection(ann);
  }

  get currentTool(): ToolKind { return this.activeTool; }

  private get lassoing(): boolean { return this.activeTool === "redact" && this.style.redactShape === "lasso"; }

  get screenRect(): DOMRect { return this.canvas.getBoundingClientRect(); }

  fitCoverWidth(ann: TextAnnotation): number {
    return this.fitTextWidth(ann.content, { ...ann, fontFamily: ann.fontFamily ?? "helvetica", fontName: ann.fontName });
  }

  refreshStyle(): void {
    this.activeTool = this.style.tool;
    this.applyPointerEvents(this.activeTool);
  }

  selectionLost(): void {
    this.redrawCommitted();
  }

  setTool(tool: ToolKind): void {
    if (tool !== this.activeTool) this.cancelDrawing();
    if (tool !== "select") {
      this.selected = null;
      this.dragging = false;
      this.resizeTo = null;
      this.dragTarget = null;
      this.redrawCommitted();
    }
    this.activeTool = tool;
    this.applyPointerEvents(tool);
    this.syncFoldButtons();
    if (tool === "text" || tool === "highlight") this.canvas.style.cursor = "text";
    else if (tool === "select")  this.canvas.style.cursor = "default";
    else if (tool !== "signature") this.canvas.style.cursor = "crosshair";
    else                         this.canvas.style.cursor = "";
  }

  private applyPointerEvents(tool: ToolKind): void {
    this.canvas.style.pointerEvents = DRAW_TOOLS.includes(tool) ? "auto" : "none";
    this.canvas.style.touchAction = (tool === "ink" || tool === "line" || tool === "arrow" || tool === "eraser") ? "none" : "";
  }

  private onPointerMeta = (e: PointerEvent): void => {
    if (e.pointerType === "pen") {
      this.isPen = true;
      this.lastPressure = e.pressure > 0 ? Math.min(1, Math.max(0.1, e.pressure)) : 0.5;
      if (e.type === "pointerdown") {
        this.barrelErasing = e.button === 5 || (e.buttons & 32) !== 0;
      }
    } else if (e.type === "pointerdown") {
      this.isPen = false;
      this.lastPressure = 0.5;
      this.barrelErasing = false;
    }
  };

  destroy(): void {
    this.untrack();
    this.noteEditor?.close(true);
    awaitingFoldButtons.delete(this);
    for (const { button } of this.foldButtons.values()) button.remove();
    this.foldButtons.clear();
    this.stopKeys();
  }

  hide(): void {
    this.cancelDrawing();
    this.selected = null;
    this.syncToPage(this.currentPage, 1, 841);
    this.shown = false;
    this.redrawCommitted();
  }

  toCanvas(pdfX: number, pdfY: number): [number, number] {
    if (this.viewport) {
      const r = this.viewport.convertToViewportPoint(pdfX, pdfY);
      return [r[0], r[1]];
    }
    const c = pdfToCanvas(pdfX, pdfY, this.scale, this.pageHeightPt);
    return [c.x, c.y];
  }

  private toPdf(canvasX: number, canvasY: number): [number, number] {
    if (this.viewport) {
      const r = this.viewport.convertToPdfPoint(canvasX, canvasY);
      return [r[0], r[1]];
    }
    const p = canvasToPdf(canvasX, canvasY, this.scale, this.pageHeightPt);
    return [p.x, p.y];
  }

  syncToPage(page: number, scale: number, pageHeightPt: number, viewport?: PdfViewport): void {
    const prevScale = this.scale;
    const samePage = this.shown && this.currentPage === page;
    this.shown        = true;
    this.currentPage  = page;
    this.scale        = scale;
    this.pageHeightPt = pageHeightPt;
    this.viewport         = viewport ?? null;
    this.rotation = viewport?.rotation ?? 0;
    if (this.selected && !this.committed.includes(this.selected)) this.selected = null;
    if (this.isDrawing) {
      if (samePage && prevScale > 0 && scale > 0) {
        const ratio = scale / prevScale;
        this.startX *= ratio;
        this.startY *= ratio;
        for (const p of this.inkPts) { p[0] *= ratio; p[1] *= ratio; }
      } else {
        this.cancelDrawing();
      }
    }
    this.dragging = false;
    this.resizeTo = null;
    this.dragTarget = null;

    this.redrawCommitted();
    this.applyPointerEvents(this.activeTool);
  }

  private drawCover(cover: TextCover): void {
    const c = this.boxOf(cover);
    this.ctx.fillStyle = rgbToCss(cover.color);
    this.ctx.fillRect(c.l, c.t, c.w, c.h);
  }

  redrawCommitted(): void {
    const dpr = window.devicePixelRatio || 1;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width / dpr, this.canvas.height / dpr);
    if (this.hctx && this.highlightCanvas) {
      this.hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.hctx.clearRect(0, 0, this.highlightCanvas.width / dpr, this.highlightCanvas.height / dpr);
      this.copyPageUnderHighlights(this.hctx, dpr);
    }
    for (const ann of this.committed) {
      if (ann === this.editingAnn) {
        if (ann.kind === "text" && ann.cover) this.drawCover(ann.cover);
        continue;
      }
      this.drawAnnotation(ann);
    }
    if (this.selected && this.selected.kind !== "note" && this.committed.includes(this.selected)) {
      this.drawSelectionBox(this.selected);
    }
    this.syncFoldButtons();
    this.syncNoteEditor();
    this.syncSelectionPill();
  }

  private copyPageUnderHighlights(ctx: CanvasRenderingContext2D, dpr: number): void {
    const rects = this.committed.flatMap((ann) =>
      ann.kind === "highlight" && (ann.style ?? "highlight") === "highlight" ? ann.rects : []);
    if (rects.length === 0) return;
    const page = this.container.querySelector<HTMLCanvasElement>(".page-canvas");
    if (!page?.width || !page.height) return;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const r of rects) {
      const b = rectBounds(r, this);
      const left = Math.max(0, Math.floor(b.left * dpr)), top = Math.max(0, Math.floor(b.top * dpr));
      const width = Math.min(page.width, Math.ceil(b.right * dpr)) - left;
      const height = Math.min(page.height, Math.ceil(b.bottom * dpr)) - top;
      if (width > 0 && height > 0) ctx.drawImage(page, left, top, width, height, left, top, width, height);
    }
    ctx.restore();
  }

  private drawSelectionBox(ann: Annotation): void {
    const box = selectionBox(ann, this);

    this.ctx.strokeStyle = ann.kind === "highlight" ? "#4f46e5" : SELECT;
    this.ctx.lineWidth   = 1.5;
    this.ctx.setLineDash(ann.kind === "highlight" ? [] : [5, 3]);
    this.ctx.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
    this.ctx.setLineDash([]);

    if (ann.kind === "redact" && ann.shape === "poly") {
      this.ctx.fillStyle = "#fff";
      this.ctx.strokeStyle = SELECT;
      this.ctx.lineWidth = 1.5;
      for (const [px, py] of outlineOf(ann)) {
        const [x, y] = this.toCanvas(px, py);
        this.ctx.beginPath();
        this.ctx.arc(x, y, HANDLE_R + 1, 0, Math.PI * 2);
        this.ctx.fill();
        this.ctx.stroke();
      }
    }

    this.ctx.fillStyle   = "#fff";
    this.ctx.strokeStyle = SELECT;
    this.ctx.lineWidth   = 1;
    for (const h of handlesFor(ann, this.rotation)) {
      const { x, y } = handlePosition(box, h);
      this.ctx.fillRect  (x - HANDLE_R, y - HANDLE_R, HANDLE_R * 2, HANDLE_R * 2);
      this.ctx.strokeRect(x - HANDLE_R, y - HANDLE_R, HANDLE_R * 2, HANDLE_R * 2);
    }
  }

  private syncSelectionPill(): void {
    if (this.pillAsked && this.pillAsked.ann !== this.selected) this.pillAsked = null;
    const ann = (this.selected?.kind === "note" ? this.pillAsked !== null : this.tools.floating)
      && this.selected && this.committed.includes(this.selected) && this.selected !== this.editingAnn
      && (this.activeTool === "select" || this.selected.kind === "highlight")
      ? this.selected
      : null;
    if (!ann) {
      this.pill?.remove();
      this.pill = null;
      this.pillFor = null;
      return;
    }

    const color = annotationColor(ann);
    const key = color ? rgbToHex(color).toLowerCase() : "";
    if (!this.pill || this.pillFor !== ann || !this.pillKey !== !key || this.pillLang !== pillLabelsVersion) {
      this.buildPill(ann, color);
      this.pillFor = ann;
      this.pillKey = key;
      this.pillLang = pillLabelsVersion;
    } else if (this.pillKey !== key) {
      this.paintPill(key);
      this.pillKey = key;
    }
    this.placePill(ann);
  }

  private buildPill(ann: Annotation, color: RgbColor | null): void {
    if (!this.pill) {
      const pop = document.createElement("div");
      pop.className = "sel-pill";
      pop.setAttribute("role", "toolbar");
      for (const type of ["mousedown", "mouseup", "click", "dblclick", "contextmenu"] as const) {
        pop.addEventListener(type, (ev) => { ev.stopPropagation(); if (type === "contextmenu") ev.preventDefault(); });
      }
      for (const type of ["pointerup", "pointercancel", "change", "keyup"] as const) {
        pop.addEventListener(type, () => { this.recoloring = false; });
      }
      this.pill = pop;
      this.container.appendChild(pop);
    }
    const pop = this.pill;
    const wasOpen = this.pillFor === ann && pop.classList.contains("swatches-open");
    pop.replaceChildren();
    pop.classList.toggle("swatches-open", wasOpen);
    this.paintPill = () => {};
    this.recoloring = false;

    const button = (cls: string, icon: string, label: string, run: (btn: HTMLButtonElement) => void): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `sel-pill-btn ${cls}`;
      btn.title = label;
      btn.setAttribute("aria-label", label);
      btn.innerHTML = icon;
      btn.addEventListener("click", () => run(btn));
      return btn;
    };

    const presets = palettes[ann.kind];
    if (color && presets) {
      const colorBtn = document.createElement("button");
      colorBtn.type = "button";
      colorBtn.className = "sel-pill-color";
      colorBtn.title = pillLabels.color;
      colorBtn.setAttribute("aria-label", pillLabels.color);
      const dot = document.createElement("span");
      dot.className = "sel-pill-dot";
      const chev = document.createElement("span");
      chev.className = "sel-pill-chev";
      chev.innerHTML = ICON_CHEVRON_DOWN;
      colorBtn.append(dot, chev);
      colorBtn.addEventListener("click", () => {
        if (!pop.classList.toggle("swatches-open")) showPicker(false);
        this.placePill(ann);
      });

      const swatches = document.createElement("div");
      swatches.className = "sel-pill-swatches";
      const presetButtons = new Map<string, HTMLButtonElement>();
      for (const [hex, name] of presets) {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "sel-pill-swatch";
        sw.style.background = hex;
        sw.title = pillLabels.colorName(name);
        sw.setAttribute("aria-label", sw.title);
        sw.addEventListener("click", () => { showPicker(false); this.recolor(ann, hexToRgb(hex)); });
        presetButtons.set(hex.toLowerCase(), sw);
        swatches.appendChild(sw);
      }

      const picker = new HsvPicker(
        (c) => {
          const sameEdit = this.recoloring;
          this.recoloring = true;
          this.recolor(ann, c, sameEdit);
        },
        async (dropper) => {
          const hex = await pickScreenColor(dropper);
          if (hex && this.pillFor === ann) this.recolor(ann, hexToRgb(hex));
        },
      );
      picker.setLabel(pillLabels.customColor, pillLabels.eyedropper);
      picker.el.className = "color-picker-pop";
      picker.el.hidden = true;
      const custom = document.createElement("button");
      custom.type = "button";
      custom.className = "sel-pill-swatch custom";
      custom.title = pillLabels.customColor;
      custom.setAttribute("aria-label", custom.title);
      custom.setAttribute("aria-expanded", "false");
      const showPicker = (show: boolean): void => {
        picker.el.hidden = !show;
        custom.setAttribute("aria-expanded", String(show));
        if (show) picker.setHex(this.pillKey);
      };
      custom.addEventListener("click", () => showPicker(!!picker.el.hidden));
      swatches.appendChild(custom);

      this.paintPill = (hex) => {
        dot.style.background = hex;
        for (const [preset, sw] of presetButtons) sw.classList.toggle("active", preset === hex);
        const isCustom = !presetButtons.has(hex);
        custom.classList.toggle("active", isCustom);
        custom.style.setProperty("--custom", isCustom ? hex : "transparent");
        if (!this.recoloring && !picker.dragging) picker.setHex(hex);
      };
      this.paintPill(rgbToHex(color).toLowerCase());
      if (ann.kind === "note") {
        pop.classList.add("swatches-open");
        pop.append(swatches, this.pillSeparator(), picker.el);
      } else {
        pop.append(colorBtn, swatches, picker.el);
      }
    }

    if (ann.kind === "highlight") {
      pop.append(button("sel-pill-copy", ICON_COPY, pillLabels.copyText, (btn) => void this.copyHighlight(ann, btn)));
    } else if (copyable(ann)) {
      pop.append(button("sel-pill-copy", ICON_COPY, pillLabels.duplicate, () => {
        this.placeCopy(structuredClone(ann), 1);
      }));
    }

    if (pop.childElementCount > 0) pop.append(this.pillSeparator());
    pop.append(button("sel-pill-del", ICON_TRASH, pillLabels.delete, () => this.removeSelected()));
  }

  private pillSeparator(): HTMLElement {
    const sep = document.createElement("span");
    sep.className = "sel-pill-sep";
    return sep;
  }

  private placePill(ann: Annotation): void {
    const pop = this.pill;
    if (!pop) return;
    const asked = this.pillAsked;
    const b = asked ? { left: asked.x, right: asked.x + (pop.offsetWidth || 128), top: asked.y, bottom: asked.y } : boundsOf(ann, this);
    const pageW = this.canvas.clientWidth || (this.canvas.width / (window.devicePixelRatio || 1));
    const pageH = this.canvas.clientHeight || (this.canvas.height / (window.devicePixelRatio || 1));
    const pad = asked ? 0 : selectionPad(ann);
    const pillW = pop.offsetWidth || 128;
    const below = b.bottom + pad + 6;
    const top = below + 36 <= pageH ? below : Math.max(4, b.top - pad - 6 - 36);
    const right = Math.max(4, Math.min(pageW - pillW - 4, pageW - b.right - pad));
    pop.style.top = `${Math.round(top)}px`;
    pop.style.right = `${Math.round(right)}px`;
    const under = pageH - top - 36;
    pop.classList.toggle("picker-up", under < PICKER_H && top > under);
  }

  private recolor(ann: Annotation, color: RgbColor, sameEdit = false): void {
    if (ann.kind === "highlight") {
      this.style.highlightColor = { ...color };
      if (!sameEdit) this.session.beginEdit(ann);
      ann.color = { ...color };
      this.redrawCommitted();
      this.session.edited();
      this.tools.refreshSelection(ann);
      return;
    }
    if (!("color" in ann)) return;
    if (!sameEdit) this.session.beginEdit(ann);
    ann.color = { ...color };
    this.redrawCommitted();
    this.session.edited();
    this.tools.refreshSelection(ann);
  }

  private removeSelected(): void {
    const removed = this.selected;
    if (!removed) return;
    this.selected = null;
    this.session.remove(removed);
    this.redrawCommitted();
  }

  highlightText(ann: HighlightAnnotation): string {
    const layer = this.container.querySelector<HTMLElement>(".page-text-layer");
    if (!layer) return "";
    const origin = this.canvas.getBoundingClientRect();
    const boxes: Box[] = ann.rects.map((r) => {
      const [x1, y1] = this.toCanvas(r.x, r.y + r.height);
      const [x2, y2] = this.toCanvas(r.x + r.width, r.y);
      return {
        left: origin.left + Math.min(x1, x2),
        right: origin.left + Math.max(x1, x2),
        top: origin.top + Math.min(y1, y2),
        bottom: origin.top + Math.max(y1, y2),
      };
    });
    return textUnder(layer, boxes);
  }

  async copyWords(ann: HighlightAnnotation): Promise<boolean> {
    const selected = window.getSelection()?.toString() ?? "";
    const text = selected || this.highlightText(ann);
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }

  private async copyHighlight(ann: HighlightAnnotation, btn: HTMLButtonElement): Promise<void> {
    if (!await this.copyWords(ann)) return;
    btn.innerHTML = ICON_CHECK;
    btn.classList.add("done");
    setTimeout(() => {
      btn.innerHTML = ICON_COPY;
      btn.classList.remove("done");
    }, 1200);
  }

  textLineCount(ann: TextAnnotation): number {
    const { scale } = this;
    const saved = this.ctx.font;
    this.ctx.font = `${ann.italic ? "italic" : "normal"} ${ann.bold ? "bold" : "300"} ${ann.fontSize * scale}px ${fontCss(ann.fontFamily, ann.fontName)}`;
    const count = wrapLines(this.ctx, ann.content, ann.width * scale).length;
    this.ctx.font = saved;
    return count;
  }

  private drawAnnotation(ann: Annotation): void {
    if (this.erasedDuringDrag.has(ann)) return;
    const ctx = this.ctx;
    ctx.save();
    if ((ann.kind === "rect" || ann.kind === "circle" || ann.kind === "ink") && ann.opacity != null) {
      ctx.globalAlpha = Math.max(0, Math.min(1, ann.opacity));
    }
    this.drawAnnotationBody(ann);
    ctx.restore();
  }

  private drawAnnotationBody(ann: Annotation): void {
    const ctx = this.ctx;
    const { scale } = this;
    const drawing = isDrawn(ann) ? drawingOf(ann) : null;
    if (drawing && isDrawn(ann)) {
      this.drawStrokes(ann, drawing);
      return;
    }

    if (ann.kind === "rect") {
      const [x1, y1] = this.toCanvas(ann.x, ann.y + ann.height);
      const [x2, y2] = this.toCanvas(ann.x + ann.width, ann.y);
      const l = Math.min(x1, x2), t = Math.min(y1, y2), w = Math.abs(x2 - x1), h = Math.abs(y2 - y1);
      if (ann.fillColor) { ctx.fillStyle = rgbToCss(ann.fillColor); ctx.fillRect(l, t, w, h); }
      if (ann.strokeWidth > 0) {
        ctx.strokeStyle = rgbToCss(ann.color);
        ctx.lineWidth   = ann.strokeWidth * scale;
        ctx.strokeRect(l, t, w, h);
      }

    } else if (ann.kind === "circle") {
      const [x1, y1] = this.toCanvas(ann.x, ann.y + ann.height);
      const [x2, y2] = this.toCanvas(ann.x + ann.width, ann.y);
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
      if (ann.fillColor) { ctx.fillStyle = rgbToCss(ann.fillColor); ctx.fill(); }
      if (ann.strokeWidth > 0) {
        ctx.strokeStyle = rgbToCss(ann.color);
        ctx.lineWidth   = ann.strokeWidth * scale;
        ctx.stroke();
      }

    } else if (ann.kind === "ink") {
      this.strokeInk(ann.points.map(([u, v]) => this.toCanvas(ann.x + u * ann.width, ann.y + v * ann.height)),
        ann.color, ann.strokeWidth, ann.fillColor ?? null, ann.pressures, !!ann.calligraphy);

    } else if (ann.kind === "highlight") {
      if (ann.style === "underline" || ann.style === "strikeout") {
        ctx.save();
        ctx.globalAlpha = ann.opacity;
        ctx.strokeStyle = rgbToCss(ann.color);
        ctx.lineCap = "round";
        for (const r of ann.rects) {
          const [x1, y1] = this.toCanvas(r.x, r.y + r.height);
          const [x2, y2] = this.toCanvas(r.x + r.width, r.y);
          const l = Math.min(x1, x2), right = Math.max(x1, x2);
          const t = Math.min(y1, y2), bottom = Math.max(y1, y2);
          const h = bottom - t;
          const ly = ann.style === "underline" ? bottom - Math.max(1, h * 0.12) : t + h * 0.52;
          ctx.lineWidth = Math.max(1.25, Math.min(3 * scale, h * 0.1));
          ctx.beginPath();
          ctx.moveTo(l, ly);
          ctx.lineTo(right, ly);
          ctx.stroke();
        }
        ctx.restore();
      } else {
        const hc = this.hctx ?? ctx;
        hc.save();
        hc.globalAlpha = ann.opacity;
        hc.globalCompositeOperation = "multiply";
        hc.fillStyle = rgbToCss(ann.color);
        for (const r of ann.rects) {
          const [x1, y1] = this.toCanvas(r.x, r.y + r.height);
          const [x2, y2] = this.toCanvas(r.x + r.width, r.y);
          hc.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        }
        hc.restore();
      }

    } else if (ann.kind === "note") {
      this.drawNote(ann);

    } else if (ann.kind === "text") {
      if (ann.cover) this.drawCover(ann.cover);
      const [x, y] = this.toCanvas(ann.x, ann.y);
      const rotRad = (this.rotation * Math.PI) / 180;
      ctx.save();
      ctx.translate(x, y);
      if (rotRad !== 0) ctx.rotate(rotRad);
      ctx.font      = `${ann.italic ? "italic" : "normal"} ${ann.bold ? "bold" : "300"} ${ann.fontSize * scale}px ${fontCss(ann.fontFamily, ann.fontName)}`;
      const lineH   = ann.fontSize * scale * 1.2;
      const maxW    = ann.width * scale;
      const lines   = wrapLines(ctx, ann.content, maxW);
      if (ann.backgroundColor) {
        const fs = ann.fontSize * scale;
        const top = -(fs * 0.95 + 2 * scale);
        const bottom = (lines.length - 1) * lineH + fs * 0.3 + 2 * scale;
        ctx.fillStyle = rgbToCss(ann.backgroundColor);
        ctx.fillRect(-3 * scale, top, maxW + 6 * scale, bottom - top);
      }
      ctx.fillStyle = rgbToCss(ann.color);
      ctx.textAlign = ann.alignment as CanvasTextAlign;
      const tx      = ann.alignment === "left" ? 0 : ann.alignment === "right" ? maxW : maxW / 2;
      lines.forEach((line, i) => {
        const ly = i * lineH;
        ctx.fillText(line, tx, ly);
        for (const above of [...(ann.underline ? [-0.12] : []), ...(ann.strikethrough ? [0.3] : [])]) {
          const w      = ctx.measureText(line).width;
          const ruleY  = ly - ann.fontSize * scale * above;
          const startX = ann.alignment === "left" ? 0 : ann.alignment === "right" ? tx - w : tx - w / 2;
          ctx.strokeStyle = rgbToCss(ann.color);
          ctx.lineWidth   = Math.max(1, ann.fontSize * scale * 0.05);
          ctx.beginPath();
          ctx.moveTo(startX, ruleY);
          ctx.lineTo(startX + w, ruleY);
          ctx.stroke();
        }
      });
      ctx.restore();

    } else if (ann.kind === "redact") {
      this.redactPath(ann);
      ctx.fillStyle = "#000";
      ctx.fill();
      ctx.strokeStyle = "#000";
      ctx.lineWidth   = 1.5;
      ctx.stroke();

    } else if (ann.kind === "signature" || ann.kind === "image") {
      this.drawPicture(ann);

    } else if (ann.kind === "stamp") {
      this.drawStamp(ann);
    }
  }

  private redactPath(ann: RedactAnnotation): void {
    const ctx = this.ctx;
    const b = this.boxOf(ann);
    ctx.beginPath();
    if (ann.shape === "ellipse") {
      ctx.ellipse(b.l + b.w / 2, b.t + b.h / 2, b.w / 2, b.h / 2, 0, 0, Math.PI * 2);
    } else if ((ann.shape === "lasso" || ann.shape === "poly") && ann.points && ann.points.length > 2) {
      outlineOf(ann).forEach(([px, py], i) => {
        const [x, y] = this.toCanvas(px, py);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
    } else {
      ctx.rect(b.l, b.t, b.w, b.h);
    }
  }

  private drawPicture(ann: SignatureAnnotation | ImageAnnotation): void {
    if (ann.kind === "signature" && ann.vector && ann.vector.w > 0 && ann.vector.h > 0) {
      const v = ann.vector;
      const [x, y] = this.toCanvas(ann.x, ann.y + ann.height);
      const rotRad = (this.rotation * Math.PI) / 180;
      this.ctx.save();
      this.ctx.translate(x, y);
      if (rotRad !== 0) this.ctx.rotate(rotRad);
      this.ctx.scale((ann.width * this.scale) / v.w, (ann.height * this.scale) / v.h);
      drawVector(this.ctx, v, ann.color);
      this.ctx.restore();
      return;
    }
    let img = pictures.get(ann.imageData);
    if (!img) {
      img = new Image();
      img.onload = () => this.redrawCommitted();
      img.src = pictureSrc(ann.imageData);
      pictures.set(ann.imageData, img);
    }
    if (!img.complete || img.naturalWidth === 0) return;
    const [x, y] = this.toCanvas(ann.x, ann.y + ann.height);
    const rotRad = (this.rotation * Math.PI) / 180;
    this.ctx.save();
    this.ctx.translate(x, y);
    if (rotRad !== 0) this.ctx.rotate(rotRad);
    this.ctx.drawImage(img, 0, 0, ann.width * this.scale, ann.height * this.scale);
    this.ctx.restore();
  }

  private drawStamp(ann: StampAnnotation): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = rgbToCss(ann.color);
    ctx.beginPath();
    for (const outline of STAMP_OUTLINES[ann.mark]) {
      outline.forEach(([u, v], i) => {
        const [x, y] = this.toCanvas(ann.x + u * ann.width, ann.y + v * ann.height);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }

  private drawStrokes(ann: DrawnAnnotation, drawing: Drawn[]): void {
    const top = ann.y + ann.height;
    const [ox, oy] = this.toCanvas(ann.x, top);
    const [rx, ry] = this.toCanvas(ann.x + 1, top);
    const [dx, dy] = this.toCanvas(ann.x, top - 1);
    const place = (ctx: CanvasRenderingContext2D): void => ctx.transform(rx - ox, ry - oy, dx - ox, dy - oy, ox, oy);
    const ctx = this.ctx;
    const shared = ctx.globalAlpha;
    if (shared >= 1 || (drawing.length === 1 && !(drawing[0].fill && drawing[0].stroke))) {
      ctx.save();
      place(ctx);
      paintStrokes(ctx, drawing, shared);
      ctx.restore();
      return;
    }
    const layer = document.createElement("canvas");
    layer.width = this.canvas.width;
    layer.height = this.canvas.height;
    const on = layer.getContext("2d");
    if (!on) return;
    on.setTransform(ctx.getTransform());
    place(on);
    paintStrokes(on, drawing, 1);
    ctx.save();
    ctx.resetTransform();
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  }

  private strokeInk(
    pts: [number, number][],
    color: RgbColor,
    strokeWidth: number,
    fill: RgbColor | null,
    pressures?: number[],
    calligraphy = false,
  ): void {
    if (pts.length < 2) return;
    const ctx = this.ctx;
    const lw = Math.max(0.5, strokeWidth * this.scale);
    if (calligraphy || (pressures && pressures.length === pts.length)) {
      const poly = buildRibbonPolygon(pts, lw, pressures, calligraphy);
      if (poly.length >= 3) {
        ctx.save();
        ctx.fillStyle = rgbToCss(color);
        ctx.beginPath();
        ctx.moveTo(poly[0][0], poly[0][1]);
        for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        return;
      }
    }
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = lw;
    ctx.strokeStyle = rgbToCss(color);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = rgbToCss(fill);
      ctx.fill();
    }
    if (strokeWidth > 0) ctx.stroke();
    ctx.restore();
  }

  private boxOf(rect: { x: number; y: number; width: number; height: number }): { l: number; t: number; w: number; h: number } {
    const b = rectBounds(rect, this);
    return { l: b.left, t: b.top, w: b.right - b.left, h: b.bottom - b.top };
  }

  private drawNote(ann: NoteAnnotation): void {
    const { ctx, scale } = this;
    const [x, y] = this.toCanvas(ann.x, ann.y + ann.height);
    ctx.save();
    ctx.translate(x, y);
    if (this.rotation) ctx.rotate((this.rotation * Math.PI) / 180);
    const textHeight = paintNote(ctx, ann, {
      scale,
      open: this.unfolding.get(ann) ?? (ann.folded ? 0 : 1),
      lifted: ann === this.selected,
      scroll: noteScroll.get(ann) ?? 0,
      hides: this.noteEditor?.ann === ann ? this.noteEditor.part : null,
      placeholder: pillLabels.noteTitle,
    });
    if (textHeight) noteTextHeight.set(ann, textHeight);
    ctx.restore();
  }

  private toggleFold(ann: NoteAnnotation): void {
    this.selected = ann;
    this.session.beginEdit(ann);
    if (ann.folded) {
      delete ann.folded;
      this.keepInside(ann);
    } else {
      ann.folded = true;
    }
    this.session.edited();
    this.animateFold(ann);
    this.tools.refreshSelection(ann);
  }

  private animateFold(ann: NoteAnnotation): void {
    const from = this.unfolding.get(ann) ?? (ann.folded ? 1 : 0);
    const to = ann.folded ? 0 : 1;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      this.redrawCommitted();
      return;
    }
    const start = performance.now();
    const run = {};
    this.foldRuns.set(ann, run);
    const step = (): void => {
      if (this.foldRuns.get(ann) !== run) return;
      const t = Math.min(1, (performance.now() - start) / FOLD_MS);
      if (t < 1) {
        this.unfolding.set(ann, from + (to - from) * (1 - (1 - t) ** 3));
        requestAnimationFrame(step);
      } else {
        this.unfolding.delete(ann);
      }
      this.redrawCommitted();
    };
    step();
  }

  private placeBox(el: HTMLElement, ann: NoteAnnotation, rect: NoteRect): void {
    const [x, y] = this.toCanvas(rect.x, rect.y + rect.height);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${rect.width * this.scale}px`;
    el.style.height = `${rect.height * this.scale}px`;
    el.style.transform = this.rotation ? `rotate(${this.rotation}deg)` : "";
  }

  private syncFoldButtons(): void {
    if (this.foldButtons.size === 0 && !this.committed.some((ann) => ann.kind === "note")) return;
    if (awaitingFoldButtons.size === 0) requestAnimationFrame(placeFoldButtons);
    awaitingFoldButtons.add(this);
  }

  foldButtonChanges(): (() => void)[] {
    const changes: (() => void)[] = [];
    const notes = new Set(this.committed.filter((ann): ann is NoteAnnotation => ann.kind === "note"));
    for (const [ann, { button }] of this.foldButtons) {
      if (notes.has(ann)) continue;
      this.foldButtons.delete(ann);
      changes.push(() => button.remove());
    }
    for (const ann of notes) {
      const rect = foldRect(ann);
      const middle = this.toCanvas(rect.x + rect.width / 2, rect.y + rect.height / 2);
      const covered = annotationAt(this.committed, ...middle, this) !== ann;
      const clickable = this.activeTool === "select";
      const title = ann.folded ? pillLabels.noteUnfold : pillLabels.noteFold;
      const heading = noteHeading(ann);
      const shown = JSON.stringify([middle, this.scale, this.rotation, covered, clickable, title, heading]);
      if (shown === this.foldButtons.get(ann)?.shown) continue;
      changes.push(() => {
        const entry = this.foldButtons.get(ann) ?? this.addFoldButton(ann);
        entry.shown = shown;
        const { button } = entry;
        this.placeBox(button, ann, rect);
        button.hidden = covered;
        button.style.pointerEvents = clickable ? "auto" : "none";
        button.title = title;
        button.setAttribute("aria-label", heading ? `${title}: ${heading}` : title);
        button.setAttribute("aria-expanded", String(!ann.folded));
      });
    }
    return changes;
  }

  private addFoldButton(ann: NoteAnnotation): { button: HTMLButtonElement; shown: string } {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "note-fold";
    button.addEventListener("click", () => this.toggleFold(ann));
    this.container.append(button);
    const entry = { button, shown: "" };
    this.foldButtons.set(ann, entry);
    return entry;
  }

  private notePart(ann: NoteAnnotation, canvasX: number, canvasY: number): NotePart {
    return notePartAt(ann, ...this.toPdf(canvasX, canvasY));
  }

  private drawLivePreview(curX: number, curY: number): void {
    this.redrawCommitted();
    const ctx = this.ctx;
    if (this.activeTool === "ink" || this.activeTool === "line" || this.activeTool === "arrow") {
      const ann = this.makeInk(this.strokeTo(curX, curY), this.isPen ? [...this.inkPressures, this.lastPressure] : undefined);
      if (ann) this.drawAnnotation({ ...ann, fillColor: null });
      return;
    }
    const x0 = Math.min(this.startX, curX);
    const y0 = Math.min(this.startY, curY);
    const w  = Math.abs(curX - this.startX);
    const h  = Math.abs(curY - this.startY);
    if ((this.activeTool === "rect" || this.activeTool === "circle") && this.style.look !== "clean" && w >= 4 && h >= 4) {
      this.drawAnnotation(this.makeShape(this.activeTool, x0, y0, w, h));
      return;
    }
    ctx.strokeStyle = rgbToCss(this.style.shapeColor);
    ctx.lineWidth   = Math.max(1, this.style.strokeWidth * this.scale);
    ctx.setLineDash([4, 3]);
    if (this.style.fillColor && (this.activeTool === "rect" || this.activeTool === "circle")) {
      ctx.fillStyle = rgbToCss(this.style.fillColor);
      ctx.globalAlpha = 0.6;
      if (this.activeTool === "rect") ctx.fillRect(x0, y0, w, h);
      else { ctx.beginPath(); ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2); ctx.fill(); }
      ctx.globalAlpha = 1;
    }
    if (this.activeTool === "rect") {
      ctx.strokeRect(x0, y0, w, h);
    } else if (this.activeTool === "note") {
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = rgbToCss(this.style.noteColor);
      ctx.fillRect(x0, y0, w, h);
      ctx.globalAlpha = 1;
    } else if (this.activeTool === "redact") {
      ctx.beginPath();
      if (this.lassoing) {
        this.inkPts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.closePath();
      } else if (this.style.redactShape === "ellipse") {
        ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      } else {
        ctx.rect(x0, y0, w, h);
      }
      ctx.fillStyle = "rgba(0, 0, 0, 0.6)";
      ctx.fill();
      ctx.strokeStyle = "#000";
      ctx.lineWidth   = 1.5;
      ctx.stroke();
    } else if (this.activeTool === "circle") {
      ctx.beginPath();
      ctx.ellipse(x0 + w / 2, y0 + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else if (this.activeTool === "text") {
      ctx.strokeStyle = "#aaaaaa";
      ctx.lineWidth   = 1;
      const lineH = this.style.fontSize * this.scale * 1.4;
      ctx.strokeRect(x0, y0, w, lineH);
    }
    ctx.setLineDash([]);
  }

  private onContainerMouseMove = (e: MouseEvent): void => {
    if (this.activeTool !== "select") return;
    if (this.dragging || this.resizeTo) return;

    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    const hitAnn = annotationAt(this.committed, cx, cy, this);
    const hitH   = this.selected ? handleAt(this.selected, cx, cy, this) : null;
    const hitV   = this.selected ? vertexAt(this.selected, cx, cy, this) : null;
    const over   = hitAnn !== null || hitH !== null || hitV !== null;

    this.canvas.style.pointerEvents = over ? "auto" : "none";
    this.canvas.style.cursor = hitV !== null ? "move" : over
      ? (hitH ? HANDLE_CURSORS[hitH] : this.restingCursor(hitAnn, cx, cy))
      : "default";
  };

  private restingCursor(ann: Annotation | null, canvasX: number, canvasY: number): string {
    return ann?.kind === "note" && this.notePart(ann, canvasX, canvasY) === "body" ? "text" : "grab";
  }

  private onContainerMouseDown = (e: MouseEvent): void => {
    if ((e.target as HTMLElement | null)?.closest(".sel-pill")) return;
    this.containerDownPos = { x: e.clientX, y: e.clientY };
    this.closePill();
    if (this.activeTool !== "select") return;
    if (this.dragging || this.resizeTo) return;
    if (!this.selected) return;

    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;

    const hitAnn = annotationAt(this.committed, cx, cy, this);
    const hitHl  = highlightAt(this.committed, cx, cy, this);
    const hitH   = handleAt(this.selected, cx, cy, this);
    if (!hitAnn && !hitHl && !hitH && vertexAt(this.selected, cx, cy, this) === null) {
      this.selected = null;
      this.redrawCommitted();
    }
  };

  private onContainerMouseUp = (e: MouseEvent): void => {
    const down = this.containerDownPos;
    this.containerDownPos = null;
    if ((e.target as HTMLElement | null)?.closest(".sel-pill")) return;
    if (this.activeTool !== "select" && this.activeTool !== "highlight") return;
    if (this.dragging || this.resizeTo || this.isDrawing) return;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    if (annotationAt(this.committed, cx, cy, this)) return;
    const hitHl = highlightAt(this.committed, cx, cy, this);
    if (hitHl) {
      this.select(hitHl);
    } else if (this.selected?.kind === "highlight") {
      this.selected = null;
      this.redrawCommitted();
    }
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (this.activeTool === "signature") return;

    if (this.activeTool === "select") {
      if (this.selected?.kind === "redact") {
        const v = vertexAt(this.selected, e.offsetX, e.offsetY, this);
        if (v !== null) {
          this.changeNotified = false;
          this.vertexDrag = { ann: this.selected, index: v, pts: outlineOf(this.selected) };
          this.track();
          return;
        }
      }
      if (this.selected) {
        const h = handleAt(this.selected, e.offsetX, e.offsetY, this);
        if (h) {
          this.changeNotified = false;
          this.dragTarget = this.selected;
          this.resizeTo = resizer(this.selected, h, this.rotation);
          this.canvas.style.cursor = HANDLE_CURSORS[h];
          this.track();
          return;
        }
      }
      const hit = annotationAt(this.committed, e.offsetX, e.offsetY, this);
      this.selected = hit;
      if (hit && e.button === 0) {
        this.changeNotified = false;
        const bounds = boundsOf(hit, this);
        this.dragging    = true;
        this.dragTarget  = hit;
        this.dragOrigX   = hit.x;
        this.dragOrigY   = hit.y;
        this.dragBaseX   = hit.x;
        this.dragBaseY   = hit.y;
        this.dragOffsetX = e.offsetX - bounds.left;
        this.dragOffsetY = e.offsetY - bounds.top;
        [this.dragStartPdfX, this.dragStartPdfY] = this.toPdf(e.offsetX, e.offsetY);
        this.canvas.style.cursor = "grabbing";
        this.track();
      }
      this.redrawCommitted();
      return;
    }

    if (e.button !== 0) return;

    if (this.activeTool === "text") {
      e.preventDefault();
      this.isDrawing = true;
      this.startX = e.offsetX;
      this.startY = e.offsetY;
      this.track();
      return;
    }

    if (this.activeTool === "eraser" || this.barrelErasing) {
      this.erasedDuringDrag.clear();
      this.lastErasePt = [e.offsetX, e.offsetY];
      this.isDrawing = true;
      this.startX = e.offsetX;
      this.startY = e.offsetY;
      this.eraseAlong(e.offsetX, e.offsetY);
      this.track();
      return;
    }

    if (this.activeTool === "ink" || this.activeTool === "arrow" || this.lassoing) {
      this.inkPts = [[e.offsetX, e.offsetY]];
      this.inkPressures = this.activeTool === "ink" ? [this.lastPressure] : [];
    }
    this.isDrawing = true;
    this.startX = e.offsetX;
    this.startY = e.offsetY;
    this.track();
  };

  private onMouseMove = (e: MouseEvent): void => {
    if (this.tracking) return;
    if (this.activeTool === "select") {
      if (this.selected) {
        const h = handleAt(this.selected, e.offsetX, e.offsetY, this);
        if (h) { this.canvas.style.cursor = HANDLE_CURSORS[h]; return; }
      }
      const over = annotationAt(this.committed, e.offsetX, e.offsetY, this);
      if (over) {
        this.canvas.style.cursor = this.restingCursor(over, e.offsetX, e.offsetY);
      } else {
        const override = this.onHoverCursor?.(e.offsetX, e.offsetY);
        this.canvas.style.cursor = override || "default";
      }
      return;
    }

    if (!this.isDrawing) return;
    this.updateDrawing(e.offsetX, e.offsetY);
  };

  private eraseAlong(x: number, y: number): void {
    const [ax, ay] = this.lastErasePt ?? [x, y];
    this.lastErasePt = [x, y];
    let hit = false;
    for (const ann of this.committed) {
      if (ann.kind !== "ink" || this.erasedDuringDrag.has(ann)) continue;
      const canvasPts = ann.points.map(([u, v]) => this.toCanvas(ann.x + u * ann.width, ann.y + v * ann.height));
      const radius = Math.max(8, (ann.strokeWidth * 0.5 + 6) * this.scale);
      if (strokeHitSegment(canvasPts, ax, ay, x, y, radius)) {
        this.erasedDuringDrag.add(ann);
        hit = true;
      }
    }
    if (hit) this.redrawCommitted();
  }

  private updateDrawing(x: number, y: number): void {
    if (this.activeTool === "eraser" || this.barrelErasing) {
      this.eraseAlong(x, y);
      return;
    }
    if (this.activeTool === "ink" || this.activeTool === "arrow" || this.lassoing) {
      const last = this.inkPts[this.inkPts.length - 1];
      if (!last || Math.hypot(x - last[0], y - last[1]) >= 1.5) {
        this.inkPts.push([x, y]);
        if (this.activeTool === "ink") this.inkPressures.push(this.lastPressure);
      }
    }
    this.drawLivePreview(x, y);
  }

  private onMouseUp = (e: MouseEvent): void => {
    if (this.activeTool === "select") return;
    if (!this.isDrawing) return;
    this.finishDrawing(e.offsetX, e.offsetY);
  };

  private finishDrawing(endX: number, endY: number): void {
    this.untrack();
    this.isDrawing = false;

    if (this.activeTool === "eraser" || this.barrelErasing) {
      this.eraseAlong(endX, endY);
      const removed = [...this.erasedDuringDrag];
      this.erasedDuringDrag.clear();
      this.lastErasePt = null;
      this.barrelErasing = false;
      if (removed.length > 0) {
        this.session.change(() => {
          for (const ann of removed) this.session.remove(ann);
        });
      }
      this.redrawCommitted();
      return;
    }

    if (!this.lassoing && Math.hypot(endX - this.startX, endY - this.startY) < 4 && this.events.hasPickListeners) {
      const hit = annotationAt(this.committed, this.startX, this.startY, this);
      if (hit) {
        this.inkPts = [];
        this.redrawCommitted();
        this.events.picked(hit, this);
        return;
      }
    }

    if (this.activeTool === "ink" || this.activeTool === "line" || this.activeTool === "arrow") {
      const ann = this.makeInk(this.strokeTo(endX, endY), this.isPen ? [...this.inkPressures, this.lastPressure] : undefined);
      this.inkPts = [];
      this.inkPressures = [];
      if (ann) this.session.add(ann);
      this.redrawCommitted();
      return;
    }

    if (this.activeTool === "stamp" && this.style.stampImage) {
      const { data, ratio } = this.style.stampImage;
      const side = (this.style.stampSize * 72) / 25.4;
      const [w, h] = ratio > 1 ? [side / ratio, side] : [side, side * ratio];
      this.placeImage(this.startX, this.startY, data, w, h);
      return;
    }

    if (this.activeTool === "stamp") {
      const [px, py] = this.toPdf(this.startX, this.startY);
      const side = (this.style.markSize * 72) / 25.4;
      const ann: StampAnnotation = {
        kind: "stamp", page: this.currentPage,
        x: px - side / 2, y: py - side / 2, width: side, height: side,
        mark: this.style.stampMark, color: { ...this.style.stampColor },
      };
      this.addInside(ann);
      this.redrawCommitted();
      return;
    }

    if (this.lassoing) {
      const pts: [number, number][] = [...this.inkPts, [endX, endY]];
      this.inkPts = [];
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      if (pts.length > 2 && Math.max(...xs) - Math.min(...xs) >= 4 && Math.max(...ys) - Math.min(...ys) >= 4) {
        const ann: RedactAnnotation = { kind: "redact", page: this.currentPage, x: 0, y: 0, width: 1, height: 1, shape: "lasso" };
        setOutline(ann, pts.map(([cx, cy]) => this.toPdf(cx, cy) as [number, number]));
        this.session.add(ann);
      }
      this.redrawCommitted();
      return;
    }

    if (this.activeTool === "note") {
      this.redrawCommitted();
      const dragged = Math.abs(endX - this.startX) >= 12 && Math.abs(endY - this.startY) >= 12;
      const [ax, ay] = this.toPdf(this.startX, this.startY);
      const [bx, by] = dragged ? this.toPdf(endX, endY) : [ax + NOTE_W, ay - NOTE_H];
      const width = Math.max(NOTE_MIN_W, Math.abs(bx - ax)), height = Math.max(NOTE_MIN_H, Math.abs(by - ay));
      const ann: NoteAnnotation = {
        kind: "note", page: this.currentPage,
        x: Math.min(ax, bx), y: Math.max(ay, by) - height, width, height,
        content: "", color: { ...this.style.noteColor },
      };
      setNoteLook(ann, this.style.noteText);
      this.addInside(ann);
      this.editNote(ann, "body");
      return;
    }

    const x0 = Math.min(this.startX, endX);
    const y0 = Math.min(this.startY, endY);
    const w  = Math.abs(endX - this.startX);
    const h  = Math.abs(endY - this.startY);
    if (this.activeTool === "text") {
      this.redrawCommitted();
      const isDrag = w >= 8;
      if (isDrag) {
        this.openTextInput(x0, y0, w);
      } else {
        this.openTextInput(
          this.startX,
          this.startY - this.style.fontSize * this.scale,
          0
        );
      }
      return;
    }

    if (w < 4 || h < 4) { this.redrawCommitted(); return; }

    if (this.activeTool === "rect" || this.activeTool === "circle") {
      this.session.add(this.makeShape(this.activeTool, x0, y0, w, h));
      this.redrawCommitted();
    } else if (this.activeTool === "redact") {
      const { x: px, y: py, width: pw, height: ph } = this.pdfBox(x0, y0, w, h);
      const shape = this.style.redactShape;
      const ann: RedactAnnotation = {
        kind: "redact", page: this.currentPage,
        x: px, y: py, width: pw, height: ph,
        ...(shape === "rect" ? {} : { shape }),
        ...(shape === "poly" ? { points: [[0, 1], [1, 1], [1, 0], [0, 0]] as [number, number][] } : {}),
      };
      this.session.add(ann);
      this.redrawCommitted();
    }
  }

  private track(): void {
    if (this.tracking) return;
    this.tracking = true;
    window.addEventListener("mousemove", this.onGestureMove, true);
    window.addEventListener("mouseup", this.onGestureUp, true);
  }

  private untrack(): void {
    if (!this.tracking) return;
    this.tracking = false;
    window.removeEventListener("mousemove", this.onGestureMove, true);
    window.removeEventListener("mouseup", this.onGestureUp, true);
  }

  private canvasPoint(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private clampToPage([x, y]: [number, number]): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (w <= 0 || h <= 0) return [x, y];
    return [Math.min(Math.max(x, 0), w), Math.min(Math.max(y, 0), h)];
  }

  private clampNearPage([x, y]: [number, number]): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return [Math.min(Math.max(x, -w), 2 * w), Math.min(Math.max(y, -h), 2 * h)];
  }

  private shiftBy(ann: Annotation, dx: number, dy: number): void {
    if (!dx && !dy) return;
    const [x0, y0] = this.toPdf(0, 0);
    const [x1, y1] = this.toPdf(dx, dy);
    ann.x += x1 - x0;
    ann.y += y1 - y0;
  }

  private keepInside(ann: Annotation): void {
    this.shiftBy(ann, ...shiftInside(boundsOf(ann, this), this.canvas.clientWidth, this.canvas.clientHeight));
  }

  private keepReachable(ann: Annotation): void {
    this.shiftBy(ann, ...shiftWithinReach(boundsOf(ann, this), this.canvas.clientWidth, this.canvas.clientHeight));
  }

  private addInside(ann: Annotation): void {
    this.keepInside(ann);
    this.session.add(ann);
  }

  private static canChangePage(ann: Annotation): boolean {
    return !(ann.kind === "text" && ann.cover);
  }

  private static overlayAt(e: MouseEvent): CanvasOverlay | null {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const wrap = el?.closest?.(".page-wrapper") as HTMLElement | null;
    return wrap ? CanvasOverlay.byContainer.get(wrap) ?? null : null;
  }

  private onGestureMove = (e: MouseEvent): void => {
    if (this.isDrawing) {
      this.updateDrawing(...this.clampToPage(this.canvasPoint(e)));
      return;
    }
    if (this.vertexDrag) {
      this.notifyChangeOnce(this.vertexDrag.ann);
      const { ann, index, pts } = this.vertexDrag;
      pts[index] = this.toPdf(...this.clampNearPage(this.canvasPoint(e))) as [number, number];
      setOutline(ann, pts);
      this.session.settle();
      this.redrawCommitted();
      return;
    }
    if (this.resizeTo && this.dragTarget) {
      this.notifyChangeOnce(this.dragTarget);
      this.resizeTo(...this.toPdf(...this.clampNearPage(this.canvasPoint(e))));
      this.session.settle();
      this.redrawCommitted();
      return;
    }
    if (this.dragging && this.dragTarget) {
      if (!this.changeNotified && this.dragTarget.kind === "note") {
        const from = this.toCanvas(this.dragStartPdfX, this.dragStartPdfY), to = this.canvasPoint(e);
        if (Math.hypot(to[0] - from[0], to[1] - from[1]) <= CLICK_SLOP) return;
      }
      this.notifyChangeOnce(this.dragTarget);
      const other = CanvasOverlay.overlayAt(e);
      if (other && other !== this && other.shown && CanvasOverlay.canChangePage(this.dragTarget)) {
        other.adoptDrag(this, this.dragTarget, e);
        return;
      }
      const [curPdfX, curPdfY] = this.toPdf(...this.canvasPoint(e));
      this.dragTarget.x = this.dragBaseX + (curPdfX - this.dragStartPdfX);
      this.dragTarget.y = this.dragBaseY + (curPdfY - this.dragStartPdfY);
      this.keepReachable(this.dragTarget);
      this.session.settle();
      this.redrawCommitted();
    }
  };

  private onGestureUp = (e: MouseEvent): void => {
    this.untrack();
    if (this.isDrawing) {
      this.finishDrawing(...this.clampToPage(this.canvasPoint(e)));
      return;
    }
    if (this.vertexDrag) {
      if (this.changeNotified) this.session.edited();
      this.vertexDrag = null;
      return;
    }
    if (this.resizeTo && this.dragTarget) {
      this.session.edited();
      this.resizeTo   = null;
      this.dragTarget = null;
      this.canvas.style.cursor = "default";
      return;
    }
    if (this.dragging && this.dragTarget) {
      const moved = this.dragTarget.x !== this.dragOrigX || this.dragTarget.y !== this.dragOrigY;
      const clicked = this.dragTarget;
      if (moved) this.session.edited();
      this.dragging   = false;
      this.dragTarget = null;
      this.canvas.style.cursor = this.restingCursor(clicked, ...this.canvasPoint(e));
      if (!moved && clicked.kind === "note" && this.notePart(clicked, ...this.canvasPoint(e)) === "body") this.editNote(clicked, "body");
    }
  };

  private adoptDrag(from: CanvasOverlay, ann: Annotation, e: MouseEvent): void {
    const offX = from.dragOffsetX, offY = from.dragOffsetY;
    from.untrack();
    from.dragging = false;
    from.dragTarget = null;
    from.canvas.style.cursor = "default";

    this.session.relocate(ann, this.currentPage);
    const [cx, cy] = this.canvasPoint(e);
    const b = boundsOf(ann, this);
    this.shiftBy(ann, cx - offX - b.left, cy - offY - b.top);
    this.keepReachable(ann);
    this.session.settle();

    this.selected = ann;
    this.changeNotified = true;
    this.dragging = true;
    this.dragTarget = ann;
    this.dragOrigX = Number.NaN;
    this.dragOrigY = Number.NaN;
    this.dragBaseX = ann.x;
    this.dragBaseY = ann.y;
    this.dragOffsetX = offX;
    this.dragOffsetY = offY;
    [this.dragStartPdfX, this.dragStartPdfY] = this.toPdf(cx, cy);
    this.canvas.style.cursor = "grabbing";
    this.track();
    from.redrawCommitted();
    this.redrawCommitted();
  }

  private cancelDrawing(): void {
    if (!this.isDrawing) return;
    this.untrack();
    this.isDrawing = false;
    this.inkPts = [];
    this.inkPressures = [];
    this.erasedDuringDrag.clear();
    this.lastErasePt = null;
    this.barrelErasing = false;
    this.redrawCommitted();
  }

  private strokeTo(x: number, y: number): [number, number][] {
    if (this.activeTool === "line") return [[this.startX, this.startY], [x, y]];
    const drawn: [number, number][] = [...this.inkPts, [x, y]];
    return this.activeTool === "arrow" ? smoothArrow(drawn) : drawn;
  }

  private pdfBox(x0: number, y0: number, w: number, h: number): { x: number; y: number; width: number; height: number } {
    const [ax, ay] = this.toPdf(x0, y0);
    const [bx, by] = this.toPdf(x0 + w, y0 + h);
    return { x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(bx - ax), height: Math.abs(by - ay) };
  }

  private makeShape(kind: "rect" | "circle", x0: number, y0: number, w: number, h: number): RectAnnotation | CircleAnnotation {
    return {
      kind, page: this.currentPage,
      ...this.pdfBox(x0, y0, w, h),
      color: { ...this.style.shapeColor }, strokeWidth: this.style.strokeWidth,
      fillColor: this.style.fillColor ? { ...this.style.fillColor } : null,
      opacity: this.style.opacity,
      ...(this.style.look === "clean" ? {} : { look: this.style.look }),
    };
  }

  private makeInk(canvasPts: [number, number][], pressures?: number[]): InkAnnotation | null {
    if (canvasPts.length < 2) return null;
    const arrow = this.activeTool === "arrow";
    const lenPx = canvasPts.slice(1).reduce((acc, p, i) => acc + Math.hypot(p[0] - canvasPts[i][0], p[1] - canvasPts[i][1]), 0);
    if (lenPx < 4) return null;
    const pdf = canvasPts.map(([cx, cy]) => this.toPdf(cx, cy));
    const xs = pdf.map(p => p[0]), ys = pdf.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    const w = Math.max(maxX - minX, 1), h = Math.max(maxY - minY, 1);
    const x0 = (minX + maxX) / 2 - w / 2, y0 = (minY + maxY) / 2 - h / 2;
    const round = (n: number) => Math.round(n * 10000) / 10000;
    const variedPressures = this.activeTool === "ink" && pressures && pressures.length === canvasPts.length
      && (Math.max(...pressures) - Math.min(...pressures) > 0.02)
      ? pressures.map((p) => Math.round(p * 1000) / 1000)
      : undefined;
    return {
      kind: "ink", page: this.currentPage,
      x: x0, y: y0, width: w, height: h,
      points: pdf.map(([x, y]) => [round((x - x0) / w), round((y - y0) / h)]),
      color: { ...this.style.shapeColor },
      strokeWidth: Math.max(1, this.style.strokeWidth),
      fillColor: this.activeTool === "ink" && this.style.fillColor ? { ...this.style.fillColor } : null,
      opacity: this.style.opacity,
      ...(arrow ? { arrow: true } : {}),
      ...(arrow && this.style.look !== "clean" ? { look: this.style.look } : {}),
      ...(variedPressures ? { pressures: variedPressures } : {}),
      ...(!arrow && this.style.brush !== "pen" ? { brush: this.style.brush } : {}),
    };
  }

  applyHighlight(
    rects: { left: number; top: number; right: number; bottom: number }[],
    color: RgbColor,
    opacity: number,
    style: HighlightStyle = "highlight",
  ): void {
    const pdfRects = rects
      .filter(r => r.right - r.left > 0.5 && r.bottom - r.top > 0.5)
      .map(r => {
        const [x1, y1] = this.toPdf(r.left, r.bottom);
        const [x2, y2] = this.toPdf(r.right, r.top);
        return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      });
    if (pdfRects.length === 0) return;

    const area = (r: { width: number; height: number }) => r.width * r.height;
    const overlap = (a: typeof pdfRects[number], b: typeof pdfRects[number]) =>
      Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
      Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const total = pdfRects.reduce((acc, r) => acc + area(r), 0);
    const existing = this.committed.filter((a): a is HighlightAnnotation => a.kind === "highlight");
    const touched = existing.filter(h => h.rects.some(hr => pdfRects.some(r => overlap(hr, r) > 0)));
    const covered = pdfRects.reduce((acc, r) =>
      acc + Math.min(area(r), touched.reduce((s2, h) => s2 + h.rects.reduce((s3, hr) => s3 + overlap(hr, r), 0), 0)), 0);

    if (touched.length > 0 && covered >= total * 0.6) {
      this.session.change(() => {
        for (const h of touched) this.session.remove(h);
      });
      this.redrawCommitted();
      return;
    }

    const xs = pdfRects.flatMap(r => [r.x, r.x + r.width]);
    const ys = pdfRects.flatMap(r => [r.y, r.y + r.height]);
    const ann: HighlightAnnotation = {
      kind: "highlight", page: this.currentPage,
      x: Math.min(...xs), y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys),
      rects: pdfRects, color: { ...color }, opacity,
      ...(style !== "highlight" ? { style } : {}),
    };
    this.session.add(ann);
    this.redrawCommitted();
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape") this.closePill();
    const tag = (document.activeElement as HTMLElement)?.tagName ?? "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" ||
        (document.activeElement as HTMLElement)?.isContentEditable) return;
    if ((e.key === "Delete" || e.key === "Backspace") &&
        this.selected && (this.activeTool === "select" || this.selected.kind === "highlight")) {
      this.removeSelected();
    }
  };

  private keepPageStill(change: () => void): void {
    const scrollEl = document.getElementById("viewer-scroll");
    const top = this.container.getBoundingClientRect().top;
    const hold = (): void => {
      if (!scrollEl || !this.container.isConnected) return;
      const moved = this.container.getBoundingClientRect().top - top;
      if (Math.abs(moved) >= 1) scrollEl.scrollTop += moved;
    };
    scrollEl?.addEventListener("scroll", hold);
    change();
    hold();
    setTimeout(() => { scrollEl?.removeEventListener("scroll", hold); hold(); }, 300);
  }

  private openTextInput(left: number, top: number, widthPx: number): void {
    const container = this.container;
    const fontSize  = this.style.fontSize * this.scale;
    const hasWidth  = widthPx > 0;

    const input = document.createElement("div");
    input.contentEditable = "true";
    input.style.cssText = `
      position: absolute;
      left: ${left}px; top: ${top}px;
      ${hasWidth ? `width: ${widthPx}px;` : "min-width: 120px;"}
      font-size: ${fontSize}px; line-height: 1.2; font-family: ${fontCss(this.style.fontFamily, this.style.fontName)};
      font-weight: ${this.style.bold ? "bold" : "300"};
      font-style: ${this.style.italic ? "italic" : "normal"};
      text-decoration: ${textDecoration(this.style)};
      text-align: ${this.style.alignment};
      color: ${rgbToCss(this.style.color)};
      outline: 1px dashed #aaa; background: ${this.style.textBackground ? rgbToCss(this.style.textBackground) : "rgba(0,0,0,0.08)"};
      padding: 2px 4px; white-space: pre-wrap; z-index: 20;
    `;

    const cleanup = (): void => {
      this.keepPageStill(() => {
        input.remove();
        document.removeEventListener("mousedown", outsideClick, true);
      });
    };

    const commit = (): void => {
      if (!input.isConnected) return;
      const content = (input.innerText ?? input.textContent ?? "").trim();
      cleanup();
      if (content) {
        const baselineCanvasY = top + 2 + fontSize;
        const [pdfX, pdfY] = this.toPdf(left, baselineCanvasY);
        const annWidth = hasWidth
          ? widthPx / this.scale
          : this.fitTextWidth(content, this.style);
        const ann: TextAnnotation = {
          kind: "text", page: this.currentPage,
          x: pdfX, y: pdfY,
          width: annWidth,
          content,
          color: { ...this.style.color },
          fontSize: this.style.fontSize,
          bold: this.style.bold, italic: this.style.italic, underline: this.style.underline,
          ...(this.style.strikethrough ? { strikethrough: true } : {}),
          alignment: this.style.alignment,
          fontFamily: this.style.fontFamily,
          ...(this.style.fontName ? { fontName: this.style.fontName } : {}),
          backgroundColor: this.style.textBackground ? { ...this.style.textBackground } : null,
        };
        this.addInside(ann);
        this.redrawCommitted();
      }
    };

    const outsideClick = (ev: MouseEvent): void => {
      if (input.contains(ev.target as Node)) return;
      endsEditOnly(ev);
      commit();
    };

    input.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (leavesTextEditor(ev)) { commit(); return; }
      if (ev.key === "Enter" || ev.key === "Escape") ev.stopPropagation();
      if (ev.key === "Escape") { cleanup(); }
      else if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); commit(); }
    });

    container.appendChild(input);
    input.focus();
    setTimeout(() => document.addEventListener("mousedown", outsideClick, true), 0);
  }

  private onDblClick = (e: MouseEvent): void => {
    if (this.activeTool !== "select") return;
    const hit = annotationAt(this.committed, e.offsetX, e.offsetY, this);
    if (!hit) return;
    e.preventDefault();
    if (hit.kind === "text") this.handleTextEdit(hit);
    else if (hit.kind === "note") this.editNote(hit, this.notePart(hit, e.offsetX, e.offsetY) === "body" ? "body" : "title");
  };

  private onContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
    if (this.activeTool !== "select") e.stopPropagation();
  };

  private onContainerContextMenu = (e: MouseEvent): void => {
    if ((e.target as HTMLElement | null)?.closest(".sel-pill, input, textarea, select, [contenteditable='true']")) return;
    if (this.activeTool !== "select" && this.activeTool !== "highlight") return;
    const rect = this.canvas.getBoundingClientRect();
    const cx = e.clientX - rect.left;
    const cy = e.clientY - rect.top;
    const textSelected = !!window.getSelection()?.toString().trim();
    const hit = (this.activeTool === "select" ? annotationAt(this.committed, cx, cy, this) : null)
      ?? (textSelected ? null : highlightAt(this.committed, cx, cy, this));
    if (!hit) return;
    e.preventDefault();
    e.stopPropagation();
    if (hit.kind === "note") {
      this.untrack();
      this.dragging = false;
      this.dragTarget = null;
      this.pillAsked = { ann: hit, x: cx, y: cy };
    }
    if (hit !== this.selected) this.select(hit);
    else this.syncSelectionPill();
  };

  private handleTextEdit(ann: TextAnnotation): void {
    const container = this.container;
    const { scale } = this;
    const [canvasX, canvasY] = this.toCanvas(ann.x, ann.y);
    const boxTop = canvasY - 2 - ann.fontSize * scale;
    const boxW   = ann.width * scale;

    this.editingAnn = ann;
    this.selected = null;
    this.redrawCommitted();

    const input = document.createElement("div");
    input.contentEditable = "true";
    input.textContent = ann.content;
    const bg = ann.cover ? rgbToCss(ann.cover.color) : "transparent";
    input.style.cssText = `
      position: absolute;
      left: ${canvasX - 4}px; top: ${boxTop}px;
      ${ann.cover ? "min-width" : "width"}: ${boxW}px;
      font-size: ${ann.fontSize * scale}px; line-height: 1.2; font-family: ${fontCss(ann.fontFamily, ann.fontName)};
      font-weight: ${ann.bold ? "bold" : "300"};
      font-style: ${ann.italic ? "italic" : "normal"};
      text-decoration: ${textDecoration(ann)};
      text-align: ${ann.alignment};
      color: ${rgbToCss(ann.color)};
      outline: 1px dashed #aaa; background: ${bg};
      padding: 2px 4px; white-space: ${ann.cover ? "pre" : "pre-wrap"}; z-index: 10;
    `;
    const finish = (): void => {
      this.editingAnn = null;
      this.keepPageStill(() => {
        input.remove();
        document.removeEventListener("mousedown", outsideClick, true);
      });
    };
    const commit = (): void => {
      if (!input.isConnected) return;
      const content = (input.innerText ?? input.textContent ?? "").trim();
      finish();
      if (content && content !== ann.content) {
        this.session.beginEdit(ann);
        ann.content = content;
        const fitted = this.fitTextWidth(content, { ...ann, fontFamily: ann.fontFamily ?? "helvetica", fontName: ann.fontName });
        ann.width = ann.cover ? Math.max(1, fitted) : Math.max(ann.width, fitted);
        this.session.edited();
      }
      this.redrawCommitted();
    };
    const outsideClick = (ev: MouseEvent): void => {
      if (input.contains(ev.target as Node)) return;
      endsEditOnly(ev);
      commit();
    };
    input.addEventListener("keydown", (ev: KeyboardEvent) => {
      if (leavesTextEditor(ev)) { commit(); return; }
      if (ev.key === "Enter" || ev.key === "Escape") ev.stopPropagation();
      if (ev.key === "Escape") {
        finish();
        this.redrawCommitted();
      } else if (ev.key === "Enter" && !ev.shiftKey) {
        ev.preventDefault();
        commit();
      }
    });
    container.appendChild(input);
    input.focus();
    const range = document.createRange();
    range.selectNodeContents(input);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    setTimeout(() => document.addEventListener("mousedown", outsideClick, true), 0);
  }

  private fitTextWidth(content: string, st: Pick<TextAnnotation, "fontSize" | "bold" | "italic"> & { fontFamily: string; fontName?: string | null }): number {
    const ctx = this.ctx;
    ctx.save();
    ctx.font = `${st.italic ? "italic" : "normal"} ${st.bold ? "bold" : "300"} ${st.fontSize}px ${fontCss(st.fontFamily as TextAnnotation["fontFamily"], st.fontName)}`;
    const lines = content.split("\n");
    const measured = Math.max(...lines.map(l => ctx.measureText(l).width));
    ctx.restore();
    const longest = Math.max(...lines.map(l => new TextEncoder().encode(l).length));
    return Math.max(measured + 4, longest * st.fontSize * (PDF_CHAR_W[st.fontFamily] ?? 0.5) + 1);
  }

  private editNote(ann: NoteAnnotation, part: "title" | "body"): void {
    this.noteEditor?.close(true);
    if (this.activeTool !== "select") this.events.picked(ann, this);
    this.closePill();
    this.selected = ann;

    const field: HTMLInputElement | HTMLTextAreaElement = document.createElement(part === "title" ? "input" : "textarea");
    field.className = `note-editor note-editor-${part}`;
    field.value = (part === "title" ? ann.title : ann.content) ?? "";
    field.placeholder = part === "title" ? pillLabels.noteTitle : pillLabels.noteWrite;
    field.setAttribute("aria-label", field.placeholder);

    const close = (keep: boolean): void => {
      if (this.noteEditor?.field !== field) return;
      document.removeEventListener("mousedown", outside, true);
      this.noteEditor = null;
      if (part === "body") noteScroll.set(ann, field.scrollTop / this.scale);
      const text = part === "title" ? field.value.trim() : field.value.replace(/\s+$/, "");
      field.remove();
      if (keep && this.session.has(ann) && text !== ((part === "title" ? ann.title : ann.content) ?? "")) {
        this.session.beginEdit(ann);
        if (part === "body") ann.content = text;
        else if (text) ann.title = text;
        else delete ann.title;
        this.session.edited();
      }
      this.redrawCommitted();
    };
    const outside = (ev: MouseEvent): void => {
      if (ev.target === field) return;
      const [cx, cy] = this.canvasPoint(ev);
      if (annotationAt(this.committed, cx, cy, this) !== ann) endsEditOnly(ev);
      close(true);
    };
    (field as HTMLElement).addEventListener("keydown", (ev) => {
      if (leavesTextEditor(ev)) { close(true); return; }
      ev.stopPropagation();
      if (ev.key === "Escape") close(false);
      else if (ev.key === "Enter" && (part === "title" || ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); close(true); }
    });
    this.noteEditor = { ann, part, field, close };
    this.container.appendChild(field);
    this.redrawCommitted();
    field.scrollTop = (noteScroll.get(ann) ?? 0) * this.scale;
    field.focus({ preventScroll: true });
    if (part === "title") field.select();
    setTimeout(() => { if (this.noteEditor?.field === field) document.addEventListener("mousedown", outside, true); }, 0);
  }

  private syncNoteEditor(): void {
    const editor = this.noteEditor;
    if (!editor) return;
    if (!this.committed.includes(editor.ann)) { editor.close(true); return; }
    const { ann, part, field } = editor;
    const s = this.scale;
    this.placeBox(field, ann, part === "title" ? titleRect(ann) : bodyRect(ann));
    if (part === "title") {
      field.style.font = `600 ${10 * s}px ${fontCss("helvetica")}`;
      return;
    }
    const look = noteLook(ann);
    field.style.font = lookFont(look, s);
    field.style.lineHeight = String(NOTE_LINE);
    field.style.padding = `${NOTE_PAD * s}px`;
    field.style.color = rgbToCss(look.color);
    field.style.textDecoration = textDecoration(look);
  }

  private closePill(): void {
    if (!this.pillAsked) return;
    this.pillAsked = null;
    this.syncSelectionPill();
  }

  private onWheel = (e: WheelEvent): void => {
    if (e.ctrlKey || e.metaKey || e.deltaY === 0 || !this.shown) return;
    const [cx, cy] = this.canvasPoint(e);
    const hit = annotationAt(this.committed, cx, cy, this);
    if (hit?.kind !== "note" || hit === this.noteEditor?.ann) return;
    const max = noteMaxScroll(hit, noteTextHeight.get(hit) ?? 0);
    if (max <= 0) return;
    const px = e.deltaMode === 1 ? e.deltaY * noteLook(hit).fontSize * NOTE_LINE * this.scale : e.deltaMode === 2 ? e.deltaY * hit.height * this.scale : e.deltaY;
    const cur = Math.min(noteScroll.get(hit) ?? 0, max);
    const next = Math.min(max, Math.max(0, cur + px / this.scale));
    if (next === cur) return;
    e.preventDefault();
    noteScroll.set(hit, next);
    this.redrawCommitted();
  };

  private handleTextStyleEdit(ann: TextAnnotation): void {
    this.selected = ann;
    this.redrawCommitted();
    this.tools.refreshSelection(ann);
  }

  placeImage(canvasX: number, canvasY: number, imageData: string, widthPt: number, heightPt: number): ImageAnnotation {
    const [pdfX, pdfY] = this.toPdf(canvasX, canvasY);
    const ann: ImageAnnotation = {
      kind: "image", page: this.currentPage,
      x: pdfX - widthPt / 2, y: pdfY - heightPt / 2,
      width: widthPt, height: heightPt, imageData,
    };
    this.addInside(ann);
    this.selected = ann;
    this.redrawCommitted();
    return ann;
  }

  placeCopy(ann: Annotation, steps: number): boolean {
    if (!this.shown) return false;
    ann.page = this.currentPage;
    const d = steps * COPY_NUDGE_PT * this.scale;
    this.shiftBy(ann, d, d);
    this.addInside(ann);
    this.select(ann);
    return true;
  }

  get pageSizePt(): { width: number; height: number } {
    const r = this.canvas.getBoundingClientRect();
    return { width: r.width / this.scale, height: r.height / this.scale };
  }

  applyRedactText(rects: { left: number; top: number; right: number; bottom: number }[], text?: string): void {
    const pdfRects = rects
      .filter(r => r.right - r.left > 0.5 && r.bottom - r.top > 0.5)
      .map(r => {
        const [x1, y1] = this.toPdf(r.left - 1, r.bottom + 1);
        const [x2, y2] = this.toPdf(r.right + 1, r.top - 1);
        return { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      });
    if (pdfRects.length === 0) return;
    const area = (r: { width: number; height: number }) => r.width * r.height;
    const overlap = (a: typeof pdfRects[number], b: typeof pdfRects[number]) =>
      Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
      Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
    const marked = this.committed.filter((a): a is RedactAnnotation => a.kind === "redact" && (a.shape ?? "rect") === "rect");
    const touched = marked.filter(m => pdfRects.some(r => overlap(m, r) > 0));
    const total = pdfRects.reduce((acc, r) => acc + area(r), 0);
    const covered = pdfRects.reduce((acc, r) => acc + Math.min(area(r), touched.reduce((s2, m) => s2 + overlap(m, r), 0)), 0);

    if (touched.length > 0 && covered >= total * 0.6) {
      this.session.change(() => {
        for (const m of touched) this.session.remove(m);
      });
      this.redrawCommitted();
      return;
    }
    const trimmed = text?.trim();
    this.session.change(() => {
      for (const r of pdfRects) {
        this.session.add({
          kind: "redact",
          page: this.currentPage,
          ...r,
          ...(trimmed ? { text: trimmed } : {}),
        });
      }
    });
    this.redrawCommitted();
  }

  editTextAt(clientX: number, clientY: number): boolean {
    const r = this.canvas.getBoundingClientRect();
    const cx = clientX - r.left, cy = clientY - r.top;
    const hit = annotationAt(this.committed, cx, cy, this) ?? [...this.committed].reverse().find((a): a is TextAnnotation => {
      if (a.kind !== "text" || !a.cover) return false;
      const c = this.boxOf(a.cover);
      return cx >= c.l && cx <= c.l + c.w && cy >= c.t && cy <= c.t + c.h;
    }) ?? null;
    if (hit?.kind !== "text") return false;
    this.handleTextEdit(hit);
    return true;
  }

  replaceText(item: PageTextItem): void {
    const st = this.style;
    const fs = st.fontSize * this.scale;
    const [bx, by] = this.toCanvas(item.x, item.y);
    const cover = {
      x: item.x - 1, y: item.y - item.fontSize * 0.28,
      width: item.width + 2, height: item.fontSize * 1.18,
      color: { ...item.background },
    };
    const c = this.boxOf(cover);

    const input = document.createElement("div");
    input.contentEditable = "true";
    input.className = "etext-input";
    input.textContent = item.text;
    input.style.cssText = `
      position: absolute; left: ${bx - 4}px; top: ${by - fs - 2}px; min-width: ${c.w + 8}px;
      font-size: ${fs}px; line-height: 1.2; font-family: ${fontCss(st.fontFamily, st.fontName)};
      font-weight: ${st.bold ? "bold" : "300"}; font-style: ${st.italic ? "italic" : "normal"};
      text-decoration: ${textDecoration(st)};
      color: ${rgbToCss(st.color)}; background: ${rgbToCss(item.background)};
      outline: 1.5px dashed #E53935; padding: 2px 4px; white-space: pre; z-index: 20;
    `;
    const patch = document.createElement("div");
    patch.style.cssText = `position: absolute; left: ${c.l}px; top: ${c.t}px; width: ${c.w}px; height: ${c.h}px;
      background: ${rgbToCss(item.background)}; z-index: 19; pointer-events: none;`;

    const close = (): void => {
      input.remove();
      patch.remove();
      document.removeEventListener("mousedown", outside, true);
    };
    const commit = (): void => {
      if (!input.isConnected) return;
      const content = (input.innerText ?? input.textContent ?? "").replace(/\s+$/, "");
      close();
      if (content === item.text) return;
      const s2 = this.style;
      const ann: TextAnnotation = {
        kind: "text", page: this.currentPage,
        x: item.x, y: item.y,
        width: Math.max(1, this.fitTextWidth(content || " ", { ...s2, fontName: s2.fontName })),
        content: content || " ",
        color: { ...s2.color }, fontSize: s2.fontSize,
        bold: s2.bold, italic: s2.italic, underline: s2.underline,
        ...(s2.strikethrough ? { strikethrough: true } : {}),
        alignment: "left", fontFamily: s2.fontFamily, backgroundColor: null,
        ...(s2.fontName ? { fontName: s2.fontName } : {}),
        cover,
      };
      this.session.add(ann);
      this.selected = ann;
      this.redrawCommitted();
    };
    const outside = (ev: MouseEvent): void => {
      if (input.contains(ev.target as Node)) return;
      commit();
    };
    input.addEventListener("keydown", (ev) => {
      if (leavesTextEditor(ev)) { commit(); return; }
      ev.stopPropagation();
      if (ev.key === "Escape") { ev.preventDefault(); close(); }
      else if (ev.key === "Enter") { ev.preventDefault(); commit(); }
    });
    this.container.append(patch, input);
    input.focus();
    const range = document.createRange();
    range.selectNodeContents(input);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    setTimeout(() => document.addEventListener("mousedown", outside, true), 0);
  }

  placeSignature(
    canvasX: number, canvasY: number, imageData: string, widthPt: number, heightPt: number, vector?: InkVector,
  ): SignatureAnnotation {
    const [pdfX, pdfY] = this.toPdf(canvasX, canvasY);
    const ann: SignatureAnnotation = {
      kind: "signature", page: this.currentPage,
      x: pdfX - widthPt / 2, y: pdfY - heightPt / 2,
      width: widthPt, height: heightPt, imageData,
      ...(vector ? { vector, color: { ...this.style.signatureColor } } : {}),
    };
    this.addInside(ann);
    this.selected = ann;
    this.redrawCommitted();
    return ann;
  }
}
