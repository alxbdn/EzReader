import { CROP_HANDLES, dragRect, type CropHandle, type CropRect } from "./crop-rect";
import { squareToQuad, type Point, type Quad } from "./page-adjustment";
import { alignedQuad, isConvex } from "./stamp-align";
import { isUpright, regionPixels, regionSize, type StampPicture } from "./stamp-maker";

export type StampCropMode = "crop" | "straighten";

interface Plane { quad: Quad; w: number; h: number; picture: StampPicture }
interface View { x: number; y: number; w: number; h: number }
type State =
  | { mode: "crop"; plane: Plane; box: CropRect }
  | { mode: "straighten"; plane: Plane; quad: Quad };

const FULL: CropRect = { l: 0, t: 0, r: 1, b: 1 };
const MIN_SIZE = 0.01;
const PADDING = 12;
const FLAT_MARGIN = 0.15;
const FLAT_SIDE = 1200;
const ZOOM_MS = 260;

const limit = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

const corners = (b: CropRect, w = 1, h = 1): Quad => [[b.l * w, b.t * h], [b.r * w, b.t * h], [b.r * w, b.b * h], [b.l * w, b.b * h]];

function bounds(q: Quad): CropRect {
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  return { l: Math.min(...xs), t: Math.min(...ys), r: Math.max(...xs), b: Math.max(...ys) };
}

export function flatQuad(quad: Quad): { quad: Quad; margin: number } {
  const map = squareToQuad(quad);
  const m = FLAT_MARGIN;
  const wide = corners({ l: -m, t: -m, r: 1 + m, b: 1 + m }).map(([u, v]) => map(u, v)) as Quad;
  return isConvex(wide) ? { quad: wide, margin: m } : { quad, margin: 0 };
}

export class StampCropper {
  readonly el: HTMLElement;
  private canvas = document.createElement("canvas");
  private dim = document.createElement("div");
  private clip = document.createElement("div");
  private box = document.createElement("div");
  private svg: SVGSVGElement;
  private shade: SVGPathElement;
  private outline: SVGPathElement;
  private cornerBtns: HTMLButtonElement[] = [];
  private image: Plane | null = null;
  private state: State | null = null;
  private past: State[] = [];
  private view: View = { x: 0, y: 0, w: 1, h: 1 };
  private frame = 0;
  private nudged = -1;

  constructor(private onChange: () => void) {
    this.el = document.createElement("div");
    this.el.className = "stm-pic stm-stage";
    this.clip.className = "adj-clip";
    this.dim.className = "adj-dim";
    this.clip.append(this.dim);
    this.box.className = "adj-cropbox";
    for (const hd of CROP_HANDLES) {
      const h = document.createElement("span");
      h.className = `adj-handle ${hd}`;
      h.dataset["h"] = hd;
      this.box.append(h);
    }
    const NS = "http://www.w3.org/2000/svg";
    this.svg = document.createElementNS(NS, "svg");
    this.svg.setAttribute("class", "adj-svg");
    this.shade = document.createElementNS(NS, "path");
    this.shade.setAttribute("class", "adj-warp-dim");
    this.outline = document.createElementNS(NS, "path");
    this.outline.setAttribute("class", "adj-warp-poly");
    this.svg.append(this.shade, this.outline);
    for (let i = 0; i < 4; i++) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "adj-corner";
      b.dataset["corner"] = String(i);
      b.addEventListener("keydown", (e) => this.nudge(e, i));
      b.addEventListener("blur", () => { this.nudged = -1; });
      this.cornerBtns.push(b);
    }
    this.el.append(this.canvas, this.clip, this.box, this.svg, ...this.cornerBtns);
    this.el.addEventListener("pointerdown", (e) => this.press(e));
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => this.draw()).observe(this.el);
  }

  get mode(): StampCropMode { return this.state?.mode ?? "crop"; }
  get canUndo(): boolean { return this.past.length > 0; }

  labelCorners(names: string[]): void {
    this.cornerBtns.forEach((b, i) => b.setAttribute("aria-label", names[i] ?? ""));
  }

  load(picture: StampPicture): void {
    const { width: w, height: h } = picture;
    this.image = { quad: corners(FULL, w, h), w, h, picture };
    this.past = [];
    this.go({ mode: "crop", plane: this.image, box: FULL });
  }

  region(): Quad | null {
    const s = this.state;
    if (!s) return null;
    if (s.mode === "straighten") return s.quad;
    if (s.plane !== this.image) {
      const map = squareToQuad(s.plane.quad);
      return corners(s.box).map(([u, v]) => map(u, v)) as Quad;
    }
    const { l, t, r, b } = s.box;
    return l <= 0 && t <= 0 && r >= 1 && b >= 1 ? null : corners(s.box, s.plane.w, s.plane.h);
  }

  setMode(mode: StampCropMode): void {
    if (!this.state || !this.image || mode === this.state.mode) return;
    const from = this.region() ?? this.image.quad;
    this.past.push(this.state);
    this.go(mode === "straighten" ? this.straightened(from) : this.croppable(from));
  }

  undo(): void {
    const last = this.past.pop();
    if (last) this.go(last);
  }

  private straightened(from: Quad): State {
    const image = this.image!;
    const px = regionPixels(image.picture, from);
    if (!px) return { mode: "straighten", plane: image, quad: from };
    const map = squareToQuad(from);
    const quad = alignedQuad(px).map(([x, y]) => map(x / px.width, y / px.height)) as Quad;
    return { mode: "straighten", plane: image, quad };
  }

  private croppable(from: Quad): State {
    const image = this.image!;
    if (isUpright(from)) {
      const b = bounds(from);
      return {
        mode: "crop",
        plane: image,
        box: { l: limit(b.l / image.w, 0, 1), t: limit(b.t / image.h, 0, 1), r: limit(b.r / image.w, 0, 1), b: limit(b.b / image.h, 0, 1) },
      };
    }
    const { quad, margin } = flatQuad(from);
    const px = regionPixels(image.picture, quad, FLAT_SIDE);
    const picture = document.createElement("canvas");
    if (px) {
      picture.width = px.width;
      picture.height = px.height;
      const id = new ImageData(px.width, px.height);
      id.data.set(px.data);
      picture.getContext("2d")?.putImageData(id, 0, 0);
    }
    const size = regionSize(quad);
    const edge = margin / (1 + 2 * margin);
    return { mode: "crop", plane: { quad, w: size.w, h: size.h, picture }, box: { l: edge, t: edge, r: 1 - edge, b: 1 - edge } };
  }

  private go(next: State): void {
    const same = this.state?.plane === next.plane;
    this.state = next;
    if (same) this.zoom();
    else { cancelAnimationFrame(this.frame); this.view = this.goal(); this.draw(); }
    this.onChange();
  }

  private goal(): View {
    const s = this.state!;
    const { w, h } = s.plane;
    if (s.plane !== this.image || !this.region()) return { x: 0, y: 0, w, h };
    const b = s.mode === "crop" ? bounds(corners(s.box, w, h)) : bounds(s.quad);
    const mx = (b.r - b.l) * 0.16, my = (b.b - b.t) * 0.25;
    const x = limit(b.l - mx, 0, w), y = limit(b.t - my, 0, h);
    return { x, y, w: limit(b.r + mx, 0, w) - x, h: limit(b.b + my, 0, h) - y };
  }

  private zoom(): void {
    cancelAnimationFrame(this.frame);
    const from = this.view, to = this.goal();
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      this.view = to;
      this.draw();
      return;
    }
    let start = -1;
    const step = (now: number) => {
      if (start < 0) start = now;
      const t = limit((now - start) / ZOOM_MS, 0, 1), k = 1 - (1 - t) ** 3;
      const mix = (a: number, b: number) => a + (b - a) * k;
      this.view = { x: mix(from.x, to.x), y: mix(from.y, to.y), w: mix(from.w, to.w), h: mix(from.h, to.h) };
      this.draw();
      if (t < 1) this.frame = requestAnimationFrame(step);
    };
    this.draw();
    this.frame = requestAnimationFrame(step);
  }

  private layout(): { k: number; x: number; y: number } {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    const k = Math.min((w - 2 * PADDING) / this.view.w, (h - 2 * PADDING) / this.view.h);
    return { k, x: (w - this.view.w * k) / 2, y: (h - this.view.h * k) / 2 };
  }

  private draw(): void {
    const s = this.state;
    if (!s || this.el.clientWidth <= 2 * PADDING || this.view.w <= 0 || this.view.h <= 0) return;
    const { k, x, y } = this.layout(), v = this.view;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.max(1, Math.round(v.w * k * dpr));
    this.canvas.height = Math.max(1, Math.round(v.h * k * dpr));
    Object.assign(this.canvas.style, { left: `${x}px`, top: `${y}px`, width: `${v.w * k}px`, height: `${v.h * k}px` });
    const ctx = this.canvas.getContext("2d");
    if (ctx) {
      const z = this.canvas.width / v.w;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(s.plane.picture, -v.x * z, -v.y * z, s.plane.w * z, s.plane.h * z);
    }
    const cropping = s.mode === "crop";
    this.clip.hidden = this.box.hidden = !cropping;
    this.svg.toggleAttribute("hidden", cropping);
    for (const b of this.cornerBtns) b.hidden = cropping;
    const at = ([px, py]: Point): Point => [x + (px - v.x) * k, y + (py - v.y) * k];
    if (s.mode === "crop") {
      const q = corners(s.box, s.plane.w, s.plane.h).map(at);
      for (const el of [this.dim, this.box]) {
        Object.assign(el.style, { left: `${q[0]![0]}px`, top: `${q[0]![1]}px`, width: `${q[2]![0] - q[0]![0]}px`, height: `${q[2]![1] - q[0]![1]}px` });
      }
      this.box.classList.toggle("whole", !this.region());
      return;
    }
    const q = s.quad.map(at);
    const line = `M${q.map((p) => p.join(" ")).join("L")}Z`;
    this.outline.setAttribute("d", line);
    this.shade.setAttribute("d", `M0 0H${this.el.clientWidth}V${this.el.clientHeight}H0Z${line}`);
    this.cornerBtns.forEach((b, i) => { b.style.left = `${q[i]![0]}px`; b.style.top = `${q[i]![1]}px`; });
  }

  private moveCorner(start: Quad, i: number, dx: number, dy: number): Quad | null {
    const { w, h } = this.image!;
    const quad = start.map((p, j): Point => (j === i ? [limit(p[0] + dx, 0, w), limit(p[1] + dy, 0, h)] : p)) as Quad;
    return isConvex(quad) ? quad : null;
  }

  private nudge(e: KeyboardEvent, i: number): void {
    const arrows: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const way = arrows[e.key];
    const s = this.state;
    if (!way || s?.mode !== "straighten") return;
    e.preventDefault();
    const step = (e.shiftKey ? 10 : 1) / this.layout().k;
    const quad = this.moveCorner(s.quad, i, way[0] * step, way[1] * step);
    if (!quad) return;
    if (this.nudged !== i) this.past.push(s);
    this.nudged = i;
    this.state = { ...s, quad };
    this.draw();
    this.onChange();
  }

  private press(e: PointerEvent): void {
    const s = this.state;
    if (e.button !== 0 || !s) return;
    e.preventDefault();
    cancelAnimationFrame(this.frame);
    const target = e.target as HTMLElement;
    if (target.dataset["corner"]) target.focus();
    this.nudged = -1;
    this.el.setPointerCapture(e.pointerId);
    const rect = this.el.getBoundingClientRect();
    const { k, x, y } = this.layout(), v = this.view, { w, h } = s.plane;
    const spot = (ev: PointerEvent): Point => [
      limit((ev.clientX - rect.left - this.el.clientLeft - x) / k + v.x, 0, w),
      limit((ev.clientY - rect.top - this.el.clientTop - y) / k + v.y, 0, h),
    ];
    const from = spot(e);
    const change = this.dragged(s, target, from, 8 / k);
    let moved = false;
    const move = (ev: PointerEvent) => {
      const next = change(spot(ev));
      if (!next) return;
      if (!moved) this.past.push(s);
      moved = true;
      this.state = next;
      this.draw();
      this.onChange();
    };
    const up = () => {
      this.el.removeEventListener("pointermove", move);
      this.el.removeEventListener("pointerup", up);
      this.el.removeEventListener("pointercancel", up);
      this.zoom();
    };
    this.el.addEventListener("pointermove", move);
    this.el.addEventListener("pointerup", up);
    this.el.addEventListener("pointercancel", up);
  }

  private dragged(s: State, target: HTMLElement, from: Point, least: number): (to: Point) => State | null {
    const { w, h } = s.plane;
    if (s.mode === "straighten") {
      const corner = target.dataset["corner"];
      return (to) => {
        const dx = to[0] - from[0], dy = to[1] - from[1];
        const quad = corner !== undefined
          ? this.moveCorner(s.quad, Number(corner), dx, dy)
          : s.quad.map((p): Point => [p[0] + dx, p[1] + dy]) as Quad;
        return quad && { ...s, quad };
      };
    }
    const handle = target.dataset["h"] as CropHandle | undefined;
    if (!handle && (target !== this.box || !this.region())) {
      return (to) => {
        if (Math.abs(to[0] - from[0]) < least || Math.abs(to[1] - from[1]) < least) return null;
        const b = bounds([from, to, from, to]);
        return { ...s, box: { l: b.l / w, t: b.t / h, r: b.r / w, b: b.b / h } };
      };
    }
    return (to) => ({ ...s, box: dragRect(s.box, handle ?? "move", (to[0] - from[0]) / w, (to[1] - from[1]) / h, MIN_SIZE) });
  }
}
