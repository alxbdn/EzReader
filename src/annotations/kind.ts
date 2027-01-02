import type { ActiveToolState, Annotation, NoteAnnotation, RgbColor, TextAnnotation } from "../models";
import type { NotePaint } from "../sticky-note";

export interface PageView {
  readonly scale: number;
  readonly rotation: number;
  toCanvas(pdfX: number, pdfY: number): [number, number];
  textLineCount(ann: TextAnnotation): number;
}

export interface PageCanvas extends PageView {
  readonly ctx: CanvasRenderingContext2D;
  readonly underText: CanvasRenderingContext2D | null;
  redraw(): void;
  notePaint(ann: NoteAnnotation): Omit<NotePaint, "scale">;
}

export interface PageRect { x: number; y: number; width: number; height: number }

export interface Bounds { left: number; top: number; right: number; bottom: number }

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface SelectionFrame { readonly pad: number; readonly color: string; readonly dash: number[] }

export interface Place<A> {
  readonly frame: SelectionFrame | null;
  bounds(ann: A, view: PageView): Bounds;
  isUnder(ann: A, x: number, y: number, view: PageView): boolean;
  points(ann: A): readonly [number, number][];
  handles(ann: A, rotation: number): readonly ResizeHandle[];
  handleAt(ann: A, x: number, y: number, view: PageView): ResizeHandle | null;
  resizer(ann: A, handle: ResizeHandle, rotation: number): (pdfX: number, pdfY: number) => void;
}

export type StylePanel = "text" | "shape" | "highlight" | "signature" | "note" | "stamp";
export type StrokeShape = "ink" | "rect" | "circle" | "arrow";

export interface TextMeasure {
  fitTextWidth?(ann: TextAnnotation): number;
}

export interface StyleOptions<A> {
  readonly presets: readonly [string, string][];
  panel(ann: A): StylePanel | null;
  shape?(ann: A): StrokeShape;
  color(ann: A): RgbColor | null;
  read(ann: A): Partial<ActiveToolState>;
  alreadyHas?(ann: A, style: ActiveToolState): boolean;
  write(ann: A, style: ActiveToolState, measure: TextMeasure): void;
}

export interface AnnotationKind<A extends Annotation> extends Place<A> {
  draw(ann: A, page: PageCanvas): void;
  copies(ann: A): "mark" | "words" | null;
  readonly style: StyleOptions<A> | null;
}
