import type { Annotation, HighlightAnnotation } from "./models";
import { grow, HANDLE_REACH, SELECTION_PAD } from "./annotations/box";
import type { Bounds, PageView, ResizeHandle } from "./annotations/kind";
import { kindOf } from "./annotations/kinds";

const REACHABLE = 24;

export function boundsOf(ann: Annotation, view: PageView): Bounds {
  return kindOf(ann).bounds(ann, view);
}

export function selectionBox(ann: Annotation, view: PageView): Bounds {
  return grow(boundsOf(ann, view), selectionPad(ann));
}

export function selectionPad(ann: Annotation): number {
  return kindOf(ann).frame?.pad ?? SELECTION_PAD;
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
    ann.kind !== "highlight" && kindOf(ann).isUnder(ann, x, y, view));
}

export function highlightAt(anns: readonly Annotation[], x: number, y: number, view: PageView): HighlightAnnotation | null {
  return topmost(anns, (ann): ann is HighlightAnnotation =>
    ann.kind === "highlight" && kindOf(ann).isUnder(ann, x, y, view));
}

export function handlesFor(ann: Annotation, rotation: number): readonly ResizeHandle[] {
  return kindOf(ann).handles(ann, rotation);
}

export function handleAt(ann: Annotation, x: number, y: number, view: PageView): ResizeHandle | null {
  return kindOf(ann).handleAt(ann, x, y, view);
}

export function vertexAt(ann: Annotation, x: number, y: number, view: PageView): number | null {
  const index = kindOf(ann).points(ann).findIndex((p) => {
    const [px, py] = view.toCanvas(p[0], p[1]);
    return Math.hypot(x - px, y - py) <= HANDLE_REACH + 1;
  });
  return index === -1 ? null : index;
}

export function resizer(ann: Annotation, handle: ResizeHandle, rotation: number): (pdfX: number, pdfY: number) => void {
  return kindOf(ann).resizer(ann, handle, rotation);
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
