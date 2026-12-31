import type { Box, Rules } from "./page-drawings";

export interface Picture {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

export interface Slant {
  across: number;
  down: number;
}

export interface Band extends Box {
  dividers: Box[];
}

export interface ScanLines extends Rules {
  dots: Box[];
  bands: Band[];
  slant: Slant;
}

interface Stroke {
  x: number;
  y: number;
  right: number;
  bottom: number;
}

const CONTRAST = 9;
const LONG = 60;

function shadesOf({ data, width, height }: Picture): Float32Array {
  const shades = new Float32Array(width * height);
  for (let i = 0, p = 0; i < shades.length; i++, p += 4) shades[i] = Math.min(data[p]!, data[p + 1]!, data[p + 2]!);
  return shades;
}

function turned(shades: Float32Array, width: number, height: number): Float32Array {
  const out = new Float32Array(shades.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[x * height + y] = shades[y * width + x]!;
  return out;
}

function smoothedAlong(shades: Float32Array, width: number, height: number, reach: number): Float32Array {
  const out = new Float32Array(shades.length);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let sum = 0, count = 0;
    for (let x = -reach; x < width; x++) {
      if (x + reach < width) { sum += shades[row + x + reach]!; count++; }
      if (x - reach - 1 >= 0) { sum -= shades[row + x - reach - 1]!; count--; }
      if (x >= 0) out[row + x] = sum / count;
    }
  }
  return out;
}

function ridges(shades: Float32Array, width: number, height: number, thickest: number): Float32Array {
  const depth = new Float32Array(shades.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x, here = shades[i]!;
      if (shades[i - width]! < here || shades[i + width]! <= here) continue;
      let over = 0, under = 0;
      for (let d = 2; d <= thickest; d++) {
        if (y - d >= 0) over = Math.max(over, shades[i - d * width]!);
        if (y + d < height) under = Math.max(under, shades[i + d * width]!);
      }
      depth[i] = Math.min(over, under) - here;
    }
  }
  return depth;
}

function strokesIn(depth: Float32Array, width: number, height: number, shortest: number, gap: number): Stroke[] {
  const used = new Uint8Array(depth.length);
  const strokes: Stroke[] = [];
  const next = (x: number, y: number): [number, number] | null => {
    for (let step = 1; step <= gap; step++) {
      if (x + step >= width) return null;
      for (const shift of [0, -1, 1]) {
        const row = y + shift;
        if (row >= 0 && row < height && depth[row * width + x + step]! > CONTRAST) return [x + step, row];
      }
    }
    return null;
  };
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      if (used[y * width + x] || depth[y * width + x]! <= CONTRAST) continue;
      let at: [number, number] = [x, y], step: [number, number] | null = at;
      while (step && !used[step[1] * width + step[0]]) {
        at = step;
        used[at[1] * width + at[0]] = 1;
        step = next(at[0], at[1]);
      }
      if (at[0] - x >= shortest) strokes.push({ x, y, right: at[0], bottom: at[1] });
    }
  }
  return strokes;
}

function slopeOf(strokes: readonly Stroke[], long: number): number {
  const slopes = strokes.filter((s) => s.right - s.x >= long)
    .map((s) => ({ slope: (s.bottom - s.y) / (s.right - s.x), weight: s.right - s.x }))
    .sort((p, q) => p.slope - q.slope);
  const half = slopes.reduce((sum, s) => sum + s.weight, 0) / 2;
  let sum = 0;
  return slopes.find((s) => (sum += s.weight) >= half)?.slope ?? 0;
}

function bandsIn(borders: readonly Box[], dividers: readonly Box[]): Band[] {
  const long: Box[] = [];
  for (const border of [...borders].sort((p, q) => p.x - q.x)) {
    const before = long.filter((l) => Math.abs(l.y - border.y) < 1.6 && border.x - l.right < 30).at(-1);
    if (before) before.right = Math.max(before.right, border.right);
    else long.push({ ...border });
  }
  const edgesOfBands = long.filter((l) => l.right - l.x > 60).sort((p, q) => p.y - q.y);
  const bands: Band[] = [];
  for (const top of edgesOfBands) {
    const under = edgesOfBands.find((b) => b.y - top.y > 8 && b.y - top.y < 20 && Math.min(b.right, top.right) - Math.max(b.x, top.x) > (top.right - top.x) * 0.6);
    if (!under) continue;
    const band = { x: Math.min(top.x, under.x), right: Math.max(top.right, under.right), y: top.y, bottom: under.y };
    const inside = dividers.filter((d) => d.x > band.x - 2 && d.x < band.right + 2 && d.bottom > band.bottom - 3 && d.bottom < band.bottom + 5 && d.y > band.y - 5)
      .sort((p, q) => p.x - q.x);
    const merged: Box[] = [];
    for (const d of inside) {
      const last = merged.at(-1);
      if (last && d.x - last.x < 3.4) {
        last.x = (last.x + d.x) / 2;
        last.right = last.x;
        last.y = Math.min(last.y, d.y);
      } else merged.push({ ...d });
    }
    bands.push({ ...band, dividers: merged.map((d) => ({ ...d, y: Math.max(band.y, d.y - band.y < 3 ? band.y : d.y), bottom: band.bottom })) });
  }
  return bands;
}

function isDotted(run: readonly Box[]): boolean {
  if (run.length < 4) return false;
  const median = (all: number[]) => [...all].sort((p, q) => p - q)[all.length >> 1]!;
  const gaps = run.slice(1).map((p, i) => p.x - run[i]!.x), heights = run.map((p) => p.bottom - p.y);
  const gap = median(gaps), height = median(heights);
  const even = gaps.filter((g) => Math.abs(g / gap - Math.round(g / gap)) < 0.3 && g / gap < 3.4).length / gaps.length;
  const alike = heights.filter((h) => Math.abs(h - height) < 0.8).length / heights.length;
  return gap < 4.5 && even >= 0.8 && alike >= 0.8;
}

function dottedIn(posts: readonly Box[]): { dots: Box[]; rest: Box[] } {
  const small = posts.filter((p) => p.bottom - p.y < 4.6).sort((p, q) => p.x - q.x);
  const runs: Box[][] = [];
  for (const post of small) {
    const run = runs.filter((r) => post.x - r.at(-1)!.x < 9 && Math.abs(r.at(-1)!.bottom - post.bottom) < 1.1).at(-1);
    if (run && post.x - run.at(-1)!.x > 1) run.push(post);
    else if (!run) runs.push([post]);
  }
  const tall = posts.filter((p) => p.bottom - p.y >= 5);
  const parted = runs.flatMap((run) => {
    const parts: Box[][] = [[]];
    for (const post of run) {
      const last = parts.at(-1)!.at(-1);
      if (last && tall.some((t) => t.x > last.x + 0.4 && t.x < post.x - 0.4 && t.y < post.y - 1 && t.bottom > post.y)) parts.push([]);
      parts.at(-1)!.push(post);
    }
    return parts;
  });
  const dotted = parted.filter(isDotted);
  const used = new Set(dotted.flat());
  return {
    dots: dotted.map((r) => {
      const y = r.reduce((sum, p) => sum + p.bottom, 0) / r.length - 1.2;
      return { x: r[0]!.x - 0.5, right: r.at(-1)!.x + 0.5, y, bottom: y };
    }),
    rest: posts.filter((p) => !used.has(p)),
  };
}

function edges(shades: Float32Array, width: number, height: number, deep: number): Float32Array {
  const steps = new Float32Array(shades.length);
  for (let y = deep; y < height - deep; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let d = 1; d <= deep; d++) sum += shades[(y + d) * width + x]! - shades[(y - d) * width + x]!;
      steps[y * width + x] = Math.abs(sum) / deep;
    }
  }
  const depth = new Float32Array(shades.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const here = steps[y * width + x]!;
      if (here > steps[(y - 1) * width + x]! && here >= steps[(y + 1) * width + x]!) depth[y * width + x] = here;
    }
  }
  return depth;
}

export function linesIn(picture: Picture, scale: number): ScanLines {
  const { width, height } = picture;
  const shades = shadesOf(picture);
  const side = turned(shades, width, height);
  const px = (points: number) => Math.max(1, Math.round(points * scale));
  const light = (all: Float32Array) => all.map((v) => 255 - v);
  const flat = strokesIn(ridges(smoothedAlong(shades, width, height, px(3)), width, height, px(2)), width, height, px(5), px(1.5));
  const steep = strokesIn(ridges(smoothedAlong(side, height, width, px(1)), height, width, px(2)), height, width, px(2.5), px(1));
  const alongRows = smoothedAlong(shades, width, height, px(3)), alongColumns = smoothedAlong(side, height, width, px(1.5));
  const borders = strokesIn(edges(alongRows, width, height, px(1.5)), width, height, px(9), px(1.5));
  const dividers = [
    ...strokesIn(edges(alongColumns, height, width, px(1.5)), height, width, px(6), px(1)),
    ...strokesIn(ridges(light(smoothedAlong(side, height, width, px(1))), height, width, px(2)), height, width, px(2.5), px(1)),
  ];
  const across = slopeOf(flat, px(LONG)), leaning = slopeOf(steep, px(LONG / 3));
  const down = leaning || -across;
  const trim = px(1.5);
  const point = (x: number, y: number) => ({ x: (x - down * y) / scale, y: (y - across * x) / scale });
  const box = (a: { x: number; y: number }, b: { x: number; y: number }): Box =>
    ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) });
  const level = (b: Box): Box => ({ ...b, y: (b.y + b.bottom) / 2, bottom: (b.y + b.bottom) / 2 });
  const upright = (b: Box): Box => ({ ...b, x: (b.x + b.right) / 2, right: (b.x + b.right) / 2 });
  const posts = steep.map((s) => upright(box(point(s.y, s.x), point(s.bottom, s.right))));
  const { dots, rest } = dottedIn(posts);
  return {
    across: flat.map((s) => level(box(point(s.x + trim, s.y), point(s.right - trim, s.bottom)))),
    dots,
    bands: bandsIn(
      borders.map((s) => level(box(point(s.x, s.y), point(s.right, s.bottom)))),
      dividers.map((s) => upright(box(point(s.y, s.x), point(s.bottom, s.right)))),
    ),
    down: rest,
    slant: { across, down },
  };
}

function inkOf(shades: Float32Array, width: number, height: number, reach: number, share: number, less: number): Uint8Array {
  const rows = smoothedAlong(shades, width, height, reach);
  const around = turned(smoothedAlong(turned(rows, width, height), height, width, reach), height, width);
  const ink = new Uint8Array(shades.length);
  for (let i = 0; i < ink.length; i++) ink[i] = shades[i]! < around[i]! * share - less ? 1 : 0;
  return ink;
}

export interface Marks {
  boxes: Box[];
  letters: Box[];
}

export interface PageMarks extends Marks {
  isInk(x: number, y: number): boolean;
  shadeAt(x: number, y: number): number;
}

export function marksIn(picture: Picture, scale: number): PageMarks {
  const { width, height } = picture;
  const shades = shadesOf(picture), reach = Math.round(9 * scale);
  const soft = turned(smoothedAlong(turned(smoothedAlong(shades, width, height, 1), width, height), height, width, 1), height, width);
  const ink = inkOf(shades, width, height, reach, 0.9, 6);
  const sharp = shapesIn(ink, width, height, scale);
  const calm = shapesIn(inkOf(soft, width, height, reach, 0.93, 4), width, height, scale);
  const apart = (b: Box) => b.right - b.x > 6 && !sharp.boxes.some((o) => Math.abs(o.x - b.x) < 3 && Math.abs(o.y - b.y) < 3);
  const at = (x: number, y: number) => Math.round(y * scale) * width + Math.round(x * scale);
  return {
    boxes: [...sharp.boxes, ...calm.boxes.filter(apart)],
    letters: sharp.letters,
    isInk: (x, y) => ink[at(x, y)] === 1,
    shadeAt: (x, y) => soft[at(x, y)] ?? 255,
  };
}

function shapesIn(ink: Uint8Array, width: number, height: number, scale: number): Marks {
  const seen = new Uint8Array(ink.length);
  const boxes: Box[] = [], letters: Box[] = [];
  const least = 4 * scale, most = 17 * scale;
  const stack: number[] = [];
  for (let start = 0; start < ink.length; start++) {
    if (!ink[start] || seen[start]) continue;
    let x0 = width, x1 = 0, y0 = height, y1 = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, n = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !ink[n] || seen[n]) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const box = { x: x0 / scale, y: y0 / scale, right: (x1 + 1) / scale, bottom: (y1 + 1) / scale };
    const alike = w <= h * 1.35 && h <= w * 1.35;
    if (alike && Math.min(w, h) >= least && Math.max(w, h) <= most && isSquare(ink, width, x0, y0, x1, y1, scale)) boxes.push(box);
    else if (h >= 3 * scale && h <= 13 * scale && w >= 1.5 * scale && w <= 40 * scale) letters.push(box);
  }
  return { boxes, letters };
}

function isSquare(ink: Uint8Array, width: number, x0: number, y0: number, x1: number, y1: number, scale: number): boolean {
  const w = x1 - x0 + 1, h = y1 - y0 + 1, edge = Math.max(2, Math.round(1.5 * scale));
  const share = (length: number, at: (along: number, deep: number) => number) => {
    let hits = 0;
    for (let i = 0; i < length; i++) {
      for (let d = 0; d < edge; d++) if (ink[at(i, d)]) { hits++; break; }
    }
    return hits / length;
  };
  const sides = [
    share(w, (i, d) => (y0 + d) * width + x0 + i), share(w, (i, d) => (y1 - d) * width + x0 + i),
    share(h, (i, d) => (y0 + i) * width + x0 + d), share(h, (i, d) => (y0 + i) * width + x1 - d),
  ];
  const reach = w < 6 * scale ? 2 : 3;
  const corner = (x: number, y: number, dx: number, dy: number) => {
    for (let i = 0; i < reach; i++) for (let k = 0; k < reach; k++) if (ink[(y + dy * i) * width + x + dx * k]) return 1;
    return 0;
  };
  const corners = corner(x0, y0, 1, 1) + corner(x1, y0, -1, 1) + corner(x0, y1, 1, -1) + corner(x1, y1, -1, -1);
  if (corners < 3 || Math.min(...sides) < 0.86) return false;
  let filled = 0, count = 0;
  for (let y = y0 + edge + 1; y <= y1 - edge - 1; y++) for (let x = x0 + edge + 1; x <= x1 - edge - 1; x++) { filled += ink[y * width + x]!; count++; }
  return count > 0 && filled / count < 0.06;
}
