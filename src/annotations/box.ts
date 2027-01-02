import type { Bounds, PageCanvas, PageRect, PageView, Place, ResizeHandle, SelectionFrame } from "./kind";

export const SELECTION_COLOR = "#E53935";
export const HANDLE_REACH = 7;
export const MIN_SIZE_PT = 10;
const HIT_PAD = 5;
const EDGE_OUT = 5;
const EDGE_IN = 3;
export const SELECTION_PAD = 5;
const FRAME: SelectionFrame = { pad: SELECTION_PAD, color: SELECTION_COLOR, dash: [5, 3] };

export const CLOCKWISE: readonly ResizeHandle[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
export const CORNERS: readonly ResizeHandle[] = ["nw", "ne", "se", "sw"];

export const grow = (b: Bounds, by: number): Bounds =>
  ({ left: b.left - by, top: b.top - by, right: b.right + by, bottom: b.bottom + by });

export const contains = (b: Bounds, x: number, y: number): boolean =>
  x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;

export function around(points: readonly (readonly [number, number])[]): Bounds {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function rectBounds(r: PageRect, view: PageView): Bounds {
  return around([view.toCanvas(r.x, r.y + r.height), view.toCanvas(r.x + r.width, r.y)]);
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

export function sideHandles(rotation: number): readonly ResizeHandle[] {
  return CLOCKWISE.filter((h) => ["e", "w"].includes(onUprightPage(h, rotation)));
}

export function edgeUnder(b: Bounds, handles: readonly ResizeHandle[], x: number, y: number): ResizeHandle | null {
  if (!contains(grow(b, EDGE_OUT), x, y)) return null;
  const row = y <= b.top + EDGE_IN ? "n" : y >= b.bottom - EDGE_IN ? "s" : "";
  const column = x <= b.left + EDGE_IN ? "w" : x >= b.right - EDGE_IN ? "e" : "";
  return [row + column, column, row].map((side) => handles.find((h) => h === side)).find(Boolean) ?? null;
}

function squareUnder(box: Bounds, handles: readonly ResizeHandle[], x: number, y: number): ResizeHandle | null {
  const inX = Math.min(HANDLE_REACH, (box.right - box.left) / 4);
  const inY = Math.min(HANDLE_REACH, (box.bottom - box.top) / 4);
  return handles.find((h) => {
    const p = handlePosition(box, h);
    return x - p.x <= (h.includes("w") ? inX : HANDLE_REACH) && p.x - x <= (h.includes("e") ? inX : HANDLE_REACH)
      && y - p.y <= (h.includes("n") ? inY : HANDLE_REACH) && p.y - y <= (h.includes("s") ? inY : HANDLE_REACH);
  }) ?? null;
}

interface BoxLimits { minWidth: number; minHeight: number; keepsRatio?: boolean }

export function resizeBox(ann: PageRect, handle: ResizeHandle, rotation: number, limits: BoxLimits): (pdfX: number, pdfY: number) => void {
  const side = onUprightPage(handle, rotation);
  const { x: left, y: bottom, width, height } = ann;
  const right = left + width, top = bottom + height;
  const keepsRatio = !!limits.keepsRatio && width > 0 && height > 0;

  return (pdfX, pdfY) => {
    if (side.includes("e")) ann.width = Math.max(limits.minWidth, pdfX - left);
    if (side.includes("w")) ann.width = Math.max(limits.minWidth, right - pdfX);
    if (side.includes("n")) ann.height = Math.max(limits.minHeight, pdfY - bottom);
    if (side.includes("s")) ann.height = Math.max(limits.minHeight, top - pdfY);
    if (keepsRatio) {
      const factor = Math.max(ann.width / width, ann.height / height);
      ann.width = width * factor;
      ann.height = height * factor;
    }
    if (side.includes("s")) ann.y = top - ann.height;
    if (side.includes("w")) ann.x = right - ann.width;
  };
}

export function framed<A>(rules: Pick<Place<A>, "bounds" | "handles" | "resizer">): Place<A> {
  return {
    bounds: rules.bounds,
    handles: rules.handles,
    resizer: rules.resizer,
    frame: FRAME,
    points: () => [],
    isUnder: (ann, x, y, view) => contains(grow(rules.bounds(ann, view), HIT_PAD), x, y),
    handleAt: (ann, x, y, view) =>
      squareUnder(grow(rules.bounds(ann, view), FRAME.pad), rules.handles(ann, view.rotation), x, y),
  };
}

export function boxPlace(handles: readonly ResizeHandle[] = CLOCKWISE, min = MIN_SIZE_PT, keepsRatio = false): Place<PageRect> {
  return framed<PageRect>({
    bounds: rectBounds,
    handles: () => handles,
    resizer: (ann, handle, rotation) => resizeBox(ann, handle, rotation, { minWidth: min, minHeight: min, keepsRatio }),
  });
}

export function drawTurned(page: PageCanvas, pdfX: number, pdfY: number, draw: (ctx: CanvasRenderingContext2D) => void): void {
  const { ctx, rotation } = page;
  const [x, y] = page.toCanvas(pdfX, pdfY);
  ctx.save();
  ctx.translate(x, y);
  if (rotation) ctx.rotate((rotation * Math.PI) / 180);
  draw(ctx);
  ctx.restore();
}
