import { rgbToCss, STAMP_PRESETS, type StampAnnotation } from "../models";
import { STAMP_OUTLINES } from "../stamp-marks";
import { boxPlace, CORNERS } from "./box";
import type { AnnotationKind } from "./kind";

export const MIN_MARK_MM = 1;
const MIN_MARK_PT = (MIN_MARK_MM * 72) / 25.4;

export const stamp: AnnotationKind<StampAnnotation> = {
  ...boxPlace(CORNERS, MIN_MARK_PT, true),
  draw: (ann, page) => {
    const { ctx } = page;
    ctx.save();
    ctx.fillStyle = rgbToCss(ann.color);
    ctx.beginPath();
    for (const outline of STAMP_OUTLINES[ann.mark]) {
      outline.forEach(([u, v], i) => {
        const [x, y] = page.toCanvas(ann.x + u * ann.width, ann.y + v * ann.height);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  },
  copies: () => "mark",
  style: {
    presets: STAMP_PRESETS,
    panel: () => "stamp",
    color: (ann) => ann.color,
    read: (ann) => ({ stampColor: { ...ann.color } }),
    write: (ann, style) => { ann.color = { ...style.stampColor }; },
  },
};
