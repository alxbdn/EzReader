import type { RedactAnnotation } from "../models";
import { around, boxPlace, CLOCKWISE, framed, rectBounds } from "./box";
import type { AnnotationKind, PageCanvas } from "./kind";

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

function tracePath(ann: RedactAnnotation, page: PageCanvas): void {
  const { ctx } = page;
  const { left, top, right, bottom } = rectBounds(ann, page);
  const w = right - left, h = bottom - top;
  ctx.beginPath();
  if (ann.shape === "ellipse") {
    ctx.ellipse(left + w / 2, top + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if ((ann.shape === "lasso" || ann.shape === "poly") && ann.points && ann.points.length > 2) {
    outlineOf(ann).forEach(([px, py], i) => {
      const [x, y] = page.toCanvas(px, py);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    });
    ctx.closePath();
  } else {
    ctx.rect(left, top, w, h);
  }
}

export const redact: AnnotationKind<RedactAnnotation> = {
  ...framed<RedactAnnotation>({
    ...boxPlace(),
    handles: (ann) => (ann.shape === "poly" ? [] : CLOCKWISE),
  }),
  points: (ann) => (ann.shape === "poly" ? outlineOf(ann) : []),
  draw: (ann, page) => {
    const { ctx } = page;
    tracePath(ann, page);
    ctx.fillStyle = "#000";
    ctx.fill();
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  },
  copies: () => null,
  style: null,
};
