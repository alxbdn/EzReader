const SPACING   = 22;
const RADIUS    = 170;
const PUSH      = 14;
const SPRING    = 0.03;
const DAMPING   = 0.86;
const RETURN_EASE = 0.01;
const FOLLOW    = 0.08;
const PRESENCE_EASE = 0.025;
const PRESENCE_FADE = 0.008;
const GLOW_EASE = 0.04;
const GLOW_FADE = 0.012;
const BASE_SIZE = 1;
const GLOW_SIZE = 1.6;
const RIPPLE_SPEED = 3.5;
const RIPPLE_WIDTH = 90;
const MAX_RIPPLES = 3;
const ACCENT = [229, 57, 53];
const GLOW_LEVELS = 12;
const STILL_OFFSET = 0.05;
const STILL_SPEED = 0.01;
const STILL_GLOW = 0.4 / GLOW_LEVELS;
const STEP_MS = 1000 / 480;
const MAX_STEPS = 16;
const SLOW_FRAME_LIMIT = 15;
const TILE = 352;
const DOT_PAD = BASE_SIZE + GLOW_SIZE + 1;

interface Quality {
  minFrameMs: number; slowFrameMs: number; slowFrameWeight: number;
  visibleMove: number; fastMove: number; slowRepaintEvery: number; rippleReach: number;
}
const FULL: Quality = {
  minFrameMs: 0, slowFrameMs: 22, slowFrameWeight: 2,
  visibleMove: 0.1, fastMove: 0.1, slowRepaintEvery: 1, rippleReach: 900,
};
const SAVING: Quality = {
  minFrameMs: 13, slowFrameMs: 45, slowFrameWeight: 1,
  visibleMove: 0.25, fastMove: 0.6, slowRepaintEvery: 4, rippleReach: 480,
};

interface Dot {
  x: number; y: number; dx: number; dy: number; vx: number; vy: number; glow: number; awake: boolean;
  shownX: number; shownY: number; shownLevel: number;
}
interface Point { x: number; y: number }
interface Ripple extends Point { r: number; reach: number }

const easeOver = (ease: number, steps: number) => 1 - (1 - ease) ** steps;
const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));

export function mountWelcomeDots(screen: HTMLElement): void {
  const layer = document.createElement("div");
  layer.className = "welcome-dots";
  layer.setAttribute("aria-hidden", "true");
  screen.prepend(layer);

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let dots: Dot[] = [];
  let awake: Dot[] = [];
  let tiles: CanvasRenderingContext2D[] = [];
  let tileCols = 0, tileRows = 0, tileSize = TILE;
  let cols = 0, rows = 0, ox = 0, oy = 0;
  let width = 0, height = 0, dpr = 0;
  let pointer: Point | null = null;
  let mouse: Point | null = null;
  let focus: Point | null = null;
  let presence = 0;
  let ripples: Ripple[] = [];
  let frame = 0;
  let last = 0;
  let owed = 0;
  let slowFrames = 0;
  let quality = FULL;
  let tooSlow = false;
  let blurred = false;
  let base: number[] = [113, 113, 122];
  let styles: string[] = [];
  let drawn = 0;

  const hidden = () => screen.classList.contains("hidden") || document.hidden;
  const paused = () => tooSlow || blurred || reduceMotion.matches || hidden();

  function readColors(): void {
    const css = getComputedStyle(document.documentElement);
    const c = css.getPropertyValue("--muted-foreground").trim();
    const m = /^#([0-9a-f]{6})$/i.exec(c);
    if (m) {
      const n = parseInt(m[1], 16);
      base = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    styles = [];
    for (let i = 0; i <= GLOW_LEVELS; i++) {
      const g = i / GLOW_LEVELS;
      const mix = base.map((v, k) => (v + (ACCENT[k] - v) * g) | 0);
      styles.push(`rgba(${mix[0]},${mix[1]},${mix[2]},${0.3 + 0.7 * g})`);
    }
  }

  function layout(): void {
    const ratio = window.devicePixelRatio || 1;
    if (width === screen.clientWidth && height === screen.clientHeight && dpr === ratio) return;
    dpr = ratio;
    width = screen.clientWidth;
    height = screen.clientHeight;
    ox = (width % SPACING) / 2;
    oy = (height % SPACING) / 2;
    cols = Math.ceil((width - ox) / SPACING);
    rows = Math.ceil((height - oy) / SPACING);
    dots = [];
    awake = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = ox + c * SPACING, y = oy + r * SPACING;
        dots.push({ x, y, dx: 0, dy: 0, vx: 0, vy: 0, glow: 0, awake: false, shownX: x, shownY: y, shownLevel: 0 });
      }
    }
    layoutTiles();
    readColors();
    tiles.forEach(paintGrid);
  }

  function layoutTiles(): void {
    const devicePx = Math.round(TILE * dpr);
    const fullWidth = Math.round(width * dpr), fullHeight = Math.round(height * dpr);
    tileSize = devicePx / dpr;
    tileCols = Math.ceil(fullWidth / devicePx);
    tileRows = Math.ceil(fullHeight / devicePx);
    tiles = [];
    for (let r = 0; r < tileRows; r++) {
      for (let c = 0; c < tileCols; c++) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(devicePx, fullWidth - c * devicePx);
        canvas.height = Math.min(devicePx, fullHeight - r * devicePx);
        canvas.style.left = `${c * tileSize}px`;
        canvas.style.top = `${r * tileSize}px`;
        canvas.style.width = `${canvas.width / dpr}px`;
        canvas.style.height = `${canvas.height / dpr}px`;
        const ctx = canvas.getContext("2d")!;
        ctx.setTransform(dpr, 0, 0, dpr, -c * devicePx, -r * devicePx);
        tiles.push(ctx);
      }
    }
    layer.replaceChildren(...tiles.map((ctx) => ctx.canvas));
  }

  function eachDotIn(x0: number, y0: number, x1: number, y1: number, visit: (d: Dot) => void): void {
    const c0 = Math.max(0, Math.ceil((x0 - ox) / SPACING)), c1 = Math.min(cols - 1, Math.floor((x1 - ox) / SPACING));
    const r0 = Math.max(0, Math.ceil((y0 - oy) / SPACING)), r1 = Math.min(rows - 1, Math.floor((y1 - oy) / SPACING));
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) visit(dots[r * cols + c]);
    }
  }

  function wakeRing(center: Point, inner: number, outer: number): void {
    eachDotIn(center.x - outer, center.y - outer, center.x + outer, center.y + outer, (d) => {
      if (d.awake) return;
      const dist = Math.hypot(d.x - center.x, d.y - center.y);
      if (dist < inner || dist >= outer) return;
      d.awake = true;
      awake.push(d);
    });
  }

  function advance(steps: number): boolean {
    let moving = false;
    if (mouse) {
      if (!focus) focus = { ...mouse };
      focus.x += (mouse.x - focus.x) * easeOver(FOLLOW, steps);
      focus.y += (mouse.y - focus.y) * easeOver(FOLLOW, steps);
      if (Math.abs(mouse.x - focus.x) > 0.3 || Math.abs(mouse.y - focus.y) > 0.3) moving = true;
    }
    presence += ((mouse ? 1 : 0) - presence) * easeOver(mouse ? PRESENCE_EASE : PRESENCE_FADE, steps);
    if (mouse && presence > 0.995) presence = 1;
    if (!mouse && presence < 0.02) { presence = 0; focus = null; }
    if (presence > 0 && presence < 1) moving = true;
    for (const r of ripples) r.r += RIPPLE_SPEED * steps;
    ripples = ripples.filter((r) => r.r < r.reach);

    if (focus && presence > 0) wakeRing(focus, 0, RADIUS);
    for (const r of ripples) wakeRing(r, r.r - RIPPLE_WIDTH, r.r + RIPPLE_WIDTH);

    for (const d of awake) {
      let tx = 0, ty = 0, glow = 0, inField = false;
      if (focus && presence > 0) {
        const ex = d.x - focus.x, ey = d.y - focus.y;
        const dist = Math.hypot(ex, ey);
        if (dist < RADIUS && dist > 0.01) {
          inField = presence > 0.05;
          const u = dist / RADIUS;
          const push = (u * (1 - u) * (1 - u)) / (4 / 27) * presence;
          tx = (ex / dist) * PUSH * push;
          ty = (ey / dist) * PUSH * push;
          const t = 1 - u;
          glow = t * t * (3 - 2 * t) * presence;
        }
      }
      for (const r of ripples) {
        const ex = d.x - r.x, ey = d.y - r.y;
        const dist = Math.hypot(ex, ey);
        const band = 1 - Math.abs(dist - r.r) / RIPPLE_WIDTH;
        if (band > 0 && dist > 0.01) {
          const fade = 1 - r.r / r.reach;
          tx += (ex / dist) * 12 * band * fade;
          ty += (ey / dist) * 12 * band * fade;
          glow = Math.max(glow, band * fade);
        }
      }
      const pushed = inField || Math.hypot(tx, ty) >= Math.hypot(d.dx, d.dy);
      for (let i = 0; i < steps; i++) {
        if (pushed) spring(d, tx, ty);
        else glide(d, tx, ty);
      }
      d.glow += (glow - d.glow) * easeOver(glow > d.glow ? GLOW_EASE : GLOW_FADE, steps);
      const still = Math.abs(d.vx) < STILL_SPEED && Math.abs(d.vy) < STILL_SPEED
        && Math.abs(d.dx - tx) < STILL_OFFSET && Math.abs(d.dy - ty) < STILL_OFFSET
        && Math.abs(d.glow - glow) < STILL_GLOW;
      if (!still) moving = true;
      else if (glow === 0 && tx === 0 && ty === 0) settle(d);
    }
    return moving || ripples.length > 0;
  }

  function spring(d: Dot, tx: number, ty: number): void {
    d.vx = (d.vx + (tx - d.dx) * SPRING) * DAMPING;
    d.vy = (d.vy + (ty - d.dy) * SPRING) * DAMPING;
    d.dx += d.vx;
    d.dy += d.vy;
  }

  function glide(d: Dot, tx: number, ty: number): void {
    d.vx *= 0.9;
    d.vy *= 0.9;
    d.dx += (tx - d.dx) * RETURN_EASE + d.vx * 0.1;
    d.dy += (ty - d.dy) * RETURN_EASE + d.vy * 0.1;
  }

  function settle(d: Dot): void {
    d.dx = d.dy = d.vx = d.vy = d.glow = 0;
  }

  function eachTileUnder(d: Dot, visit: (ctx: CanvasRenderingContext2D) => void): void {
    const c0 = clamp(Math.floor((d.shownX - DOT_PAD) / tileSize), tileCols - 1);
    const c1 = clamp(Math.floor((d.shownX + DOT_PAD) / tileSize), tileCols - 1);
    const r0 = clamp(Math.floor((d.shownY - DOT_PAD) / tileSize), tileRows - 1);
    const r1 = clamp(Math.floor((d.shownY + DOT_PAD) / tileSize), tileRows - 1);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) visit(tiles[r * tileCols + c]);
    }
  }

  function erase(d: Dot): void {
    eachTileUnder(d, (ctx) => ctx.clearRect(d.shownX - DOT_PAD, d.shownY - DOT_PAD, 2 * DOT_PAD, 2 * DOT_PAD));
  }

  function paint(d: Dot): void {
    d.shownX = d.x + d.dx;
    d.shownY = d.y + d.dy;
    d.shownLevel = Math.round(d.glow * GLOW_LEVELS);
    const size = BASE_SIZE + GLOW_SIZE * (d.shownLevel / GLOW_LEVELS);
    eachTileUnder(d, (ctx) => {
      ctx.fillStyle = styles[d.shownLevel];
      ctx.beginPath();
      ctx.arc(d.shownX, d.shownY, size, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  function paintGrid(ctx: CanvasRenderingContext2D, index: number): void {
    const left = (index % tileCols) * tileSize, top = Math.floor(index / tileCols) * tileSize;
    ctx.fillStyle = styles[0];
    ctx.beginPath();
    eachDotIn(left - DOT_PAD, top - DOT_PAD, left + tileSize + DOT_PAD, top + tileSize + DOT_PAD, (d) => {
      ctx.moveTo(d.x + BASE_SIZE, d.y);
      ctx.arc(d.x, d.y, BASE_SIZE, 0, Math.PI * 2);
    });
    ctx.fill();
  }

  function repaint(list: Dot[]): void {
    list.forEach(erase);
    list.forEach(paint);
  }

  function needsPaint(d: Dot, all: boolean): boolean {
    const moved = Math.max(Math.abs(d.x + d.dx - d.shownX), Math.abs(d.y + d.dy - d.shownY));
    if (moved >= quality.fastMove) return true;
    if (!all) return false;
    return moved >= quality.visibleMove || (moved > 0 && d.dx === 0 && d.dy === 0) || Math.round(d.glow * GLOW_LEVELS) !== d.shownLevel;
  }

  function drawMoved(final: boolean): void {
    drawn++;
    const all = final || drawn % quality.slowRepaintEvery === 0;
    repaint(awake.filter((d) => needsPaint(d, all)));
    awake = awake.filter((d) => {
      d.awake = d.glow !== 0 || d.dx !== 0 || d.dy !== 0 || d.shownX !== d.x || d.shownY !== d.y || d.shownLevel !== 0;
      return d.awake;
    });
  }

  function rest(): void {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    last = 0;
    owed = 0;
    pointer = mouse = focus = null;
    presence = 0;
    ripples = [];
    if (awake.length === 0) return;
    awake.forEach(settle);
    repaint(awake);
    for (const d of awake) d.awake = false;
    awake = [];
  }

  function keepsUp(elapsed: number): boolean {
    slowFrames = elapsed > quality.slowFrameMs ? slowFrames + quality.slowFrameWeight : Math.max(0, slowFrames - 1);
    if (slowFrames < SLOW_FRAME_LIMIT) return true;
    slowFrames = 0;
    if (quality === SAVING) tooSlow = true;
    else quality = SAVING;
    return !tooSlow;
  }

  function tick(now: number): void {
    frame = 0;
    const elapsed = last ? now - last : STEP_MS;
    if (last && elapsed < quality.minFrameMs) {
      frame = requestAnimationFrame(tick);
      return;
    }
    if (paused() || !keepsUp(elapsed)) {
      rest();
      return;
    }
    last = now;
    owed += elapsed;
    const steps = Math.min(MAX_STEPS, Math.round(owed / STEP_MS));
    owed = Math.min(owed - steps * STEP_MS, STEP_MS / 2);
    if (pointer) {
      mouse = toScreen(pointer);
      pointer = null;
    }
    let moving = steps === 0;
    if (steps > 0) {
      moving = advance(steps);
      drawMoved(!moving);
    }
    if (moving) frame = requestAnimationFrame(tick);
    else { last = 0; owed = 0; }
  }

  function toScreen(p: Point): Point {
    const rect = screen.getBoundingClientRect();
    return { x: p.x - rect.left + screen.scrollLeft, y: p.y - rect.top + screen.scrollTop };
  }

  function wake(): void {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  screen.addEventListener("pointermove", (e) => {
    if (paused()) return;
    pointer = { x: e.clientX, y: e.clientY };
    wake();
  });
  screen.addEventListener("pointerleave", () => {
    pointer = mouse = null;
    if (!paused()) wake();
  });
  screen.addEventListener("pointerdown", (e) => {
    blurred = false;
    if (paused() || ripples.length >= MAX_RIPPLES) return;
    ripples.push({ ...toScreen({ x: e.clientX, y: e.clientY }), r: 0, reach: quality.rippleReach });
    wake();
  });

  window.addEventListener("blur", () => { blurred = true; rest(); });
  window.addEventListener("focus", () => { blurred = false; });
  document.addEventListener("visibilitychange", () => { if (document.hidden) rest(); });
  reduceMotion.addEventListener("change", () => { if (reduceMotion.matches) rest(); });

  new ResizeObserver(() => {
    if (screen.classList.contains("hidden")) rest();
    else if (dpr === 0) requestAnimationFrame(layout);
    else layout();
  }).observe(screen);
  const recolor = () => { readColors(); repaint(dots); };
  new MutationObserver(recolor).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", recolor);
}
