export interface WatermarkOptions {
  text: string;
  date: string | null;
  code: string | null;
  opacity: number;
}

export interface WatermarkSeed {
  layout: Uint32Array;
  copy: Uint32Array;
}

export const WATERMARK_MAX_CHARS = 24;

const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const SEPARATOR = "•";
const TEXT_STRENGTH = 1.9;
const CROSS_STRENGTH = 0.5;
const DOT_JITTER = 0.2;
const DOT_SIZE_SPREAD = 0.1;
const DOT_CODE_DEPTH = 0.16;
const INK_BOOST = 1;
const LIGHT_HUES: readonly (readonly [number, number, number])[] = [[110, 20, 40], [18, 52, 104], [12, 80, 58]];
const DARK_HUES: readonly (readonly [number, number, number])[] = [[246, 162, 180], [162, 210, 252], [152, 236, 206]];
const FONT = "ui-monospace, Consolas, Menlo, 'DejaVu Sans Mono', monospace";

export function newCopyCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  const n = CODE_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < 6) {
    for (const b of random(12)) {
      if (b < limit && out.length < 6) out += CODE_ALPHABET.charAt(b % n);
    }
  }
  return out;
}

export async function recipientCode(key: Uint8Array, recipient: string): Promise<string> {
  const who = recipient.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  const words = await digest(key, `recipient\u0000${who}`);
  const n = BigInt(CODE_ALPHABET.length);
  let rest = words.reduce((sum, word) => (sum << 32n) | BigInt(word), 0n);
  let out = "";
  while (out.length < 6) {
    out += CODE_ALPHABET.charAt(Number(rest % n));
    rest /= n;
  }
  return out;
}

export function watermarkPhrase(o: Pick<WatermarkOptions, "text" | "date" | "code">): string {
  const parts = [o.text.trim().replace(/\s+/g, " ")];
  if (o.code) parts.push(o.code);
  if (o.date) parts.push(o.date);
  return parts.filter((p) => p.length > 0).join(` ${SEPARATOR} `).toLocaleUpperCase() + ` ${SEPARATOR}`;
}

export function watermarkGeometry(width: number) {
  const fontSize = width / 36;
  const dotStep = width / 322;
  return {
    fontSize,
    lineGap: fontSize * 1.5,
    amplitude: fontSize * 1.6,
    wavelength: fontSize * 30,
    angle: -Math.PI / 6,
    crossAngle: 0.72,
    dotStep,
    dotRadius: dotStep * 0.44,
  };
}

type Geometry = ReturnType<typeof watermarkGeometry>;

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function digest(key: Uint8Array, label: string): Promise<Uint32Array> {
  const data = concat([key, new TextEncoder().encode(label)]);
  return new Uint32Array(await crypto.subtle.digest("SHA-256", data as BufferSource));
}

export async function watermarkSeed(key: Uint8Array, fingerprint: string, page: number, code: string | null): Promise<WatermarkSeed> {
  const [layout, copy] = await Promise.all([
    digest(key, `layout\u0000${fingerprint}\u0000${page}`),
    digest(key, `copy\u0000${fingerprint}\u0000${page}\u0000${code ?? ""}`),
  ]);
  return { layout, copy };
}

export function seededRandom(words: Uint32Array): () => number {
  let a = words[0] | 0, b = words[1] | 0, c = words[2] | 0, d = words[3] | 0;
  for (let i = 4; i < words.length; i++) {
    if (i % 4 === 0) a ^= words[i]; else if (i % 4 === 1) b ^= words[i]; else if (i % 4 === 2) c ^= words[i]; else d ^= words[i];
  }
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 16; i++) next();
  return next;
}

function hash(i: number, j: number, s0: number, s1: number): number {
  let h = Math.imul(i, 0x27d4eb2d) ^ Math.imul(j, 0x165667b1) ^ s0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= s1;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

export interface DotGrid {
  step: number;
  radius: number;
  layout: Uint32Array;
  copy: Uint32Array;
}

export function dotCenter(g: DotGrid, i: number, j: number): [number, number, number] {
  const h = hash(i, j, g.layout[4], g.layout[5]);
  const jx = ((h & 0xffff) / 0xffff - 0.5) * 2 * DOT_JITTER;
  const jy = ((h >>> 16) / 0xffff - 0.5) * 2 * DOT_JITTER;
  const size = 1 + ((hash(i, j, g.layout[6], g.layout[7]) & 0xff) / 0xff - 0.5) * 2 * DOT_SIZE_SPREAD;
  return [(i + 0.5 + jx) * g.step, (j + 0.5 + jy) * g.step, g.radius * size * (1 + dotChip(g.copy, i, j) * DOT_CODE_DEPTH)];
}

export function dotChip(copy: Uint32Array, i: number, j: number): number {
  return hash(i, j, copy[0] ^ copy[2], copy[1] ^ copy[3]) & 1 ? 1 : -1;
}

export interface DotReading {
  cols: number;
  cells: Uint32Array;
  weights: Float32Array;
}

export function readDots(px: Uint8ClampedArray, w: number, h: number): DotReading {
  const g = watermarkGeometry(w);
  const step = g.dotStep;
  const reach = g.dotRadius * (1 + DOT_SIZE_SPREAD) * (1 + DOT_CODE_DEPTH) + DOT_JITTER * step + 0.5;
  const bg = backgroundLuma(px, w, h);
  const cols = Math.ceil(w / step), rows = Math.ceil(h / step);
  const cells: number[] = [];
  const masses: number[] = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const cx = (i + 0.5) * step, cy = (j + 0.5) * step;
      const paper = bg(Math.min(w - 1, cx), Math.min(h - 1, cy));
      const sign = paper > 0.5 ? 1 : -1;
      let mass = 0;
      const x0 = Math.max(0, Math.floor(cx - reach)), x1 = Math.min(w - 1, Math.ceil(cx + reach));
      const y0 = Math.max(0, Math.floor(cy - reach)), y1 = Math.min(h - 1, Math.ceil(cy + reach));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
          if (dx * dx + dy * dy > reach * reach) continue;
          const k = (y * w + x) * 4;
          const lift = (paper - luma(px[k], px[k + 1], px[k + 2])) * sign;
          if (lift > 0.03 && lift < 0.5) mass += Math.min(lift, 0.25);
        }
      }
      if (mass > 0) {
        cells.push(j * cols + i);
        masses.push(mass);
      }
    }
  }
  const n = masses.length;
  const mean = masses.reduce((a, m) => a + m, 0) / Math.max(1, n);
  const sd = Math.sqrt(Math.max(1e-12, masses.reduce((a, m) => a + (m - mean) ** 2, 0) / Math.max(1, n)));
  const norm = sd * Math.sqrt(Math.max(1, n));
  return { cols, cells: Uint32Array.from(cells), weights: Float32Array.from(masses, (m) => (n < 50 ? 0 : (m - mean) / norm)) };
}

export function copyScore(reading: DotReading, copy: Uint32Array): number {
  const { cols, cells, weights } = reading;
  const s0 = copy[0] ^ copy[2], s1 = copy[1] ^ copy[3];
  let score = 0;
  for (let k = 0; k < cells.length; k++) {
    const c = cells[k];
    const j = Math.floor(c / cols);
    score += hash(c - j * cols, j, s0, s1) & 1 ? weights[k] : -weights[k];
  }
  return score;
}

export function smoothNoise(words: Uint32Array, cols: number, rows: number): (u: number, v: number) => number {
  const rand = seededRandom(words);
  const grid = new Float32Array((cols + 1) * (rows + 1)).map(() => rand());
  return (u, v) => {
    const x = Math.min(cols - 1e-6, Math.max(0, u * cols)), y = Math.min(rows - 1e-6, Math.max(0, v * rows));
    const i = Math.floor(x), j = Math.floor(y);
    let fx = x - i, fy = y - j;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const at = (a: number, b: number) => grid[b * (cols + 1) + a];
    const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
    const bottom = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };
}

export function hueAt(dark: boolean, t: number): [number, number, number] {
  const pal = dark ? DARK_HUES : LIGHT_HUES;
  const n = pal.length;
  const s = (((t % 1) + 1) % 1) * n;
  const i0 = Math.floor(s) % n, i1 = (i0 + 1) % n;
  let f = s - Math.floor(s);
  f = f * f * (3 - 2 * f);
  return [0, 1, 2].map((c) => pal[i0][c] * (1 - f) + pal[i1][c] * f) as [number, number, number];
}

const FIELD_SHIFT = 2;
const DARKNESS = Float32Array.from({ length: 256 }, (_, i) => darkness(i / 255));

function hueLut(dark: boolean): Float32Array {
  const lut = new Float32Array(256 * 3);
  for (let i = 0; i < 256; i++) lut.set(hueAt(dark, i / 256), i * 3);
  return lut;
}

export function rasterDots(grid: DotGrid, w: number, h: number, wanted?: (x: number, y: number) => boolean): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h);
  const cols = Math.ceil(w / grid.step) + 1, rows = Math.ceil(h / grid.step) + 1;
  const reach = grid.step;
  for (let j = -1; j < rows; j++) {
    for (let i = -1; i < cols; i++) {
      if (wanted) {
        const mx = (i + 0.5) * grid.step, my = (j + 0.5) * grid.step;
        if (!wanted(mx, my) && !wanted(mx - reach, my - reach) && !wanted(mx + reach, my - reach) && !wanted(mx - reach, my + reach) && !wanted(mx + reach, my + reach)) continue;
      }
      const [cx, cy, r] = dotCenter(grid, i, j);
      const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(w - 1, Math.ceil(cx + r + 1));
      const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(h - 1, Math.ceil(cy + r + 1));
      for (let y = y0; y <= y1; y++) {
        const dy = y + 0.5 - cy;
        const row = y * w;
        for (let x = x0; x <= x1; x++) {
          const dx = x + 0.5 - cx;
          const c = r + 0.5 - Math.sqrt(dx * dx + dy * dy);
          if (c <= 0) continue;
          const v = c >= 1 ? 255 : c * 255;
          if (v > out[row + x]) out[row + x] = v;
        }
      }
    }
  }
  return out;
}

function smoothFields(seed: WatermarkSeed, px: Uint8ClampedArray, w: number, h: number) {
  const cols = (w >> FIELD_SHIFT) + 1, rows = (h >> FIELD_SHIFT) + 1;
  const strengthAt = smoothNoise(seed.layout.subarray(4), 9, 12);
  const tintAt = smoothNoise(seed.layout.subarray(0, 4).map((x) => ~x), 4, 6);
  const bg = backgroundLuma(px, w, h);
  const strength = new Float32Array(cols * rows), tint = new Float32Array(cols * rows), background = new Float32Array(cols * rows);
  const cell = 1 << FIELD_SHIFT;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x = i * cell + cell / 2, y = j * cell + cell / 2, k = j * cols + i;
      strength[k] = strengthAt(x / w, y / h);
      tint[k] = tintAt(x / w, y / h);
      background[k] = bg(Math.min(w - 1, x), Math.min(h - 1, y));
    }
  }
  return { cols, strength, tint, background };
}

export function luma(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function darkness(l: number): number {
  return 1 / (1 + Math.exp((l - 0.46) * 12));
}

export function inkWeight(pixel: number, background: number): number {
  return Math.min(1, Math.max(0, (Math.abs(pixel - background) - 0.2) / 0.2));
}

function backgroundLuma(px: Uint8ClampedArray, w: number, h: number): (x: number, y: number) => number {
  const cell = Math.max(2, Math.ceil(w / 90));
  const cols = Math.ceil(w / cell), rows = Math.ceil(h / cell);
  const sum = new Float32Array(cols * rows), count = new Uint32Array(cols * rows);
  const stride = Math.max(1, Math.floor(cell / 4));
  for (let y = 0; y < h; y += stride) {
    const row = Math.floor(y / cell) * cols;
    for (let x = 0; x < w; x += stride) {
      const i = (y * w + x) * 4, k = row + Math.floor(x / cell);
      sum[k] += luma(px[i], px[i + 1], px[i + 2]);
      count[k]++;
    }
  }
  const mean = sum.map((s, k) => (count[k] ? s / count[k] : 1));
  const blurred = new Float32Array(mean.length);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      let s = 0, n = 0;
      for (let b = Math.max(0, j - 1); b <= Math.min(rows - 1, j + 1); b++) {
        for (let a = Math.max(0, i - 1); a <= Math.min(cols - 1, i + 1); a++) {
          s += mean[b * cols + a];
          n++;
        }
      }
      blurred[j * cols + i] = s / n;
    }
  }
  return (x, y) => {
    const fx = Math.min(cols - 1, Math.max(0, x / cell - 0.5)), fy = Math.min(rows - 1, Math.max(0, y / cell - 0.5));
    const i = Math.floor(fx), j = Math.floor(fy), i1 = Math.min(cols - 1, i + 1), j1 = Math.min(rows - 1, j + 1);
    const tx = fx - i, ty = fy - j;
    const top = blurred[j * cols + i] * (1 - tx) + blurred[j * cols + i1] * tx;
    const bottom = blurred[j1 * cols + i] * (1 - tx) + blurred[j1 * cols + i1] * tx;
    return top * (1 - ty) + bottom * ty;
  };
}

export function pageWave(g: Pick<Geometry, "amplitude" | "wavelength">, diag: number, rand: () => number): (u: number, v: number) => number {
  const k = (2 * Math.PI) / (g.wavelength * (0.9 + rand() * 0.2));
  const ph = [rand(), rand(), rand(), rand(), rand()].map((r) => r * 2 * Math.PI);
  const ke = k / 7.3;
  return (u, v) => {
    const drift = (v / diag) * 2.2;
    const envelope = 0.78 + 0.22 * Math.sin(ke * u + ph[3] + drift * 0.7) + 0.12 * Math.sin(ke * 2.236 * u + ph[4]);
    const s = 0.62 * Math.sin(k * u + ph[0] + drift) + 0.28 * Math.sin(k * 1.618 * u + ph[1] - drift * 1.3) + 0.16 * Math.sin(k * 2.414 * u + ph[2] + drift * 0.6);
    return g.amplitude * envelope * s;
  };
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

function textLayer(m: CanvasRenderingContext2D, phrase: string, g: Geometry, w: number, h: number, angle: number, scale: number, rand: () => number): void {
  const diag = Math.hypot(w, h);
  const lg = { amplitude: g.amplitude * scale, wavelength: g.wavelength * scale };
  const wave = pageWave(lg, diag, rand);
  const x0 = -diag * 0.65;
  const length = diag * 1.3;
  const gap = g.lineGap * (scale < 1 ? 1.35 : 1);
  const turn = angle + (rand() - 0.5) * (scale < 1 ? 0.1 : 0);
  const cos = Math.cos(turn), sin = Math.sin(turn);
  const chars = [...phrase, " "];
  const margin = g.fontSize * 2;
  let y = -diag * 0.6;
  while (y < diag * 0.6) {
    const size = 0.94 + rand() * 0.12;
    const fontSize = g.fontSize * scale * size;
    m.font = `700 ${fontSize}px ${FONT}`;
    const widths = new Map<string, number>();
    const widthOf = (ch: string) => {
      let v = widths.get(ch);
      if (v === undefined) {
        v = m.measureText(ch).width + fontSize * 0.05;
        widths.set(ch, v);
      }
      return v;
    };
    let i = Math.floor(rand() * phrase.length) % chars.length;
    let x = 0;
    while (x < length) {
      const ch = chars[i];
      const cw = widthOf(ch);
      const u = x0 + x + cw / 2;
      const off = wave(u, y);
      const ly = y + off;
      const px = w / 2 + u * cos - ly * sin, py = h / 2 + u * sin + ly * cos;
      if (px > -margin && px < w + margin && py > -margin && py < h + margin) {
        const slope = Math.atan((wave(u + 1, y) - wave(u - 1, y)) / 2) + turn;
        const c = Math.cos(slope), s = Math.sin(slope);
        m.setTransform(c, s, -s, c, px, py);
        m.fillText(ch, -cw / 2, 0);
      }
      x += cw;
      i = (i + 1) % chars.length;
    }
    y += gap * (0.98 + (size - 1) + rand() * 0.1);
  }
  m.setTransform(1, 0, 0, 1, 0, 0);
}

function frame(m: CanvasRenderingContext2D, phrase: string, w: number, h: number): number {
  const size = w / 120;
  const margin = size * 0.9;
  m.save();
  m.font = `600 ${size}px ${FONT}`;
  m.textBaseline = "top";
  const unit = phrase + " ";
  const run = (len: number) => {
    let t = "";
    while (m.measureText(t).width < len) t += unit;
    return t;
  };
  m.fillText(run(w), margin, margin);
  m.fillText(run(w), margin, h - margin - size);
  m.translate(margin, h - margin * 2 - size);
  m.rotate(-Math.PI / 2);
  m.fillText(run(h), 0, 0);
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.translate(w - margin, margin * 2 + size);
  m.rotate(Math.PI / 2);
  m.fillText(run(h), 0, 0);
  m.setTransform(1, 0, 0, 1, 0, 0);
  const rule = Math.max(1, size / 10);
  m.fillRect(margin, margin + size * 1.35, w - 2 * margin, rule);
  m.fillRect(margin, h - margin - size * 1.35, w - 2 * margin, rule);
  m.restore();
  return margin + size * 1.8;
}

function guilloche(m: CanvasRenderingContext2D, w: number, h: number, rand: () => number): void {
  m.save();
  m.lineWidth = Math.max(1, w / 1400);
  const families = [
    { step: w / 62, a1: w / 66, l1: w / 4.7, a2: w / 150, l2: w / 10.7 },
    { step: w / 52, a1: -w / 70, l1: w / 5.5, a2: w / 116, l2: w / 6.8 },
  ];
  const stride = Math.max(2, w / 600);
  for (const f of families) {
    const p1 = rand() * 2 * Math.PI, p2 = rand() * 2 * Math.PI;
    for (let y0 = -f.step * 4; y0 < h + f.step * 4; y0 += f.step) {
      m.beginPath();
      for (let x = 0; x <= w + stride; x += stride) {
        const y = y0 + f.a1 * Math.sin((2 * Math.PI * x) / f.l1 + p1) + f.a2 * Math.cos((2 * Math.PI * (x + 0.3 * y0)) / f.l2 + p2);
        if (x === 0) m.moveTo(x, y); else m.lineTo(x, y);
      }
      m.stroke();
    }
  }
  m.restore();
}

export interface PreparedWatermark {
  width: number;
  height: number;
  apply(ctx: CanvasRenderingContext2D, opacity: number): void;
}

export function prepareWatermark(source: CanvasRenderingContext2D, o: Omit<WatermarkOptions, "opacity">, seed: WatermarkSeed): PreparedWatermark | null {
  const w = source.canvas.width, h = source.canvas.height;
  const phrase = watermarkPhrase(o);
  if (!phrase.replace(/[\s•]/g, "")) return null;
  const g = watermarkGeometry(w);
  const rand = seededRandom(seed.layout);

  const layers = canvas(w, h);
  const m = layers.getContext("2d", { willReadFrequently: true })!;
  m.fillStyle = "#000";
  m.fillRect(0, 0, w, h);
  m.globalCompositeOperation = "lighter";
  m.fillStyle = "#00f";
  const inset = frame(m, phrase, w, h);
  m.save();
  m.beginPath();
  m.rect(inset, inset, w - 2 * inset, h - 2 * inset);
  m.clip();
  m.textBaseline = "middle";
  m.fillStyle = "#f00";
  textLayer(m, phrase, g, w, h, g.angle, 1, rand);
  m.fillStyle = "#0f0";
  textLayer(m, phrase, g, w, h, g.crossAngle, 0.6, rand);
  m.restore();
  const marks = m.getImageData(0, 0, w, h).data;
  m.globalCompositeOperation = "source-over";
  m.fillStyle = "#000";
  m.fillRect(0, 0, w, h);
  m.strokeStyle = "#f00";
  guilloche(m, w, h, rand);
  const lines = m.getImageData(0, 0, w, h).data;
  layers.width = layers.height = 0;

  const main: DotGrid = { step: g.dotStep, radius: g.dotRadius, layout: seed.layout, copy: seed.copy };
  const crossLayout = seed.layout.map((x) => x ^ 0x9e3779b9);
  const crossCopy = seed.copy.map((x) => x ^ 0x7f4a7c15);
  const cross: DotGrid = { step: g.dotStep * 0.75, radius: g.dotRadius * 0.75, layout: crossLayout, copy: crossCopy };
  const covered = (channel: number) => (x: number, y: number) => {
    const xi = Math.round(x), yi = Math.round(y);
    return xi >= 0 && yi >= 0 && xi < w && yi < h && marks[(yi * w + xi) * 4 + channel] > 0;
  };
  const mainDots = rasterDots(main, w, h, covered(0));
  const crossDots = rasterDots(cross, w, h, covered(1));
  const px = source.getImageData(0, 0, w, h).data;
  const fields = smoothFields(seed, px, w, h);
  const phase = rand();
  const lightLut = hueLut(false), deepLut = hueLut(true);

  const count = w * h;
  const textAlpha = new Uint8ClampedArray(count);
  const lineAlpha = new Uint8ClampedArray(count);
  const color = new Uint8ClampedArray(count * 3);
  for (let y = 0, p = 0; y < h; y++) {
    const row = (y >> FIELD_SHIFT) * fields.cols;
    for (let x = 0; x < w; x++, p++) {
      const i = p * 4;
      const line = lines[i];
      if (line === 0 && marks[i] === 0 && marks[i + 1] === 0 && marks[i + 2] === 0) continue;
      const t = Math.max(marks[i + 2], (marks[i] * mainDots[p]) / 255, (marks[i + 1] * crossDots[p] * CROSS_STRENGTH) / 255) / 255;
      if (t <= 0 && line === 0) continue;
      const f = row + (x >> FIELD_SHIFT);
      const n = fields.strength[f];
      const bl = fields.background[f];
      const pl = luma(px[i], px[i + 1], px[i + 2]);
      const ink = inkWeight(pl, bl);
      const dark = DARKNESS[Math.round(bl * 255)] * (1 - ink) + DARKNESS[Math.round(pl * 255)] * ink;
      const ht = x / w * 0.7 + y / h * 0.45 + fields.tint[f] * 0.2 + phase;
      const k = Math.floor((ht - Math.floor(ht)) * 255) * 3;
      const c = p * 3;
      color[c] = lightLut[k] * (1 - dark) + deepLut[k] * dark;
      color[c + 1] = lightLut[k + 1] * (1 - dark) + deepLut[k + 1] * dark;
      color[c + 2] = lightLut[k + 2] * (1 - dark) + deepLut[k + 2] * dark;
      textAlpha[p] = t * (0.7 + 0.3 * n) * (1 + ink * INK_BOOST) * 127.5;
      lineAlpha[p] = (line / 255) * (0.13 + 0.05 * dark) * (0.6 + 0.4 * (1 - n)) * 255;
    }
  }

  return {
    width: w,
    height: h,
    apply(ctx, opacity) {
      const page = ctx.getImageData(0, 0, w, h);
      const d = page.data;
      const k = (2 * TEXT_STRENGTH * Math.min(1, Math.max(0.1, opacity))) / 255;
      for (let p = 0; p < count; p++) {
        const ta = textAlpha[p], la = lineAlpha[p];
        if (ta === 0 && la === 0) continue;
        const a = Math.min(1, ta * k + la / 255);
        const i = p * 4, c = p * 3;
        d[i] += (color[c] - d[i]) * a;
        d[i + 1] += (color[c + 1] - d[i + 1]) * a;
        d[i + 2] += (color[c + 2] - d[i + 2]) * a;
      }
      ctx.putImageData(page, 0, 0);
    },
  };
}

export function drawWatermark(ctx: CanvasRenderingContext2D, o: WatermarkOptions, seed: WatermarkSeed): void {
  prepareWatermark(ctx, o, seed)?.apply(ctx, o.opacity);
}
