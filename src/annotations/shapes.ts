import { buildRibbonPolygon } from "../ink-geometry";
import {
  INK_PRESETS, rgbToCss,
  type ActiveToolState, type CircleAnnotation, type InkAnnotation, type RectAnnotation, type ShapeLook,
} from "../models";
import type { DrawnAnnotation } from "../strokes";
import { boxPlace, rectBounds } from "./box";
import type { AnnotationKind, PageCanvas, StrokeShape, StyleOptions } from "./kind";
import { drawShape } from "./stroke-paint";

function readStroke(ann: DrawnAnnotation): Partial<ActiveToolState> {
  return {
    shapeColor: { ...ann.color },
    strokeWidth: ann.strokeWidth,
    fillColor: ann.fillColor ? { ...ann.fillColor } : null,
    opacity: ann.opacity ?? 1,
  };
}

function writeStroke(ann: DrawnAnnotation, style: ActiveToolState, strokeWidth: number): void {
  ann.color = { ...style.shapeColor };
  ann.strokeWidth = strokeWidth;
  ann.fillColor = style.fillColor ? { ...style.fillColor } : null;
  ann.opacity = style.opacity;
}

function setLook(ann: DrawnAnnotation, look: ShapeLook): void {
  if (look === "clean") delete ann.look;
  else ann.look = look;
}

const closedShapeStyle = (shape: StrokeShape): StyleOptions<RectAnnotation | CircleAnnotation> => ({
  presets: INK_PRESETS,
  panel: () => "shape",
  shape: () => shape,
  color: (ann) => ann.color,
  read: (ann) => ({ ...readStroke(ann), look: ann.look ?? "clean" }),
  write: (ann, style) => {
    writeStroke(ann, style, style.strokeWidth);
    setLook(ann, style.look);
  },
});

export const rect: AnnotationKind<RectAnnotation> = {
  ...boxPlace(),
  draw: (ann, page) => drawShape(ann, page, () => {
    const { ctx, scale } = page;
    const { left, top, right, bottom } = rectBounds(ann, page);
    if (ann.fillColor) {
      ctx.fillStyle = rgbToCss(ann.fillColor);
      ctx.fillRect(left, top, right - left, bottom - top);
    }
    if (ann.strokeWidth > 0) {
      ctx.strokeStyle = rgbToCss(ann.color);
      ctx.lineWidth = ann.strokeWidth * scale;
      ctx.strokeRect(left, top, right - left, bottom - top);
    }
  }),
  copies: () => "mark",
  style: closedShapeStyle("rect"),
};

export const circle: AnnotationKind<CircleAnnotation> = {
  ...boxPlace(),
  draw: (ann, page) => drawShape(ann, page, () => {
    const { ctx, scale } = page;
    const { left, top, right, bottom } = rectBounds(ann, page);
    ctx.beginPath();
    ctx.ellipse((left + right) / 2, (top + bottom) / 2, (right - left) / 2, (bottom - top) / 2, 0, 0, Math.PI * 2);
    if (ann.fillColor) {
      ctx.fillStyle = rgbToCss(ann.fillColor);
      ctx.fill();
    }
    if (ann.strokeWidth > 0) {
      ctx.strokeStyle = rgbToCss(ann.color);
      ctx.lineWidth = ann.strokeWidth * scale;
      ctx.stroke();
    }
  }),
  copies: () => "mark",
  style: closedShapeStyle("circle"),
};

function drawPen(ann: InkAnnotation, page: PageCanvas): void {
  const { ctx, scale } = page;
  const pts = ann.points.map(([u, v]) => page.toCanvas(ann.x + u * ann.width, ann.y + v * ann.height));
  if (pts.length < 2) return;
  const lineWidth = Math.max(0.5, ann.strokeWidth * scale);
  const calligraphy = !!ann.calligraphy;
  if (calligraphy || (ann.pressures && ann.pressures.length === pts.length)) {
    const poly = buildRibbonPolygon(pts, lineWidth, ann.pressures, calligraphy);
    if (poly.length >= 3) {
      ctx.save();
      ctx.fillStyle = rgbToCss(ann.color);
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
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = rgbToCss(ann.color);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) ctx.lineTo(x, y);
  if (ann.fillColor) {
    ctx.closePath();
    ctx.fillStyle = rgbToCss(ann.fillColor);
    ctx.fill();
  }
  if (ann.strokeWidth > 0) ctx.stroke();
  ctx.restore();
}

export const ink: AnnotationKind<InkAnnotation> = {
  ...boxPlace(),
  draw: (ann, page) => drawShape(ann, page, () => drawPen(ann, page)),
  copies: () => "mark",
  style: {
    presets: INK_PRESETS,
    panel: () => "shape",
    shape: (ann) => (ann.arrow ? "arrow" : "ink"),
    color: (ann) => ann.color,
    read: (ann) => ({
      ...readStroke(ann),
      ...(ann.arrow ? { look: ann.look ?? "clean" } : { brush: ann.brush ?? "pen" }),
    }),
    write: (ann, style) => {
      writeStroke(ann, style, Math.max(1, style.strokeWidth));
      if (ann.arrow) setLook(ann, style.look);
      else if (style.brush === "pen") delete ann.brush;
      else ann.brush = style.brush;
    },
  },
};
