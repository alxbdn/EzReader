import { rgbToCss } from "../models";
import { drawingOf, type Drawn, type DrawnAnnotation } from "../strokes";
import type { PageCanvas } from "./kind";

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

function placeStrokes(ann: DrawnAnnotation, drawing: Drawn[], page: PageCanvas): void {
  const top = ann.y + ann.height;
  const [ox, oy] = page.toCanvas(ann.x, top);
  const [rx, ry] = page.toCanvas(ann.x + 1, top);
  const [dx, dy] = page.toCanvas(ann.x, top - 1);
  const place = (ctx: CanvasRenderingContext2D): void => ctx.transform(rx - ox, ry - oy, dx - ox, dy - oy, ox, oy);
  const { ctx } = page;
  const shared = ctx.globalAlpha;
  if (shared >= 1 || (drawing.length === 1 && !(drawing[0].fill && drawing[0].stroke))) {
    ctx.save();
    place(ctx);
    paintStrokes(ctx, drawing, shared);
    ctx.restore();
    return;
  }
  const layer = document.createElement("canvas");
  layer.width = ctx.canvas.width;
  layer.height = ctx.canvas.height;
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

export function drawShape(ann: DrawnAnnotation, page: PageCanvas, drawPlain: () => void): void {
  if (ann.opacity != null) page.ctx.globalAlpha = Math.max(0, Math.min(1, ann.opacity));
  const drawing = drawingOf(ann);
  if (drawing) placeStrokes(ann, drawing, page);
  else drawPlain();
}
