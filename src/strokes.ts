import type { Annotation, BrushKind, CircleAnnotation, InkAnnotation, RectAnnotation, RgbColor, ShapeLook, StoredAnnotation } from "./models";

type Spot = [number, number];
type Spots = readonly (readonly [number, number])[];
type Random = () => number;
type Profile = (t: number) => number;
type Ink = "main" | "outline" | "background";

export interface StrokePart {
  lines: Spot[][];
  closed?: boolean;
  fill?: Ink;
  stroke?: Ink;
  width?: number;
  dash?: [number, number];
  opacity?: number;
}

export type Drawn = Omit<StrokePart, "fill" | "stroke"> & { fill?: RgbColor; stroke?: RgbColor };
export type DrawnAnnotation = RectAnnotation | CircleAnnotation | InkAnnotation;

const OUTLINE: RgbColor = { r: 24, g: 24, b: 27 };
const MAX_SPOTS = 800;
const MAX_GRAINS = 10000;
const DRY_LENGTH = 300;
const TAPER_LENGTH = 110;

function randomFrom(seed: number): Random {
  let s = seed;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) | 0;
    return ((s ^ (s >>> 13)) >>> 0) / 4294967296;
  };
}

function gap(a: readonly [number, number], b: readonly [number, number]): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

function lengthOf(line: Spots): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += gap(line[i - 1], line[i]);
  return total;
}

function resample(line: Spots, step: number, values?: readonly number[]): { line: Spot[]; values: number[] } {
  const out: Spot[] = [[line[0][0], line[0][1]]];
  const kept = [values?.[0] ?? 1];
  let next = step;
  let run = 0;
  for (let i = 1; i < line.length; i++) {
    const d = gap(line[i - 1], line[i]);
    while (next <= run + d && d > 0) {
      const u = (next - run) / d;
      out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * u, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * u]);
      if (values) kept.push(values[i - 1] + (values[i] - values[i - 1]) * u);
      next += step;
    }
    run += d;
  }
  const end = line[line.length - 1];
  if (gap(out[out.length - 1], end) > step * 0.3 || out.length < 2) {
    out.push([end[0], end[1]]);
    if (values) kept.push(values[values.length - 1]);
  } else {
    out[out.length - 1] = [end[0], end[1]];
  }
  return { line: out, values: kept };
}

function stepFor(length: number): number {
  return Math.max(Math.min(2.5, length / 40), length / MAX_SPOTS, 0.01);
}

function spread(line: Spots): Spot[] {
  return resample(line, stepFor(lengthOf(line))).line;
}

function soften(line: Spot[], passes: number): Spot[] {
  let out = line;
  for (let k = 0; k < passes; k++) {
    out = out.map((q, i) => (i === 0 || i === out.length - 1 ? q : [
      (out[i - 1][0] + 2 * q[0] + out[i + 1][0]) / 4,
      (out[i - 1][1] + 2 * q[1] + out[i + 1][1]) / 4,
    ]));
  }
  return out;
}

export function smoothArrow(raw: Spots): Spot[] {
  const a = raw[0], z = raw[raw.length - 1];
  const reach = gap(a, z);
  const dx = (z[0] - a[0]) / (reach || 1), dy = (z[1] - a[1]) / (reach || 1);
  const slack = Math.max(4, reach * 0.04);
  const straight = reach > 0 && raw.every(([x, y]) => {
    const along = (x - a[0]) * dx + (y - a[1]) * dy;
    const off = (x - a[0]) * dy - (y - a[1]) * dx;
    return Math.abs(off) < slack && along > -slack && along < reach + slack;
  });
  if (raw.length < 3 || straight) return [[a[0], a[1]], [z[0], z[1]]];
  return soften(resample(raw, Math.max(4, lengthOf(raw) / 120)).line, 6);
}

function normals(line: Spots): Spot[] {
  return line.map((_, i) => {
    const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
    const d = gap(a, b) || 1;
    return [-(b[1] - a[1]) / d, (b[0] - a[0]) / d];
  });
}

function ribbon(line: Spots, width: Profile): Spot[] {
  const n = normals(line), last = line.length - 1;
  const side = (sign: number): Spot[] => line.map((q, i) => {
    const h = (sign * width(i / last)) / 2;
    return [q[0] + n[i][0] * h, q[1] + n[i][1] * h];
  });
  return [...side(1), ...side(-1).reverse()];
}

function noise(random: Random, knots: number): Profile {
  const a = Array.from({ length: knots + 2 }, () => random() * 2 - 1);
  return (t) => {
    const x = Math.max(0, Math.min(0.9999, t)) * knots;
    const i = Math.floor(x), u = x - i, s = u * u * (3 - 2 * u);
    return a[i] * (1 - s) + a[i + 1] * s;
  };
}

function wobble(line: Spots, random: Random, size: number, knots: number): Spot[] {
  const n = normals(line), g = noise(random, knots), last = line.length - 1;
  return line.map((q, i) => [q[0] + n[i][0] * g(i / last) * size, q[1] + n[i][1] * g(i / last) * size]);
}

function shorten(line: Spot[], by: number): Spot[] {
  let run = 0, i = line.length - 1;
  while (i > 1 && run < by) {
    run += gap(line[i], line[i - 1]);
    i--;
  }
  return line.slice(0, i + 1);
}

interface Tip { at: (back: number, side: number) => Spot }

function tipOf(line: Spot[], over: number): Tip {
  const t = line[line.length - 1];
  const b = shorten(line, over)[shorten(line, over).length - 1];
  const d = gap(b, t) || 1;
  const ux = (t[0] - b[0]) / d, uy = (t[1] - b[1]) / d;
  return { at: (back, side) => [t[0] - ux * back - uy * side, t[1] - uy * back + ux * side] };
}

function bow(a: Spot, b: Spot, bend: number, count = 14): Spot[] {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1), s = Math.sin(t * Math.PI) * bend;
    return [a[0] + dx * t - dy * s, a[1] + dy * t + dx * s];
  });
}

function quadratic(a: Spot, control: Spot, b: Spot, count = 8): Spot[] {
  return Array.from({ length: count }, (_, i) => {
    const t = (i + 1) / count, u = 1 - t;
    return [u * u * a[0] + 2 * u * t * control[0] + t * t * b[0], u * u * a[1] + 2 * u * t * control[1] + t * t * b[1]];
  });
}

function turning(shape: Spot[]): number {
  return shape.reduce((sum, [x, y], i) => {
    const [nx, ny] = shape[(i + 1) % shape.length];
    return sum + x * ny - nx * y;
  }, 0);
}

function sameWay(shape: Spot[]): Spot[] {
  return turning(shape) > 0 ? shape.slice().reverse() : shape;
}

interface Bristles { dryIn: number; dryOut: number; gaps: number; width: Profile; reach?: number }

function bristles(line: Spots, size: number, random: Random, o: Bristles): Spot[][] {
  const count = Math.max(5, Math.round(size * 1.5));
  const n = normals(line), last = line.length - 1, reach = o.reach ?? 1;
  const out: Spot[][] = [];
  for (let k = 0; k < count; k++) {
    const off = ((k + 0.5) / count) * 2 - 1, edge = Math.abs(off), sway = noise(random, 4);
    const from = Math.max(0, o.dryIn * (edge * 0.9 + random() * 1.1) - 0.03) * reach;
    const to = 1 - Math.max(0, o.dryOut * (edge * 0.8 + random() * 1.1) - 0.02) * reach;
    const hole = random() < o.gaps ? [from + (to - from) * (random() * 0.35), (0.02 + random() * 0.1) * reach] : null;
    const hair = (size / count) * (1.25 + random() * 0.7);
    const run = (a: number, b: number): void => {
      const part: Spot[] = [];
      const at: number[] = [];
      for (let i = 0; i <= last; i++) {
        const t = i / last;
        if (t < a || t > b) continue;
        const h = (size / 2) * o.width(t) * off + sway(t) * size * 0.03;
        part.push([line[i][0] + n[i][0] * h, line[i][1] + n[i][1] * h]);
        at.push(t);
      }
      if (part.length < 3) return;
      const level = o.width((at[0] + at[at.length - 1]) / 2);
      out.push(ribbon(part, (t) => hair * level * Math.min(1, 0.15 + t * 7, 0.15 + (1 - t) * 7)));
    };
    if (hole) {
      run(from, hole[0]);
      run(hole[0] + hole[1], to);
    } else {
      run(from, to);
    }
  }
  return out;
}

function core(line: Spot[], size: number, from: number, to: number, width: Profile): Spot[][] {
  const last = line.length - 1;
  const part = line.slice(Math.round(from * last), Math.round(to * last) + 1);
  if (part.length < 2) return [];
  return [ribbon(part, (t) => size * 0.86 * width(from + (to - from) * t)
    * Math.min(1, from > 0 ? 0.02 + t * 6 : 1, to < 1 ? 0.02 + (1 - t) * 6 : 1))];
}

function grains(line: Spot[], size: number, random: Random, width: Profile): Spot[][] {
  const n = normals(line), last = line.length - 1;
  const wanted = lengthOf(line) * size * 2.2;
  const share = Math.min(1, MAX_GRAINS / Math.max(1, wanted));
  const grow = 1 / Math.sqrt(share);
  const out: Spot[][] = [];
  let due = 0;
  for (let i = 0; i < last; i++) {
    due += gap(line[i], line[i + 1]) * size * 2.2 * share;
    for (; due >= 1; due--) {
      const h = (random() + random() + random() - 1.5) * 0.75 * size * width(i / last);
      const j = Math.min(last, i + 1 + Math.floor(random() * 4 * grow));
      const s = (0.22 + random() * 0.3) * grow;
      const place = (at: number, side: number): Spot => [line[at][0] + n[at][0] * side, line[at][1] + n[at][1] * side];
      out.push([place(i, h - s), place(j, h), place(i, h + s)]);
    }
  }
  return out;
}

function taperOver(length: number): Profile {
  const zone = Math.min(length / 2, TAPER_LENGTH);
  return (t) => {
    const near = Math.min(1, (Math.min(t, 1 - t) * length) / Math.max(zone, 0.01));
    return Math.pow(Math.sin((Math.PI / 2) * Math.max(0.03, near)), 0.7);
  };
}

const always: Profile = () => 1;
const filled = (lines: Spot[][]): StrokePart => ({ lines, closed: true, fill: "main" });
const stroked = (line: Spot[], width: number): StrokePart => ({ lines: [line], stroke: "main", width });

type ShapeKind = "rect" | "circle" | "arrow";
type Look = (line: Spot[], width: number, random: Random, arrow: boolean) => StrokePart[];

const headSize = (line: Spot[], wanted: number): number => Math.min(wanted, lengthOf(line) * 0.55);

const LOOKS: Record<ShapeLook, Look> = {
  clean: (line, w, _random, arrow) => {
    if (!arrow) return [{ ...stroked(line, w), closed: true }];
    const size = headSize(line, Math.max(11, w * 3.6)), tip = tipOf(line, size);
    const head = [tip.at(0, 0), tip.at(size, size * 0.52), tip.at(size, -size * 0.52)];
    return [
      stroked(shorten(line, size * 0.8), w),
      { lines: [head], closed: true, fill: "main", stroke: "main", width: w * 0.5 },
    ];
  },
  quill: (line, w, _random, arrow) => {
    if (!arrow) {
      return [filled([ribbon(line, (t) => w * 1.9 * Math.pow(Math.sin(Math.PI * (0.004 + 0.992 * t)), 0.55) * (0.72 + 0.28 * Math.sin(t * 9 + 1)))])];
    }
    const size = headSize(line, Math.max(16, w * 5.6)), tip = tipOf(line, size * 0.9);
    const q = (back: number, side: number): Spot => tip.at(size * back, size * side);
    const head = [
      q(0, 0), ...quadratic(q(0, 0), q(0.55, 0.2), q(1.05, 0.62)), ...quadratic(q(1.05, 0.62), q(0.72, 0), q(1.05, -0.62)),
      ...quadratic(q(1.05, -0.62), q(0.55, -0.2), q(0, 0)),
    ];
    return [
      filled([ribbon(shorten(line, size * 0.62), (t) => w * (0.12 + 2 * Math.pow(t, 0.8)))]),
      { lines: [head], closed: true, fill: "main", stroke: "main", width: w * 0.35 },
    ];
  },
  brush: (line, w, random, arrow) => {
    if (!arrow) {
      const wide = Math.max(4, w * 2.1);
      return [filled([
        ...core(line, wide, 0.12, 0.78, always),
        ...bristles(line, wide, random, { dryIn: 0.06, dryOut: 0.26, width: always, gaps: 0.3 }),
      ])];
    }
    const size = headSize(line, Math.max(21, Math.max(6, w * 2.5) * 3.9));
    const wide = Math.min(Math.max(6, w * 2.5), size / 3.9);
    const tip = tipOf(line, size);
    const barb = (way: 1 | -1, back: number, side: number): Spot[][] => {
      const out = bow(tip.at(0, 0), tip.at(size * back, way * size * side), 0.09 * way, 24);
      const origin = tip.at(0, 0), ahead = tip.at(-1, 0), across = tip.at(0, 1);
      const inner = out.map((o, i): Spot => {
        const h = wide * 0.5 * Math.min(1, (i / 23) * 5);
        const back2 = h * 0.55, side2 = -way * h * 0.8;
        return [
          o[0] - (ahead[0] - origin[0]) * back2 + (across[0] - origin[0]) * side2,
          o[1] - (ahead[1] - origin[1]) * back2 + (across[1] - origin[1]) * side2,
        ];
      });
      const middle = inner.map((m, i): Spot => [(m[0] + out[i][0]) / 2, (m[1] + out[i][1]) / 2]);
      return [
        sameWay([...out.slice(0, 19), ...inner.slice(0, 17).reverse()]),
        ...bristles(middle, wide * 0.95, random, {
          dryIn: 0, dryOut: 0.2, gaps: 0.1, width: (t) => Math.min(1, 0.1 + t * 4) * (1 - 0.35 * t),
        }),
      ];
    };
    const shaft = shorten(line, wide * 1.1);
    const grow: Profile = (t) => 0.45 + 0.55 * Math.min(1, t * 1.9);
    return [filled([
      ...core(shaft, wide * 0.8, 0.3, 1, grow),
      ...bristles(shaft, wide, random, { dryIn: 0.3, dryOut: 0, gaps: 0.3, width: grow }),
      sameWay([tip.at(0, 0), tip.at(wide * 1.5, wide * 0.95), tip.at(wide * 1.5, -wide * 0.95)]),
      ...barb(1, 1, 0.64),
      ...barb(-1, 0.92, 0.7),
    ])];
  },
  sketch: (line, w, random, arrow) => {
    const thin = Math.max(0.9, w * 0.42), drift = Math.max(1.6, w * 0.8);
    const lines: Spot[][] = [];
    for (let i = 0; i < 3; i++) lines.push(ribbon(wobble(line, random, drift, 5), (t) => thin * (0.7 + 0.6 * Math.sin(t * 7 + i * 2))));
    if (arrow) {
      const size = headSize(line, Math.max(15, w * 5)), tip = tipOf(line, size);
      for (const way of [1, -1]) {
        for (let i = 0; i < 3; i++) {
          const from = tip.at(-1 + random() * 2, (random() - 0.5) * 2);
          const to = tip.at(size * (0.85 + random() * 0.25), way * size * (0.5 + random() * 0.16));
          lines.push(ribbon(bow(from, to, 0.06 * way), (t) => thin * (1.2 - 0.7 * t)));
        }
      }
    }
    return [filled(lines)];
  },
  dashed: (line, w, _random, arrow) => {
    const dash: [number, number] = [w * 2.8 + 2, w * 2.2 + 2.5];
    if (!arrow) return [{ ...stroked(line, w), dash }];
    const size = headSize(line, Math.max(12, w * 4.2)), tip = tipOf(line, size);
    return [
      { ...stroked(line.slice().reverse(), w), dash },
      stroked([tip.at(size * 0.8, size * 0.58), tip.at(0, 0), tip.at(size * 0.8, -size * 0.58)], w),
    ];
  },
  cartoon: (line, w, _random, arrow) => {
    const edge = Math.max(1.3, w * 0.55);
    if (!arrow) {
      const wide = Math.max(4, w * 2), ring = line.slice(0, -1);
      return [
        { lines: [ring], closed: true, stroke: "outline", width: wide + edge * 2 },
        { lines: [ring], closed: true, stroke: "main", width: wide },
      ];
    }
    const size = headSize(line, Math.max(24, Math.max(7, w * 3) * 2.5));
    const wide = Math.min(Math.max(7, w * 3), size / 2.5);
    const tip = tipOf(line, size);
    const shaft = ribbon(shorten(line, size * 0.9), (t) => wide * (0.35 + 1.05 * t));
    const half = shaft.length / 2;
    const body = [
      ...shaft.slice(0, half), tip.at(size * 1.06, size * 0.62), tip.at(0, 0), tip.at(size * 1.06, -size * 0.62), ...shaft.slice(half),
    ];
    return [{ lines: [body], closed: true, fill: "main", stroke: "outline", width: edge }];
  },
};

type Brush = (line: Spot[], width: number, random: Random, press: Profile) => StrokePart[];

const BRUSHES: Record<Exclude<BrushKind, "pen">, Brush> = {
  fountain: (line, w, _random, press) => {
    const taper = taperOver(lengthOf(line));
    return [filled([ribbon(line, (t) => w * taper(t) * press(t))])];
  },
  marker: (line, w) => [{ ...stroked(line, w), opacity: 0.8 }],
  brush: (line, w, random, press) => {
    const length = lengthOf(line), taper = taperOver(length);
    const reach = Math.min(1, DRY_LENGTH / Math.max(1, length));
    return [filled([
      ...core(line, w * 0.82, 0.14 * reach, 1 - 0.26 * reach, press),
      ...bristles(line, w, random, { dryIn: 0.14, dryOut: 0.24, gaps: 0.5, width: (t) => (0.7 + 0.3 * taper(t)) * press(t), reach }),
    ])];
  },
  pencil: (line, w, random, press) => {
    const taper = taperOver(lengthOf(line));
    return [filled(grains(line, w, random, (t) => (0.5 + 0.5 * taper(t)) * press(t)))];
  },
  airbrush: (line, w, _random, press) => {
    const taper = taperOver(lengthOf(line));
    return Array.from({ length: 9 }, (_, i) => ({
      ...filled([ribbon(line, (t) => w * Math.pow(taper(t), 1.3) * press(t) * (1 - i / 9))]),
      opacity: 0.13,
    }));
  },
};

function frame(width: number, height: number, corner: number, over: number): Spot[] {
  if (corner < 0.1) return [[0, 0], [width, 0], [width, height], [0, height], [0, 0]];
  const start = corner + width * 0.04;
  const out: Spot[] = [[start, 0]];
  const turn = (cx: number, cy: number, from: number): void => {
    for (let i = 0; i <= 10; i++) {
      const a = from + ((Math.PI / 2) * i) / 10;
      out.push([cx + corner * Math.cos(a), cy + corner * Math.sin(a)]);
    }
  };
  turn(width - corner, corner, -Math.PI / 2);
  turn(width - corner, height - corner, 0);
  turn(corner, height - corner, Math.PI / 2);
  turn(corner, corner, Math.PI);
  out.push([start + over, over > 0 ? -1 : 0]);
  return out;
}

function oval(width: number, height: number, over: number): Spot[] {
  const count = Math.max(90, Math.min(360, Math.ceil((width + height) / 2)));
  return Array.from({ length: count + 1 }, (_, i) => {
    const a = -Math.PI * 0.62 + ((Math.PI * 2 + over) * i) / count;
    const grow = 1 + (over > 0 ? (0.05 * i) / count : 0);
    return [width / 2 + (width / 2) * Math.cos(a) * grow, height / 2 + (height / 2) * Math.sin(a) * grow];
  });
}

export function shapeParts(kind: ShapeKind, geometry: Spots | { width: number; height: number }, look: ShapeLook, strokeWidth: number): StrokePart[] {
  const random = randomFrom(7);
  if (kind === "arrow") return LOOKS[look](spread(geometry as Spots), strokeWidth, random, true);
  const { width, height } = geometry as { width: number; height: number };
  const short = Math.min(width, height);
  const byHand = look === "quill" || look === "brush" || look === "sketch";
  const corner = byHand ? Math.min(9, short * 0.2) : look === "cartoon" ? Math.min(5, short * 0.25) : 0;
  let line = kind === "rect" ? frame(width, height, corner, byHand ? width * 0.12 : 0) : oval(width, height, byHand ? 0.45 : 0);
  if (byHand) line = wobble(spread(line), random, look === "sketch" ? 1 : Math.min(2, short * 0.02), 7);
  return LOOKS[look](line, strokeWidth, random, false);
}

export function brushParts(line: Spots, brush: Exclude<BrushKind, "pen">, strokeWidth: number, pressures?: readonly number[]): StrokePart[] {
  const pressed = pressures && pressures.length === line.length ? pressures : undefined;
  const even = resample(line, stepFor(lengthOf(line)), pressed);
  const last = even.line.length - 1;
  const press: Profile = pressed
    ? (t) => 0.35 + 1.15 * Math.min(1, Math.max(0.15, even.values[Math.round(t * last)]))
    : always;
  return BRUSHES[brush](soften(even.line, 2), strokeWidth, randomFrom(3), press);
}

function isKnown<K extends string>(table: Record<K, unknown>, name: string | undefined): name is K {
  return name !== undefined && Object.hasOwn(table, name);
}

const turned = (ann: InkAnnotation): Spot[] => ann.points.map(([u, v]) => [u * ann.width, (1 - v) * ann.height]);

function partsOf(ann: DrawnAnnotation): StrokePart[] | null {
  const background = (lines: Spot[][]): StrokePart[] => (ann.fillColor ? [{ lines, closed: true, fill: "background" }] : []);
  if (ann.kind === "ink") {
    if (ann.points.length < 2) return null;
    if (ann.arrow) return shapeParts("arrow", turned(ann), isKnown(LOOKS, ann.look) ? ann.look : "clean", ann.strokeWidth);
    if (!isKnown(BRUSHES, ann.brush)) return null;
    return [...background([turned(ann)]), ...brushParts(turned(ann), ann.brush, ann.strokeWidth, ann.pressures)];
  }
  if (!isKnown(LOOKS, ann.look) || ann.look === "clean" || ann.strokeWidth <= 0) return null;
  const line = ann.kind === "rect" ? frame(ann.width, ann.height, 0, 0) : oval(ann.width, ann.height, 0);
  return [...background([line]), ...shapeParts(ann.kind, ann, ann.look, ann.strokeWidth)];
}

const cache = new WeakMap<DrawnAnnotation, { key: string; points: unknown; parts: Drawn[] | null }>();

export function drawingOf(ann: DrawnAnnotation): Drawn[] | null {
  const points = ann.kind === "ink" ? ann.points : null;
  const key = JSON.stringify([
    ann.width, ann.height, ann.strokeWidth, ann.color, ann.fillColor ?? null,
    ann.kind === "ink" ? [ann.brush, ann.arrow] : null, ann.look,
  ]);
  const known = cache.get(ann);
  if (known && known.key === key && known.points === points) return known.parts;
  const colors: Record<Ink, RgbColor> = { main: ann.color, outline: OUTLINE, background: ann.fillColor ?? ann.color };
  const parts = partsOf(ann)?.map(({ fill, stroke, ...part }): Drawn => ({
    ...part,
    ...(fill ? { fill: { ...colors[fill] } } : {}),
    ...(stroke ? { stroke: { ...colors[stroke] } } : {}),
  })) ?? null;
  cache.set(ann, { key, points, parts });
  return parts;
}

const round = (n: number): number => Math.round(n * 100) / 100;

export function withDrawing(ann: StoredAnnotation): StoredAnnotation & { drawing?: Drawn[] } {
  if (!isDrawn(ann)) return ann;
  const drawing = drawingOf(ann);
  if (!drawing) return ann;
  const place = ([x, y]: Spot): Spot => [round(ann.x + x), round(ann.y + ann.height - y)];
  return { ...ann, drawing: drawing.map((part) => ({ ...part, lines: part.lines.map((line) => line.map(place)) })) };
}

export function isDrawn(ann: Annotation): ann is DrawnAnnotation {
  return ann.kind === "rect" || ann.kind === "circle" || ann.kind === "ink";
}

const pathData = (part: StrokePart): string => part.lines
  .map((line) => `M${line.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}${part.closed ? "Z" : ""}`).join("");

function sampleSvg(parts: StrokePart[], width: number, height: number): string {
  const paint = (ink?: Ink): string => (ink === "main" ? "currentColor" : ink === "outline" ? "#18181b" : "none");
  const paths = parts.map((p) => `<path d="${pathData(p)}" fill="${paint(p.fill)}" stroke="${paint(p.stroke)}"`
    + ` stroke-width="${(p.width ?? 0).toFixed(1)}" stroke-linecap="round" stroke-linejoin="round"`
    + `${p.dash ? ` stroke-dasharray="${p.dash.map((d) => d.toFixed(1)).join(" ")}"` : ""}${p.opacity ? ` opacity="${p.opacity}"` : ""}/>`);
  return `<svg class="stroke-sample" viewBox="0 0 ${width} ${height}" aria-hidden="true">${paths.join("")}</svg>`;
}

function bezier(a: Spot, b: Spot, c: Spot, d: Spot, count = 60): Spot[] {
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count, u = 1 - t;
    const at = (k: 0 | 1): number => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k];
    return [at(0), at(1)];
  });
}

function wave(x: number, y: number, w: number, h: number): Spot[] {
  return bezier([x, y + h * 0.62], [x + w * 0.34, y - h * 0.28], [x + w * 0.62, y + h * 1.3], [x + w, y + h * 0.36]);
}

export function brushSample(brush: BrushKind, width: number, height: number): string {
  const thick = height * 0.26;
  const line = wave(height * 0.17, height * 0.15, width - height * 0.34, height * 0.7);
  return sampleSvg(brush === "pen" ? [stroked(line, thick * 0.4)] : brushParts(line, brush, thick * (brush === "brush" ? 1.5 : brush === "airbrush" ? 2 : 1.1)), width, height);
}

export function lookSample(look: ShapeLook, kind: ShapeKind, width: number, height: number): string {
  const edge = look === "cartoon" ? 1.9 : 2.2;
  if (kind === "arrow") {
    const line = bezier([width * 0.1, height * 0.92], [width * 0.22, height * 0.58], [width * 0.48, height * 0.38], [width * 0.9, height * 0.36]);
    return sampleSvg(shapeParts(kind, line, look, edge), width, height);
  }
  const box = { width: width * 0.76, height: height * 0.6 };
  const parts = shapeParts(kind, box, look, edge).map((p) => ({
    ...p, lines: p.lines.map((line) => line.map(([x, y]): Spot => [x + width * 0.12, y + height * 0.2])),
  }));
  return sampleSvg(parts, width, height);
}
