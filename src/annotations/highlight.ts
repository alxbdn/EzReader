import { HIGHLIGHT_PRESETS, rgbToCss, type HighlightAnnotation } from "../models";
import { boxPlace, contains, grow, rectBounds } from "./box";
import type { AnnotationKind, PageCanvas } from "./kind";

const HIT_PAD = 3;

function drawLines(ann: HighlightAnnotation, page: PageCanvas): void {
  const { ctx, scale } = page;
  ctx.save();
  ctx.globalAlpha = ann.opacity;
  ctx.strokeStyle = rgbToCss(ann.color);
  ctx.lineCap = "round";
  for (const r of ann.rects) {
    const { left, top, right, bottom } = rectBounds(r, page);
    const height = bottom - top;
    const y = ann.style === "underline" ? bottom - Math.max(1, height * 0.12) : top + height * 0.52;
    ctx.lineWidth = Math.max(1.25, Math.min(3 * scale, height * 0.1));
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawTint(ann: HighlightAnnotation, page: PageCanvas): void {
  const ctx = page.underText ?? page.ctx;
  ctx.save();
  ctx.globalAlpha = ann.opacity;
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = rgbToCss(ann.color);
  for (const r of ann.rects) {
    const { left, top, right, bottom } = rectBounds(r, page);
    ctx.fillRect(left, top, right - left, bottom - top);
  }
  ctx.restore();
}

export const highlight: AnnotationKind<HighlightAnnotation> = {
  ...boxPlace([]),
  frame: { pad: 2, color: "#4f46e5", dash: [] },
  isUnder: (ann, x, y, view) => ann.rects.some((r) => contains(grow(rectBounds(r, view), HIT_PAD), x, y)),
  draw: (ann, page) => {
    if (ann.style === "underline" || ann.style === "strikeout") drawLines(ann, page);
    else drawTint(ann, page);
  },
  copies: () => "words",
  style: {
    presets: HIGHLIGHT_PRESETS,
    panel: () => "highlight",
    color: (ann) => ann.color,
    read: (ann) => ({
      highlightColor: { ...ann.color },
      highlightOpacity: ann.opacity,
      highlightStyle: ann.style ?? "highlight",
    }),
    write: (ann, style) => {
      ann.color = { ...style.highlightColor };
      ann.opacity = style.highlightOpacity;
      if (style.highlightStyle === "highlight") delete ann.style;
      else ann.style = style.highlightStyle;
    },
  },
};
