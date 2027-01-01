import { defaultNoteLook, fontCss, rgbToCss, type NoteAnnotation, type RgbColor, type TextLook } from "./models";

export type NoteRect = { x: number; y: number; width: number; height: number };
export type NotePart = "fold" | "bar" | "body";

export const NOTE_W = 170;
export const NOTE_H = 110;
export const NOTE_MIN_W = 80;
export const NOTE_MIN_H = 50;
export const NOTE_PAD = 8;
export const NOTE_LINE = 1.2;
const BAR_H = 22;
const FOLD_W = 26;
const TITLE_X = 18;
const TITLE_SIZE = 10;
const RADIUS = 5;
const INK: RgbColor = { r: 38, g: 38, b: 38 };

export function noteLook(ann: NoteAnnotation): TextLook {
  const base = defaultNoteLook();
  return {
    color: { ...(ann.textColor ?? base.color) },
    fontSize: ann.fontSize ?? base.fontSize,
    bold: ann.bold ?? false,
    italic: ann.italic ?? false,
    underline: ann.underline ?? false,
    strikethrough: ann.strikethrough ?? false,
    fontFamily: ann.fontFamily ?? base.fontFamily,
    fontName: ann.fontName ?? null,
  };
}

export function setNoteLook(ann: NoteAnnotation, look: TextLook): void {
  ann.textColor = { ...look.color };
  ann.fontSize = look.fontSize;
  ann.bold = look.bold;
  ann.italic = look.italic;
  ann.underline = look.underline;
  ann.strikethrough = look.strikethrough;
  ann.fontFamily = look.fontFamily;
  if (look.fontName) ann.fontName = look.fontName;
  else delete ann.fontName;
}

export function lookFont(look: TextLook, scale: number): string {
  return `${look.italic ? "italic" : "normal"} ${look.bold ? "bold" : "normal"} ${look.fontSize * scale}px ${fontCss(look.fontFamily, look.fontName)}`;
}

const barHeight = (ann: NoteAnnotation): number => Math.min(BAR_H, ann.height);

export function noteRect(ann: NoteAnnotation): NoteRect {
  const height = ann.folded ? barHeight(ann) : ann.height;
  return { x: ann.x, y: ann.y + ann.height - height, width: ann.width, height };
}

const fromTop = (ann: NoteAnnotation, left: number, top: number, width: number, height: number): NoteRect =>
  ({ x: ann.x + left, y: ann.y + ann.height - top - height, width: Math.max(0, width), height: Math.max(0, height) });

export const foldRect = (ann: NoteAnnotation): NoteRect => fromTop(ann, ann.width - FOLD_W, 0, FOLD_W, barHeight(ann));
export const titleRect = (ann: NoteAnnotation): NoteRect => fromTop(ann, TITLE_X, 3, ann.width - TITLE_X - FOLD_W, barHeight(ann) - 6);
export const bodyRect = (ann: NoteAnnotation): NoteRect => fromTop(ann, 0, barHeight(ann), ann.width, ann.height - barHeight(ann));

export function notePartAt(ann: NoteAnnotation, pdfX: number, pdfY: number): NotePart {
  const bar = barHeight(ann);
  if (!ann.folded && ann.y + ann.height - pdfY > bar) return "body";
  return pdfX > ann.x + ann.width - FOLD_W ? "fold" : "bar";
}

export function noteHeading(ann: NoteAnnotation): string {
  return ann.title || (ann.folded ? ann.content.split("\n").find((line) => line.trim())?.trim() ?? "" : "");
}

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const result: string[] = [];
  for (const para of text.split("\n")) {
    if (!para) { result.push(""); continue; }
    let line = "";
    for (const word of para.split(" ")) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(candidate).width > maxWidth) {
        result.push(line);
        line = word;
      } else {
        line = candidate;
      }
    }
    result.push(line);
  }
  return result;
}

const shade = (c: RgbColor, by: number): string => rgbToCss({ r: c.r * by, g: c.g * by, b: c.b * by });

function roundedBox(ctx: CanvasRenderingContext2D, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(radius, 0);
  ctx.arcTo(w, 0, w, h, radius);
  ctx.arcTo(w, h, 0, h, radius);
  ctx.arcTo(0, h, 0, 0, radius);
  ctx.arcTo(0, 0, w, 0, radius);
  ctx.closePath();
}

function fitted(ctx: CanvasRenderingContext2D, text: string, room: number): string {
  if (ctx.measureText(text).width <= room) return text;
  let end = text.length;
  while (end > 0 && ctx.measureText(`${text.slice(0, end).trimEnd()}…`).width > room) end--;
  return `${text.slice(0, end).trimEnd()}…`;
}

export interface NotePaint {
  scale: number;
  open: number;
  lifted: boolean;
  scroll: number;
  hides: "title" | "body" | null;
  placeholder: string;
}

export function paintNote(ctx: CanvasRenderingContext2D, ann: NoteAnnotation, paint: NotePaint): number {
  const s = paint.scale;
  const w = ann.width * s;
  const bar = barHeight(ann) * s;
  const h = bar + (ann.height * s - bar) * paint.open;

  ctx.save();
  ctx.shadowColor = paint.lifted ? "rgba(0,0,0,0.34)" : "rgba(0,0,0,0.18)";
  ctx.shadowBlur = (paint.lifted ? 14 : 5) * (window.devicePixelRatio || 1);
  ctx.shadowOffsetY = (paint.lifted ? 5 : 1) * (window.devicePixelRatio || 1);
  ctx.fillStyle = rgbToCss(ann.color);
  roundedBox(ctx, w, h, RADIUS * s);
  ctx.fill();
  ctx.restore();

  ctx.save();
  roundedBox(ctx, w, h, RADIUS * s);
  ctx.clip();
  ctx.fillStyle = shade(ann.color, 0.92);
  ctx.fillRect(0, 0, w, bar);

  ctx.fillStyle = "rgba(38, 38, 38, 0.5)";
  for (const dx of [8, 11.5]) for (const dy of [-4, 0, 4]) {
    ctx.beginPath();
    ctx.arc(dx * s, bar / 2 + dy * s, 0.9 * s, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.textAlign = "left";
  const heading = noteHeading(ann);
  const room = (ann.width - TITLE_X - FOLD_W) * s;
  if (paint.hides !== "title" && room > 0) {
    ctx.fillStyle = heading ? rgbToCss(INK) : "rgba(38, 38, 38, 0.45)";
    ctx.font = `600 ${TITLE_SIZE * s}px ${fontCss("helvetica")}`;
    ctx.fillText(fitted(ctx, heading || paint.placeholder, room), TITLE_X * s, bar / 2 + TITLE_SIZE * 0.35 * s);
  }

  const cx = (ann.width - FOLD_W / 2) * s, cy = bar / 2;
  const tip = (1 - 2 * paint.open) * 1.8 * s;
  ctx.strokeStyle = "rgba(38, 38, 38, 0.75)";
  ctx.lineWidth = 1.5 * s;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(cx - 3.4 * s, cy - tip);
  ctx.lineTo(cx, cy + tip);
  ctx.lineTo(cx + 3.4 * s, cy - tip);
  ctx.stroke();

  let textHeight = 0;
  if (paint.hides !== "body" && paint.open > 0 && ann.content) textHeight = paintBody(ctx, ann, paint, bar);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = shade(ann.color, 0.82);
  ctx.lineWidth = 0.75 * s;
  roundedBox(ctx, w, h, RADIUS * s);
  ctx.stroke();
  ctx.restore();
  return textHeight;
}

function paintBody(ctx: CanvasRenderingContext2D, ann: NoteAnnotation, paint: NotePaint, bar: number): number {
  const s = paint.scale;
  const look = noteLook(ann);
  const inner = { w: (ann.width - 2 * NOTE_PAD) * s, h: (ann.height - barHeight(ann) - 2 * NOTE_PAD) * s };
  ctx.font = lookFont(look, s);
  const lines = wrapLines(ctx, ann.content, inner.w);
  const line = look.fontSize * NOTE_LINE;
  const textHeight = lines.length * line;
  const most = Math.max(0, textHeight - inner.h / s);
  const scroll = Math.min(paint.scroll, most);
  const top = bar + NOTE_PAD * s;
  if (most > 0 && inner.h > 0) {
    const thumb = Math.max(8 * s, inner.h * (inner.h / (textHeight * s)));
    ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx.fillRect((ann.width - 5) * s, top + (inner.h - thumb) * (scroll / most), 2 * s, thumb);
  }
  ctx.beginPath();
  ctx.rect(0, top - 1, ann.width * s, inner.h + NOTE_PAD * s * 0.5);
  ctx.clip();
  ctx.fillStyle = rgbToCss(look.color);
  lines.forEach((text, i) => {
    const y = top + (i * line - scroll + look.fontSize) * s;
    ctx.fillText(text, NOTE_PAD * s, y);
    const rule = (above: number): void => ctx.fillRect(NOTE_PAD * s, y - look.fontSize * above * s, ctx.measureText(text).width, Math.max(1, look.fontSize * 0.06 * s));
    if (look.underline && text) rule(-0.12);
    if (look.strikethrough && text) rule(0.3);
  });
  return textHeight;
}

export function noteMaxScroll(ann: NoteAnnotation, textHeight: number): number {
  return ann.folded ? 0 : Math.max(0, textHeight - (ann.height - barHeight(ann) - 2 * NOTE_PAD));
}
