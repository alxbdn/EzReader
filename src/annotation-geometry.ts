import type { Annotation, HighlightAnnotation, RedactAnnotation, TextAnnotation } from "./models";
import { NOTE_MIN_H, NOTE_MIN_W, noteRect } from "./sticky-note";

export interface PageView {
  readonly scale: number;
  readonly rotation: number;
  toCanvas(pdfX: number, pdfY: number): [number, number];
  textLineCount(ann: TextAnnotation): number;
}

export interface Bounds { left: number; top: number; right: number; bottom: number }

export type ResizeHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type Rect = { x: number; y: number; width: number; height: number };

const HANDLE_REACH = 7;
const SELECTION_PAD = 5;
const HIGHLIGHT_PAD = 2;
const HIT_PAD = 5;
const HIGHLIGHT_HIT_PAD = 3;
const MIN_SIZE_PT = 10;
const EDGE_OUT = 5;
const EDGE_IN = 3;
export const MIN_MARK_MM = 1;
const MIN_MARK_PT = (MIN_MARK_MM * 72) / 25.4;
const REACHABLE = 24;

const CLOCKWISE: readonly ResizeHandle[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
const CORNERS: readonly ResizeHandle[] = ["nw", "ne", "se", "sw"];
const KEEPS_RATIO = new Set<Annotation["kind"]>(["signature", "image", "stamp"]);

const grow = (b: Bounds, by: number): Bounds =>
  ({ left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by });

const contains = (b: Bounds, x: number, y: number): boolean =>
  x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;

function around(points: readonly (readonly [number, number])[]): Bounds {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function rectBounds(r: Rect, view: PageView): Bounds {
  return around([view.toCanvas(r.x, r.y + r.height), view.toCanvas(r.x + r.width, r.y)]);
}

export function boundsOf(ann: Annotation, view: PageView): Bounds {
  if (ann.kind === "note") return rectBounds(noteRect(ann), view);
  if (ann.kind !== "text") return rectBounds(ann, view);
  const [x, y] = view.toCanvas(ann.x, ann.y);
  const size = ann.fontSize * view.scale;
  const width = ann.width * view.scale;
  const top = -2 - size, bottom = view.textLineCount(ann) * size * 1.2 + 2;
  const angle = (view.rotation * Math.PI) / 180;
  const cos = Math.round(Math.cos(angle)), sin = Math.round(Math.sin(angle));
  return around(([[0, top], [width, top], [width, bottom], [0, bottom]] as const)
    .map(([dx, dy]) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos] as const));
}

export function selectionBox(ann: Annotation, view: PageView): Bounds {
  return grow(boundsOf(ann, view), selectionPad(ann));
}

export function selectionPad(ann: Annotation): number {
  return ann.kind === "highlight" ? HIGHLIGHT_PAD : SELECTION_PAD;
}

function topmost<T extends Annotation>(anns: readonly Annotation[], matches: (ann: Annotation) => ann is T): T | null {
  for (let i = anns.length - 1; i >= 0; i--) {
    const ann = anns[i];
    if (matches(ann)) return ann;
  }
  return null;
}

export function annotationAt(anns: readonly Annotation[], x: number, y: number, view: PageView): Annotation | null {
  return topmost(anns, (ann): ann is Annotation =>
    ann.kind !== "highlight" && contains(grow(boundsOf(ann, view), HIT_PAD), x, y));
}

export function highlightAt(anns: readonly Annotation[], x: number, y: number, view: PageView): HighlightAnnotation | null {
  return topmost(anns, (ann): ann is HighlightAnnotation =>
    ann.kind === "highlight" && ann.rects.some((r) => contains(grow(rectBounds(r, view), HIGHLIGHT_HIT_PAD), x, y)));
}

export function handlePosition(box: Bounds, handle: ResizeHandle): { x: number; y: number } {
  return {
    x: handle.includes("w") ? box.left : handle.includes("e") ? box.right : (box.left + box.right) / 2,
    y: handle.includes("n") ? box.top : handle.includes("s") ? box.bottom : (box.top + box.bottom) / 2,
  };
}

export function onUprightPage(handle: ResizeHandle, rotation: number): ResizeHandle {
  const eighths = Math.round(rotation / 45);
  return CLOCKWISE[(((CLOCKWISE.indexOf(handle) - eighths) % 8) + 8) % 8];
}

export function handlesFor(ann: Annotation, rotation: number): readonly ResizeHandle[] {
  if (ann.kind === "highlight" || (ann.kind === "redact" && ann.shape === "poly")) return [];
  if (ann.kind === "text" || (ann.kind === "note" && ann.folded)) return CLOCKWISE.filter((h) => ["e", "w"].includes(onUprightPage(h, rotation)));
  return KEEPS_RATIO.has(ann.kind) ? CORNERS : CLOCKWISE;
}

function edgeAt(ann: Annotation, x: number, y: number, view: PageView): ResizeHandle | null {
  const b = boundsOf(ann, view);
  if (!contains(grow(b, EDGE_OUT), x, y)) return null;
  const row = y <= b.top + EDGE_IN ? "n" : y >= b.bottom - EDGE_IN ? "s" : "";
  const column = x <= b.left + EDGE_IN ? "w" : x >= b.right - EDGE_IN ? "e" : "";
  const handles = handlesFor(ann, view.rotation);
  return [row + column, column, row].map((side) => handles.find((h) => h === side)).find(Boolean) ?? null;
}

export function handleAt(ann: Annotation, x: number, y: number, view: PageView): ResizeHandle | null {
  if (ann.kind === "note") return edgeAt(ann, x, y, view);
  const box = selectionBox(ann, view);
  const inX = Math.min(HANDLE_REACH, (box.right - box.left) / 4);
  const inY = Math.min(HANDLE_REACH, (box.bottom - box.top) / 4);
  return handlesFor(ann, view.rotation).find((h) => {
    const p = handlePosition(box, h);
    return x - p.x <= (h.includes("w") ? inX : HANDLE_REACH) && p.x - x <= (h.includes("e") ? inX : HANDLE_REACH)
      && y - p.y <= (h.includes("n") ? inY : HANDLE_REACH) && p.y - y <= (h.includes("s") ? inY : HANDLE_REACH);
  }) ?? null;
}

export function outlineOf(ann: RedactAnnotation): [number, number][] {
  return (ann.points ?? []).map(([u, v]) => [ann.x + u * ann.width, ann.y + v * ann.height]);
}

export function setOutline(ann: RedactAnnotation, points: readonly [number, number][]): void {
  const b = around(points);
  const w = Math.max(b.right - b.left, 1), h = Math.max(b.bottom - b.top, 1);
  const round = (n: number): number => Math.round(n * 10000) / 10000;
  ann.x = b.left; ann.y = b.top; ann.width = w; ann.height = h;
  ann.points = points.map(([x, y]) => [round((x - b.left) / w), round((y - b.top) / h)]);
}

export function vertexAt(ann: Annotation, x: number, y: number, view: PageView): number | null {
  if (ann.kind !== "redact" || ann.shape !== "poly") return null;
  const index = outlineOf(ann).findIndex((p) => {
    const [px, py] = view.toCanvas(p[0], p[1]);
    return Math.hypot(x - px, y - py) <= HANDLE_REACH + 1;
  });
  return index === -1 ? null : index;
}

export function resizer(ann: Annotation, handle: ResizeHandle, rotation: number): (pdfX: number, pdfY: number) => void {
  const side = onUprightPage(handle, rotation);
  const { x: left, y: bottom, width } = ann;
  const height = ann.kind === "text" ? 0 : ann.height;
  const right = left + width, top = bottom + height;
  const keepsRatio = KEEPS_RATIO.has(ann.kind) && width > 0 && height > 0;
  const min = ann.kind === "stamp" ? MIN_MARK_PT : MIN_SIZE_PT;
  const minWidth = ann.kind === "note" ? NOTE_MIN_W : min;
  const minHeight = ann.kind === "note" ? NOTE_MIN_H : min;

  return (pdfX, pdfY) => {
    if (side.includes("e")) ann.width = Math.max(minWidth, pdfX - left);
    if (side.includes("w")) ann.width = Math.max(minWidth, right - pdfX);
    if (ann.kind !== "text") {
      if (side.includes("n")) ann.height = Math.max(minHeight, pdfY - bottom);
      if (side.includes("s")) ann.height = Math.max(minHeight, top - pdfY);
      if (keepsRatio) {
        const factor = Math.max(ann.width / width, ann.height / height);
        ann.width = width * factor;
        ann.height = height * factor;
      }
      if (side.includes("s")) ann.y = top - ann.height;
    }
    if (side.includes("w")) ann.x = right - ann.width;
  };
}

type Fit = (low: number, high: number, size: number) => number;

const inside: Fit = (low, high, size) =>
  low < 0 || high - low >= size ? -low : high > size ? size - high : 0;

const withinReach: Fit = (low, high, size) => {
  const margin = Math.min(REACHABLE, high - low, size);
  return high < margin ? margin - high : low > size - margin ? size - margin - low : 0;
};

const shift = (fit: Fit) => (b: Bounds, width: number, height: number): [number, number] =>
  width <= 0 || height <= 0 ? [0, 0] : [fit(b.left, b.right, width), fit(b.top, b.bottom, height)];

export const shiftInside = shift(inside);
export const shiftWithinReach = shift(withinReach);
