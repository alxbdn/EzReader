export interface CropRect { l: number; t: number; r: number; b: number }
export type CropHandle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "move";
export const CROP_HANDLES: CropHandle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export function dragRect(start: CropRect, handle: CropHandle, dx: number, dy: number, min: number): CropRect {
  const c = { ...start };
  if (handle === "move") {
    const w = start.r - start.l, h = start.b - start.t;
    c.l = Math.min(1 - w, Math.max(0, start.l + dx));
    c.r = c.l + w;
    c.t = Math.min(1 - h, Math.max(0, start.t + dy));
    c.b = c.t + h;
    return c;
  }
  if (handle.includes("w")) c.l = Math.min(start.r - min, Math.max(0, start.l + dx));
  if (handle.includes("e")) c.r = Math.max(start.l + min, Math.min(1, start.r + dx));
  if (handle.includes("n")) c.t = Math.min(start.b - min, Math.max(0, start.t + dy));
  if (handle.includes("s")) c.b = Math.max(start.t + min, Math.min(1, start.b + dy));
  return c;
}
