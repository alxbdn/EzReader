import { fontCss, INK_PRESETS, rgbToCss, type ActiveToolState, type TextAnnotation, type TextCover } from "../models";
import { wrapLines } from "../sticky-note";
import { around, drawTurned, framed, MIN_SIZE_PT, onUprightPage, rectBounds, sideHandles } from "./box";
import type { AnnotationKind, PageCanvas } from "./kind";

export type TextStyle = Pick<TextAnnotation, "color" | "fontSize" | "bold" | "italic" | "underline" | "strikethrough" | "fontFamily" | "backgroundColor">
  & { fontName?: string | null; alignment?: TextAnnotation["alignment"] };

export function readTextStyle(st: TextStyle): Partial<ActiveToolState> {
  return {
    color: { ...st.color },
    fontFamily: st.fontFamily ?? "helvetica",
    fontName: st.fontName ?? null,
    fontSize: st.fontSize,
    bold: st.bold,
    italic: st.italic,
    underline: st.underline,
    strikethrough: st.strikethrough ?? false,
    ...(st.alignment !== undefined ? { alignment: st.alignment } : {}),
    ...(st.backgroundColor !== undefined ? { textBackground: st.backgroundColor ? { ...st.backgroundColor } : null } : {}),
  };
}

const textFont = (ann: TextAnnotation, scale: number): string =>
  `${ann.italic ? "italic" : "normal"} ${ann.bold ? "bold" : "300"} ${ann.fontSize * scale}px ${fontCss(ann.fontFamily, ann.fontName)}`;

export function countTextLines(ctx: CanvasRenderingContext2D, ann: TextAnnotation, scale: number): number {
  const saved = ctx.font;
  ctx.font = textFont(ann, scale);
  const count = wrapLines(ctx, ann.content, ann.width * scale).length;
  ctx.font = saved;
  return count;
}

export function drawCover(cover: TextCover, page: PageCanvas): void {
  const { left, top, right, bottom } = rectBounds(cover, page);
  page.ctx.fillStyle = rgbToCss(cover.color);
  page.ctx.fillRect(left, top, right - left, bottom - top);
}

function drawLetters(ctx: CanvasRenderingContext2D, ann: TextAnnotation, scale: number): void {
  const size = ann.fontSize * scale;
  const maxW = ann.width * scale;
  const lineH = size * 1.2;
  ctx.font = textFont(ann, scale);
  const lines = wrapLines(ctx, ann.content, maxW);
  if (ann.backgroundColor) {
    const top = -(size * 0.95 + 2 * scale);
    const bottom = (lines.length - 1) * lineH + size * 0.3 + 2 * scale;
    ctx.fillStyle = rgbToCss(ann.backgroundColor);
    ctx.fillRect(-3 * scale, top, maxW + 6 * scale, bottom - top);
  }
  ctx.fillStyle = rgbToCss(ann.color);
  ctx.textAlign = ann.alignment;
  const x = ann.alignment === "left" ? 0 : ann.alignment === "right" ? maxW : maxW / 2;
  lines.forEach((line, i) => {
    const y = i * lineH;
    ctx.fillText(line, x, y);
    for (const above of [...(ann.underline ? [-0.12] : []), ...(ann.strikethrough ? [0.3] : [])]) {
      const width = ctx.measureText(line).width;
      const ruleY = y - size * above;
      const startX = ann.alignment === "left" ? 0 : ann.alignment === "right" ? x - width : x - width / 2;
      ctx.strokeStyle = rgbToCss(ann.color);
      ctx.lineWidth = Math.max(1, size * 0.05);
      ctx.beginPath();
      ctx.moveTo(startX, ruleY);
      ctx.lineTo(startX + width, ruleY);
      ctx.stroke();
    }
  });
}

export const text: AnnotationKind<TextAnnotation> = {
  ...framed<TextAnnotation>({
    bounds: (ann, view) => {
      const [x, y] = view.toCanvas(ann.x, ann.y);
      const size = ann.fontSize * view.scale;
      const width = ann.width * view.scale;
      const top = -2 - size, bottom = view.textLineCount(ann) * size * 1.2 + 2;
      const angle = (view.rotation * Math.PI) / 180;
      const cos = Math.round(Math.cos(angle)), sin = Math.round(Math.sin(angle));
      return around(([[0, top], [width, top], [width, bottom], [0, bottom]] as const)
        .map(([dx, dy]) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos] as const));
    },
    handles: (_ann, rotation) => sideHandles(rotation),
    resizer: (ann, handle, rotation) => {
      const side = onUprightPage(handle, rotation);
      const left = ann.x, right = ann.x + ann.width;
      return (pdfX) => {
        if (side.includes("e")) ann.width = Math.max(MIN_SIZE_PT, pdfX - left);
        if (side.includes("w")) {
          ann.width = Math.max(MIN_SIZE_PT, right - pdfX);
          ann.x = right - ann.width;
        }
      };
    },
  }),
  draw: (ann, page) => {
    if (ann.cover) drawCover(ann.cover, page);
    drawTurned(page, ann.x, ann.y, (ctx) => drawLetters(ctx, ann, page.scale));
  },
  copies: (ann) => (ann.cover ? null : "mark"),
  style: {
    presets: INK_PRESETS,
    panel: () => "text",
    color: (ann) => ann.color,
    read: readTextStyle,
    write: (ann, style, measure) => {
      ann.color = { ...style.color };
      ann.backgroundColor = style.textBackground ? { ...style.textBackground } : null;
      ann.fontFamily = style.fontFamily;
      if (style.fontName) ann.fontName = style.fontName;
      else delete ann.fontName;
      ann.fontSize = style.fontSize;
      ann.bold = style.bold;
      ann.italic = style.italic;
      ann.underline = style.underline;
      if (style.strikethrough) ann.strikethrough = true;
      else delete ann.strikethrough;
      ann.alignment = style.alignment;
      if (ann.cover && measure.fitTextWidth) ann.width = Math.max(1, measure.fitTextWidth(ann));
    },
  },
};
