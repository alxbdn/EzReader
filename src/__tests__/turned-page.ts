import type { PageView } from "../annotations/kind";

export const PAGE_W = 600, PAGE_H = 800;

type Turn = (x: number, y: number) => [number, number];

export function turnedPage(rotation = 0, scale = 1): PageView & { toPdf: Turn } {
  const to: Record<number, Turn> = {
    0: (x, y) => [x, PAGE_H - y], 90: (x, y) => [y, x], 180: (x, y) => [PAGE_W - x, y], 270: (x, y) => [PAGE_H - y, PAGE_W - x],
  };
  const back: Record<number, Turn> = {
    0: (x, y) => [x, PAGE_H - y], 90: (x, y) => [y, x], 180: (x, y) => [PAGE_W - x, y], 270: (x, y) => [PAGE_W - y, PAGE_H - x],
  };
  return {
    scale, rotation, textLineCount: () => 2,
    toCanvas: (x, y) => { const [a, b] = to[rotation](x, y); return [a * scale, b * scale]; },
    toPdf: (x, y) => back[rotation](x / scale, y / scale),
  };
}
