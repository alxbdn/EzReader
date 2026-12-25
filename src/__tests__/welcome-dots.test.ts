// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountWelcomeDots } from "../welcome-dots";

const FRAME = 1000 / 60;

interface Work { canvases: Set<HTMLCanvasElement>; dots: number; largest: number }

let work: Work;
let queue: Map<number, FrameRequestCallback>;
let clock: number;
let resize: () => void;
let reduced: boolean;
let mediaListeners: (() => void)[];
let screen: HTMLElement;

const idle = () => queue.size === 0;
const freshWork = (): Work => ({ canvases: new Set(), dots: 0, largest: 0 });

function frame(ms = FRAME): Work {
  work = freshWork();
  clock += ms;
  const due = [...queue.values()];
  queue.clear();
  due.forEach((cb) => cb(clock));
  return work;
}

function framesUntilIdle(limit: number): number {
  let n = 0;
  while (!idle() && n < limit) { frame(); n++; }
  return n;
}

function msUntil(done: () => boolean, ms: number): number {
  const from = clock;
  while (!done() && clock - from < 10000) frame(ms);
  return clock - from;
}

function pointer(type: string, x = 0, y = 0): void {
  screen.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y }));
}

function wiggle(frames: number, ms = FRAME, onFrame: (w: Work) => void = () => {}): void {
  for (let i = 0; i < frames; i++) {
    pointer("pointermove", 900 + Math.cos(i / 6) * 60, 700 + Math.sin(i / 6) * 60);
    onFrame(frame(ms));
  }
}

function mount(width = 1920, height = 1080): void {
  document.body.innerHTML = `<div id="welcome-screen"></div>`;
  screen = document.getElementById("welcome-screen")!;
  Object.defineProperty(screen, "clientWidth", { value: width });
  Object.defineProperty(screen, "clientHeight", { value: height });
  mountWelcomeDots(screen);
  resize();
  expect(work.dots).toBe(0);
  frame();
}

beforeEach(() => {
  work = freshWork();
  queue = new Map();
  clock = 1000;
  reduced = false;
  mediaListeners = [];
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { queue.set(++id, cb); return id; });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => queue.delete(n));
  vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} });
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return query.includes("reduced-motion") && reduced; },
    addEventListener: (_: string, cb: () => void) => mediaListeners.push(cb),
  }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    return {
      canvas: this,
      setTransform() {}, beginPath() {}, moveTo() {}, fill() {},
      clearRect: () => work.canvases.add(this),
      arc: (_x: number, _y: number, size: number) => { work.dots++; work.largest = Math.max(work.largest, size); },
    } as unknown as CanvasRenderingContext2D;
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
});

describe("welcome dots", () => {
  it("draws the grid once, after the first paint, and schedules nothing until the pointer moves", () => {
    mount();
    expect(work.dots).toBeGreaterThan(4000);
    expect(idle()).toBe(true);
  });

  it("keeps the work per frame around the pointer, whatever the window size", () => {
    mount(3840, 2160);
    const canvases = document.querySelectorAll(".welcome-dots canvas").length;
    expect(canvases).toBeGreaterThan(50);
    let most = 0, painted = 0;
    wiggle(240, FRAME, (w) => { most = Math.max(most, w.canvases.size); painted = Math.max(painted, w.dots); });
    expect(painted).toBeGreaterThan(0);
    expect(painted).toBeLessThan(500);
    expect(most).toBeLessThanOrEqual(9);
  });

  it("stops while the pointer rests on the screen", () => {
    mount();
    wiggle(60);
    expect(framesUntilIdle(400)).toBeLessThan(300);
    expect(idle()).toBe(true);
  });

  it("stops soon after the pointer leaves", () => {
    mount();
    wiggle(60);
    pointer("pointerleave");
    expect(framesUntilIdle(400)).toBeLessThan(240);
    expect(idle()).toBe(true);
  });

  it("ends a click ripple and limits how many run together", () => {
    mount();
    for (let i = 0; i < 20; i++) pointer("pointerdown", 400, 400);
    expect(framesUntilIdle(600)).toBeLessThan(420);
    expect(idle()).toBe(true);
  });

  it.each([60, 144, 480])("lights up, fades and ripples at the same speed on a %i Hz display", (hz) => {
    mount();
    const ms = 1000 / hz;
    pointer("pointermove", 900, 700);
    const lit = msUntil(() => work.largest >= 1.8, ms);
    expect(lit).toBeGreaterThan(70);
    expect(lit).toBeLessThan(150);
    pointer("pointerleave");
    const faded = msUntil(idle, ms);
    expect(faded).toBeGreaterThan(1000);
    expect(faded).toBeLessThan(1900);
    pointer("pointerdown", 400, 400);
    const rippled = msUntil(idle, ms);
    expect(rippled).toBeGreaterThan(900);
    expect(rippled).toBeLessThan(1700);
  });

  it("repaints on every frame of a 480 Hz display", () => {
    mount();
    let repaints = 0;
    for (let i = 0; i < 480; i++) {
      pointer("pointermove", 200 + i * 2, 400);
      if (frame(1000 / 480).dots > 0) repaints++;
    }
    expect(repaints).toBeGreaterThan(450);
  });

  it("repaints at most 60 times a second once the computer missed frames", () => {
    mount();
    wiggle(20, 34);
    let repaints = 0;
    for (let i = 0; i < 480; i++) {
      pointer("pointermove", 200 + i * 2, 400);
      if (frame(1000 / 480).dots > 0) repaints++;
    }
    expect(repaints).toBeGreaterThan(40);
    expect(repaints).toBeLessThanOrEqual(80);
  });

  it("falls back to the static grid when frames stay slow", () => {
    mount();
    wiggle(20, 80);
    expect(idle()).toBe(false);
    let largest = 0;
    wiggle(15, 80, (w) => { if (w.dots > 0) largest = w.largest; });
    expect(largest).toBe(1);
    pointer("pointermove", 300, 300);
    pointer("pointerdown", 300, 300);
    expect(idle()).toBe(true);
  });

  it("keeps moving after a single long frame", () => {
    mount();
    wiggle(30);
    pointer("pointermove", 300, 300);
    frame(2000);
    expect(idle()).toBe(false);
  });

  it.each([
    ["the window loses focus", () => window.dispatchEvent(new Event("blur"))],
    ["the page is hidden", () => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }],
    ["a document covers the screen", () => { screen.classList.add("hidden"); resize(); }],
    ["the system asks for reduced motion", () => { reduced = true; mediaListeners.forEach((cb) => cb()); }],
  ])("returns to rest and schedules nothing when %s", (_, pause) => {
    mount();
    wiggle(60);
    work = freshWork();
    pause();
    expect(work.dots).toBeGreaterThan(0);
    expect(work.largest).toBe(1);
    expect(idle()).toBe(true);
    pointer("pointermove", 300, 300);
    expect(idle()).toBe(true);
  });

  it("moves again when the window gets the focus back", () => {
    mount();
    window.dispatchEvent(new Event("blur"));
    window.dispatchEvent(new Event("focus"));
    pointer("pointermove", 300, 300);
    expect(idle()).toBe(false);
  });
});
