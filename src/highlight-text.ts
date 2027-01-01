import type { PDFPageProxy } from "pdfjs-dist";
import type { HighlightAnnotation } from "./models";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Glyph {
  text: string;
  box: Box;
}

const inside = (x: number, y: number, boxes: Box[]) =>
  boxes.some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);

export function joinGlyphs(glyphs: Glyph[], boxes: Box[]): string {
  let out = "";
  let prev: Box | null = null;
  for (const g of glyphs) {
    const { box } = g;
    if (!inside((box.left + box.right) / 2, (box.top + box.bottom) / 2, boxes)) continue;
    if (prev) {
      const h = Math.max(1, Math.min(box.bottom - box.top, prev.bottom - prev.top));
      const sameLine = Math.abs((box.top + box.bottom) / 2 - (prev.top + prev.bottom) / 2) < h / 2;
      if (!sameLine) out = out.replace(/ +$/, "") + "\n";
      else if (box.left - prev.right > h * 0.25 && !/\s$/.test(out) && !/^\s/.test(g.text)) out += " ";
    }
    out += g.text;
    prev = box;
  }
  return out.replace(/ +$/gm, "").trim();
}

function glyphsOf(span: HTMLElement): Glyph[] {
  const node = span.firstChild;
  const whole = span.getBoundingClientRect();
  const box = { left: whole.left, top: whole.top, right: whole.right, bottom: whole.bottom };
  if (!(node instanceof Text) || typeof document.createRange !== "function") return [{ text: span.textContent ?? "", box }];
  const range = document.createRange();
  if (typeof range.getBoundingClientRect !== "function") return [{ text: node.data, box }];
  const out: Glyph[] = [];
  for (let i = 0; i < node.data.length; i++) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getBoundingClientRect();
    out.push({ text: node.data[i]!, box: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
  }
  return out;
}

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

export function textUnder(layer: HTMLElement, boxes: Box[]): string {
  const glyphs: Glyph[] = [];
  for (const span of Array.from(layer.querySelectorAll<HTMLElement>("span"))) {
    const r = span.getBoundingClientRect();
    if (!boxes.some((b) => overlaps({ left: r.left, top: r.top, right: r.right, bottom: r.bottom }, b))) continue;
    glyphs.push(...glyphsOf(span));
  }
  return joinGlyphs(glyphs, boxes);
}

const DESCENT = 0.2;

type Measure = (text: string) => number;

function textMeasure(): Measure {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return (text) => text.length;
  ctx.font = "100px sans-serif";
  return (text) => ctx.measureText(text).width;
}

const around = (points: [number, number][]): Box => ({
  left: Math.min(...points.map((p) => p[0])),
  right: Math.max(...points.map((p) => p[0])),
  top: Math.min(...points.map((p) => p[1])),
  bottom: Math.max(...points.map((p) => p[1])),
});

interface Run { ux: number; uy: number; boxes: Box[]; glyphs: Glyph[] }

export async function highlightedText(page: PDFPageProxy, rects: HighlightAnnotation["rects"]): Promise<string> {
  const measure = textMeasure();
  const runs: Run[] = [];
  const along = (ux: number, uy: number): Run => {
    const last = runs[runs.length - 1];
    if (last && Math.hypot(last.ux - ux, last.uy - uy) < 0.01) return last;
    const turned = (x: number, y: number): [number, number] => [x * ux + y * uy, x * uy - y * ux];
    const boxes = rects.map((r) => around([
      turned(r.x, r.y), turned(r.x + r.width, r.y), turned(r.x, r.y + r.height), turned(r.x + r.width, r.y + r.height),
    ]));
    const run = { ux, uy, boxes, glyphs: [] };
    runs.push(run);
    return run;
  };
  for (const item of (await page.getTextContent()).items) {
    if (!("str" in item) || !item.str) continue;
    const [a, b, , , x, y] = item.transform as [number, number, number, number, number, number];
    const size = Math.hypot(a, b);
    if (!size) continue;
    const run = along(a / size, b / size);
    const start = x * run.ux + y * run.uy;
    const baseline = x * run.uy - y * run.ux;
    const part = (from: number, to: number): Box => ({
      left: start + from, right: start + to, top: baseline - (1 - DESCENT) * size, bottom: baseline + DESCENT * size,
    });
    const whole = part(0, item.width);
    if (!run.boxes.some((box) => overlaps(whole, box))) continue;
    const scale = item.width / (measure(item.str) || 1);
    let from = 0;
    for (let i = 0; i < item.str.length; i++) {
      const to = measure(item.str.slice(0, i + 1)) * scale;
      run.glyphs.push({ text: item.str[i]!, box: part(from, to) });
      from = to;
    }
  }
  return runs.map((run) => joinGlyphs(run.glyphs, run.boxes)).filter(Boolean).join("\n");
}
