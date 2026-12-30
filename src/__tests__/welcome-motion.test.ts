// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountWelcomeMotion } from "../welcome-motion";

let reduced: boolean;
let reduceChanged: () => void;
let focused: boolean;
let screen: HTMLElement;
let animation: { currentTime: number };
let drawing: { pauseAnimations: ReturnType<typeof vi.fn>; setCurrentTime: ReturnType<typeof vi.fn> };

function mount(): void {
  document.body.innerHTML = `<div id="welcome-screen"><div class="welcome-art"><svg><path><animate/></path></svg></div></div>`;
  screen = document.getElementById("welcome-screen")!;
  animation = { currentTime: -1 };
  drawing = { pauseAnimations: vi.fn(), setCurrentTime: vi.fn() };
  Object.assign(screen.querySelector(".welcome-art")!, { getAnimations: () => [animation] });
  Object.assign(screen.querySelector("svg")!, drawing);
  mountWelcomeMotion(screen);
}

function movesIn(ms: number): boolean {
  const before = animation.currentTime;
  vi.advanceTimersByTime(ms);
  return animation.currentTime !== before;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  reduced = false;
  focused = true;
  vi.stubGlobal("matchMedia", () => ({
    get matches() { return reduced; },
    addEventListener: (_: string, listener: () => void) => { reduceChanged = listener; },
  }));
  vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("welcome card motion", () => {
  it("plays the styles and the drawings from one clock", () => {
    mount();
    expect(drawing.pauseAnimations).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(1000);
    expect(animation.currentTime).toBeGreaterThan(900);
    expect(drawing.setCurrentTime).toHaveBeenLastCalledWith(animation.currentTime / 1000);
  });

  it("draws at most 30 frames per second", () => {
    mount();
    drawing.setCurrentTime.mockClear();
    vi.advanceTimersByTime(1000);
    expect(drawing.setCurrentTime.mock.calls.length).toBeLessThanOrEqual(31);
  });

  it("stays still when the system asks for less motion", () => {
    reduced = true;
    mount();
    expect(movesIn(500)).toBe(false);
    reduced = false;
    reduceChanged();
    expect(movesIn(500)).toBe(true);
  });

  it("stops in the background and goes on from the same place", () => {
    mount();
    vi.advanceTimersByTime(500);
    window.dispatchEvent(new Event("blur"));
    const stopped = animation.currentTime;
    expect(movesIn(5000)).toBe(false);
    window.dispatchEvent(new Event("focus"));
    expect(animation.currentTime).toBe(stopped);
    expect(movesIn(100)).toBe(true);
  });

  it("plays under the pointer while another window has the focus", () => {
    mount();
    focused = false;
    window.dispatchEvent(new Event("blur"));
    screen.dispatchEvent(new Event("pointerenter"));
    expect(movesIn(100)).toBe(true);
    screen.dispatchEvent(new Event("pointerleave"));
    expect(movesIn(100)).toBe(false);
  });

  it("stops while a document is open", async () => {
    mount();
    screen.classList.add("hidden");
    await Promise.resolve();
    expect(movesIn(500)).toBe(false);
    screen.classList.remove("hidden");
    await Promise.resolve();
    expect(movesIn(500)).toBe(true);
  });
});
