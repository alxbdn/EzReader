import type { Pixels, Point, Quad } from "./page-adjustment";
import { croppedPaper } from "./stamp-maker";

const RAD = Math.PI / 180;
const MAX_ANGLE = 20;
const MIN_FRAME_AREA = 0.05;
const MAX_FRAME_FILL = 0.6;
const MIN_INLIERS = 0.6;
const MAX_SLOPE = 0.4;
const CLEAR_ANGLE = 2;

export function isConvex(q: Quad): boolean {
  return q.every((a, i) => {
    const b = q[(i + 1) % 4]!, c = q[(i + 2) % 4]!;
    return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > 0;
  });
}

function inkMask(px: Pixels): Uint8Array {
  const { data, width: w, height: h } = px;
  const mask = new Uint8Array(w * h);
  const paper = croppedPaper(px);
  const far = new Float32Array(w * h);
  for (let i = 0; i < far.length; i++) {
    const o = i * 4;
    far[i] = paper
      ? (data[o + 3]! / 255) * (Math.abs(data[o]! - paper.r) + Math.abs(data[o + 1]! - paper.g) + Math.abs(data[o + 2]! - paper.b))
      : data[o + 3]! * 3;
  }
  const limit = Math.max(90, 0.45 * Float32Array.from(far).sort()[Math.floor((far.length - 1) * 0.98)]!);
  for (let i = 0; i < far.length; i++) if (far[i]! > limit) mask[i] = 1;
  return mask;
}

export function textAngle(mask: Uint8Array, w: number, h: number): number {
  const pts: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i]) pts.push((i % w) - w / 2, Math.floor(i / w) - h / 2);
  const reach = Math.ceil(Math.hypot(w, h) / 2) + 2;
  const score = (deg: number): number => {
    const s = Math.sin(deg * RAD), c = Math.cos(deg * RAD);
    const rows = new Float64Array(2 * reach + 2);
    for (let i = 0; i < pts.length; i += 2) {
      const v = pts[i + 1]! * c - pts[i]! * s + reach, row = Math.floor(v);
      rows[row]! += 1 - v + row;
      rows[row + 1]! += v - row;
    }
    let sum = 0;
    for (let i = 1; i < rows.length; i++) sum += (rows[i]! - rows[i - 1]!) ** 2;
    return sum;
  };
  let best = 0, top = score(0);
  const test = (deg: number): number => {
    const found = score(deg);
    if (found > top) { top = found; best = deg; }
    return found;
  };
  const all = Array.from({ length: MAX_ANGLE * 4 + 1 }, (_, i) => test(i / 2 - MAX_ANGLE)).sort((a, b) => a - b);
  const near = best;
  for (let i = -4; i <= 4; i++) test(near + i / 10);
  return top > all[all.length >> 1]! * CLEAR_ANGLE ? best : 0;
}

function shapes(mask: Uint8Array, w: number, h: number): number[][] {
  const left = Uint8Array.from(mask);
  const found: number[][] = [];
  for (let start = 0; start < left.length; start++) {
    if (!left[start]) continue;
    const shape = [start];
    left[start] = 0;
    for (let n = 0; n < shape.length; n++) {
      const x = shape[n]! % w, y = Math.floor(shape[n]! / w);
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) {
          const o = j * w + i;
          if (left[o]) { left[o] = 0; shape.push(o); }
        }
      }
    }
    found.push(shape);
  }
  return found;
}

interface Line { slope: number; at: number }

function fitLine(samples: Point[], tolerance: number): Line | null {
  const step = Math.max(1, Math.floor(samples.length / 48));
  const few = samples.filter((_, i) => i % step === 0);
  let kept: Point[] = [];
  for (let i = 0; i < few.length; i++) {
    for (let j = i + 1; j < few.length; j++) {
      const [x0, y0] = few[i]!, [x1, y1] = few[j]!;
      const slope = (y1 - y0) / (x1 - x0);
      if (Math.abs(slope) > MAX_SLOPE) continue;
      const near = few.filter(([x, y]) => Math.abs(y0 + slope * (x - x0) - y) <= tolerance);
      if (near.length > kept.length) kept = near;
    }
  }
  if (few.length < 8 || kept.length < few.length * MIN_INLIERS) return null;
  const mx = kept.reduce((s, p) => s + p[0], 0) / kept.length;
  const my = kept.reduce((s, p) => s + p[1], 0) / kept.length;
  let xy = 0, xx = 0;
  for (const [x, y] of kept) { xy += (x - mx) * (y - my); xx += (x - mx) ** 2; }
  const slope = xx > 0 ? xy / xx : 0;
  return { slope, at: my - slope * mx };
}

function frameOf(shape: number[], w: number, h: number, angle: number): { quad: Quad; area: number } | null {
  const s = Math.sin(angle * RAD), c = Math.cos(angle * RAD);
  const pts = shape.map((o) => {
    const x = o % w, y = Math.floor(o / w);
    const dx = x - w / 2, dy = y - h / 2;
    return { u: dx * c + dy * s, v: dy * c - dx * s, cut: x < 1 || y < 1 || x >= w - 1 || y >= h - 1 };
  });
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of pts) {
    u0 = Math.min(u0, p.u); u1 = Math.max(u1, p.u);
    v0 = Math.min(v0, p.v); v1 = Math.max(v1, p.v);
  }
  if ((u1 - u0) * (v1 - v0) < w * h * MIN_FRAME_AREA) return null;
  const tolerance = Math.max(1.2, Math.min(u1 - u0, v1 - v0) * 0.012);
  const side = (along: "u" | "v", sign: 1 | -1): Line | null => {
    const across = along === "u" ? "v" : "u";
    const [from, to] = along === "u" ? [u0, u1] : [v0, v1];
    const skip = (to - from) * 0.12;
    const edge = new Map<number, (typeof pts)[number]>();
    for (const p of pts) {
      if (p[along] < from + skip || p[along] > to - skip) continue;
      const bin = Math.round(p[along]);
      const best = edge.get(bin);
      if (!best || p[across] * sign > best[across] * sign) edge.set(bin, p);
    }
    const seen = [...edge.values()].filter((p) => !p.cut);
    if (seen.length < (to - from - 2 * skip) * 0.5) return null;
    const line = fitLine(seen.sort((a, b) => a[along] - b[along]).map((p): Point => [p[along], p[across]]), tolerance);
    return line && { slope: line.slope, at: line.at + sign * Math.max(1, tolerance / 2) };
  };
  const top = side("u", -1), bottom = side("u", 1), left = side("v", -1), right = side("v", 1);
  if (!top || !bottom || !left || !right) return null;
  const meet = (row: Line, col: Line): Point => {
    const v = (row.slope * col.at + row.at) / (1 - row.slope * col.slope);
    const u = col.slope * v + col.at;
    return [u * c - v * s + w / 2 + 0.5, u * s + v * c + h / 2 + 0.5];
  };
  const quad: Quad = [meet(top, left), meet(top, right), meet(bottom, right), meet(bottom, left)];
  if (!isConvex(quad)) return null;
  const area = quad.reduce((sum, [x, y], i) => { const [p, q] = quad[(i + 1) % 4]!; return sum + x * q - p * y; }, 0) / 2;
  if (area < w * h * MIN_FRAME_AREA || shape.length > area * MAX_FRAME_FILL) return null;
  return { quad, area };
}

export function alignedQuad(px: Pixels): Quad {
  const { width: w, height: h } = px;
  const mask = inkMask(px);
  const angle = textAngle(mask, w, h);
  let best: { quad: Quad; area: number } | null = null;
  for (const shape of shapes(mask, w, h)) {
    if (shape.length < Math.min(w, h)) continue;
    const frame = frameOf(shape, w, h, angle);
    if (frame && (!best || frame.area > best.area)) best = frame;
  }
  if (best) return best.quad;
  const s = Math.sin(angle * RAD), c = Math.cos(angle * RAD);
  return ([[0, 0], [w, 0], [w, h], [0, h]] as Quad).map(([x, y]): Point => {
    const dx = x - w / 2, dy = y - h / 2;
    return [w / 2 + dx * c - dy * s, h / 2 + dx * s + dy * c];
  }) as Quad;
}
