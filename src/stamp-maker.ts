import type { RgbColor } from "./models";
import { warpToRect, type Pixels, type Point, type Quad } from "./page-adjustment";

export type { Pixels };

export const STAMP_MAX_SIDE = 600;
export const DEFAULT_CUTOUT = 50;

const MAX_DIST = Math.sqrt(3 * 255 * 255);

export function hasTransparency(px: Pixels): boolean {
  const { data } = px;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 250) clear++;
  return clear > (data.length / 4) * 0.01;
}

function middleColor(px: Pixels, ring: number): RgbColor | null {
  const { data, width: w, height: h } = px;
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  const take = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 250) return;
    rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < ring || y < ring || x >= w - ring || y >= h - ring) take(x, y);
    }
  }
  if (rs.length === 0) return null;
  const median = (a: number[]) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  return { r: median(rs), g: median(gs), b: median(bs) };
}

export function paperColor(px: Pixels): RgbColor | null {
  return middleColor(px, Math.max(1, Math.round(Math.min(px.width, px.height) * 0.04)));
}

export function croppedPaper(px: Pixels): RgbColor | null {
  const edge = paperColor(px), all = middleColor(px, Math.max(px.width, px.height));
  if (!edge || !all) return edge ?? all;
  const light = (c: RgbColor) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  return light(all) > light(edge) ? all : edge;
}

export function cutOut(px: Pixels, paper: RgbColor, strength: number): void {
  const { data } = px;
  const s = Math.min(100, Math.max(0, strength)) / 100;
  const lo = (0.03 + s * 0.32) * MAX_DIST;
  const hi = lo + (0.08 + s * 0.12) * MAX_DIST;
  for (let i = 0; i < data.length; i += 4) {
    const dr = data[i] - paper.r, dg = data[i + 1] - paper.g, db = data[i + 2] - paper.b;
    const d = Math.sqrt(dr * dr + dg * dg + db * db);
    const a = d <= lo ? 0 : d >= hi ? 1 : (d - lo) / (hi - lo);
    if (a > 0 && a < 1) {
      const k = Math.max(a, d / MAX_DIST);
      data[i] = paper.r + dr / k;
      data[i + 1] = paper.g + dg / k;
      data[i + 2] = paper.b + db / k;
    }
    data[i + 3] = Math.round(data[i + 3] * a);
  }
}

export function recolor(px: Pixels, color: RgbColor): void {
  const { data } = px;
  const lum = (i: number) => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  const seen: number[] = [];
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 64) seen.push(lum(i));
  seen.sort((a, b) => a - b);
  const pick = (q: number) => (seen.length ? seen[Math.floor((seen.length - 1) * q)] : 0);
  const light = pick(0.99);
  const mid = (pick(0.01) + light) / 2;
  const inks = seen.filter((v) => v < mid);
  const dark = inks.length ? inks[Math.floor(inks.length / 2)] : light;
  const range = light - dark;
  for (let i = 0; i < data.length; i += 4) {
    if (range >= 48) {
      const ink = Math.min(1, Math.max(0, (light - lum(i)) / range));
      data[i + 3] = Math.round(data[i + 3] * ink);
    }
    data[i] = color.r;
    data[i + 1] = color.g;
    data[i + 2] = color.b;
  }
}

export function visibleBounds(px: Pixels): { x: number; y: number; w: number; h: number } | null {
  const { data, width: w, height: h } = px;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function fitScale(w: number, h: number, max = STAMP_MAX_SIDE): number {
  return Math.min(1, max / Math.max(w, h, 1));
}

export interface StampSettings {
  cutout: number | null;
  color: RgbColor | null;
}

export type StampPicture = CanvasImageSource & { width: number; height: number };

export function regionSize(q: Quad): { w: number; h: number } {
  const side = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  return { w: Math.max(side(q[0], q[1]), side(q[3], q[2])), h: Math.max(side(q[0], q[3]), side(q[1], q[2])) };
}

export function isUpright(q: Quad): boolean {
  const same = (a: number, b: number) => Math.abs(a - b) < 0.01;
  return same(q[0][0], q[3][0]) && same(q[1][0], q[2][0]) && same(q[0][1], q[1][1]) && same(q[3][1], q[2][1]);
}

export function regionPixels(img: StampPicture, q: Quad, max = STAMP_MAX_SIDE): Pixels | null {
  const { w, h } = regionSize(q);
  const k = fitScale(w, h, max);
  const width = Math.max(1, Math.round(w * k)), height = Math.max(1, Math.round(h * k));
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  const bw = Math.max(...xs) - x0, bh = Math.max(...ys) - y0;
  const upright = isUpright(q);
  const c = document.createElement("canvas");
  c.width = upright ? width : Math.max(1, Math.ceil(bw * k));
  c.height = upright ? height : Math.max(1, Math.ceil(bh * k));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.imageSmoothingQuality = "high";
  const kx = c.width / bw, ky = c.height / bh;
  ctx.drawImage(img, -x0 * kx, -y0 * ky, img.width * kx, img.height * ky);
  const px: Pixels = { data: ctx.getImageData(0, 0, c.width, c.height).data, width: c.width, height: c.height };
  c.width = c.height = 0;
  if (upright) return px;
  return warpToRect(px, q.map(([x, y]): Point => [(x - x0) * kx, (y - y0) * ky]) as Quad, width, height, true);
}

export function makeStamp(img: StampPicture, settings: StampSettings, region: Quad | null = null): HTMLCanvasElement | null {
  const px = regionPixels(img, region ?? [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]]);
  if (!px) return null;
  if (settings.cutout !== null) {
    const paper = region ? croppedPaper(px) : paperColor(px);
    if (paper) cutOut(px, paper, settings.cutout);
  }
  if (settings.color) recolor(px, settings.color);
  const box = visibleBounds(px);
  if (!box) return null;
  const out = document.createElement("canvas");
  out.width = box.w;
  out.height = box.h;
  const id = new ImageData(px.width, px.height);
  id.data.set(px.data);
  out.getContext("2d")!.putImageData(id, -box.x, -box.y);
  return out;
}

export function tintedPng(img: HTMLImageElement, color: RgbColor): string | null {
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const ctx = c.getContext("2d");
  if (!ctx || c.width === 0) return null;
  ctx.drawImage(img, 0, 0);
  const px = ctx.getImageData(0, 0, c.width, c.height);
  recolor(px, color);
  ctx.putImageData(px, 0, 0);
  return c.toDataURL("image/png").split(",")[1] ?? null;
}
