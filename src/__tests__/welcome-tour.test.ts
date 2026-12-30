// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTranslations } from "../i18n";
import type { OpeningMode } from "../settings";
import { cardPlace, WelcomeTour, type TourStep, type WelcomeTourDeps } from "../welcome-tour";

const SEEN = "ezreader.welcome-tour";
let steps: TourStep[];
let tour: WelcomeTour;

function build(over: Partial<WelcomeTourDeps> = {}, chosen: OpeningMode | null = null) {
  let mode = chosen;
  const deps = {
    texts: () => getTranslations("en"),
    openingMode: () => mode,
    chooseOpening: vi.fn((m: OpeningMode) => { mode = m; }),
    isDefaultReader: vi.fn(async () => false),
    setDefaultReader: vi.fn(async () => {}),
    confirmsDefaultReader: true,
    quickLookAvailable: async () => true,
    readAloudAvailable: async () => true,
    canEdit: () => true,
    stage: { enter: vi.fn(), show: vi.fn((s: TourStep) => { steps.push(s); }), leave: vi.fn() },
    ...over,
  };
  tour = new WelcomeTour(deps);
  return deps;
}

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(`.tour-card ${s}`);
const click = (s: string) => $(s)!.click();
const text = () => document.querySelector(".tour-card")!.textContent!;
const press = (key: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e;
};

beforeEach(() => { steps = []; localStorage.clear(); });
afterEach(() => {
  if (tour.isOpen) {
    if (!$(".tour-skip")) { $(".tour-choice")?.click(); $(".tour-next")!.click(); }
    ($(".tour-skip") ?? $(".tour-next"))?.click();
  }
  document.body.innerHTML = "";
});

describe("welcome tour", () => {
  it("asks where files open before it lets the reader go on", async () => {
    const deps = build();
    await tour.start();
    expect($(".tour-skip")).toBeNull();
    expect($(".tour-never")).toBeNull();
    expect($(".tour-next")!.getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelectorAll('.tour-choice[aria-checked="true"]')).toHaveLength(0);

    click(".tour-next");
    expect(document.querySelector(".tour-nudge")).not.toBeNull();
    press("Escape");
    expect(tour.isOpen).toBe(true);
    expect(steps).toEqual(["start"]);

    click('.tour-choice[data-mode="windows"]');
    expect(deps.chooseOpening).toHaveBeenCalledWith("windows");
    expect($(".tour-next")!.hasAttribute("aria-disabled")).toBe(false);
    click(".tour-next");
    expect(steps.at(-1)).toBe("listen");
  });

  it("keeps an earlier choice", async () => {
    build({}, "tabs");
    await tour.start();
    expect($('.tour-choice[data-mode="tabs"]')!.getAttribute("aria-checked")).toBe("true");
    expect($(".tour-pill")).toBeNull();
    click(".tour-next");
    expect(steps.at(-1)).toBe("listen");
  });

  it("walks through every step and never comes back by itself", async () => {
    const deps = build({}, "tabs");
    await tour.offer();
    for (let i = 0; i < 6; i++) click(".tour-next");
    expect(steps).toEqual(["start", "listen", "annotate", "edit", "panel", "chapters", "end"]);
    expect(text()).toContain("from the Tools menu");
    expect($(".tour-startup")!.textContent).toBe("EzReader Quick Look starts with Windows.\nKeep it on in your startup apps for this feature to work.");
    click(".tour-next");
    expect(tour.isOpen).toBe(false);
    expect(deps.stage.leave).toHaveBeenCalledOnce();
    expect(localStorage.getItem(SEEN)).toBe("seen");
    build({}, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
    await tour.start();
    expect(tour.isOpen).toBe(true);
  });

  it("comes back at the next launch after a plain skip", async () => {
    build({}, "tabs");
    await tour.offer();
    click(".tour-next");
    click(".tour-skip");
    expect(tour.isOpen).toBe(false);
    await tour.offer();
    expect(tour.isOpen).toBe(false);
    build({}, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(true);
  });

  it("stays away after a skip with Never show again", async () => {
    build({}, "tabs");
    await tour.offer();
    click(".tour-next");
    click(".tour-never input");
    click(".tour-next");
    expect($<HTMLInputElement>(".tour-never input")!.checked).toBe(true);
    press("Escape");
    expect(tour.isOpen).toBe(false);
    expect(localStorage.getItem(SEEN)).toBe("seen");
  });

  it("sets the default reader only when the tour closes", async () => {
    const deps = build({}, "tabs");
    await tour.start();
    click(".tour-default input");
    for (let i = 0; i < 6; i++) click(".tour-next");
    expect(text()).toContain("Windows will now ask you");
    expect(deps.setDefaultReader).not.toHaveBeenCalled();
    click(".tour-next");
    expect(deps.setDefaultReader).toHaveBeenCalledOnce();
  });

  it("hides what does not apply", async () => {
    build({ isDefaultReader: async () => true, quickLookAvailable: async () => { throw new Error("mac"); } }, "tabs");
    await tour.start();
    expect($(".tour-default")).toBeNull();
    for (let i = 0; i < 6; i++) click(".tour-next");
    expect($(".tour-tip")).toBeNull();
  });

  it("waits for a document that can change, and skips the editing steps on replay", async () => {
    build({ canEdit: () => false }, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
    await tour.start();
    expect($(".tour-count")!.textContent).toBe("1 / 5");
    click(".tour-next");
    click(".tour-next");
    expect(steps).toEqual(["start", "listen", "panel"]);
  });

  it("explains the sound button, the sentences and the mini player", async () => {
    build({}, "tabs");
    await tour.start();
    click(".tour-next");
    expect($("h2")!.textContent).toBe("Read aloud");
    expect([...document.querySelectorAll(".tour-text b")].map((b) => b.textContent)).toEqual(["Click the sound button", "Click a sentence", "Drag the mini player"]);
  });

  it.each([["are missing", async () => false], ["cannot be checked", async () => { throw new Error("no"); }]])("leaves Read aloud out when the voices %s", async (_, readAloudAvailable) => {
    build({ readAloudAvailable }, "tabs");
    await tour.start();
    expect($(".tour-count")!.textContent).toBe("1 / 6");
    click(".tour-next");
    expect(steps).toEqual(["start", "annotate"]);
  });

  it("keeps app shortcuts away and moves with the arrows", async () => {
    build({}, "tabs");
    await tour.start();
    const app = vi.fn();
    window.addEventListener("keydown", app);
    expect(press("o", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(app).not.toHaveBeenCalled();
    click(".tour-next");
    press("ArrowRight");
    press("ArrowLeft");
    expect(steps).toEqual(["start", "listen", "annotate", "listen"]);
    window.removeEventListener("keydown", app);
  });

  it("leaves the keyboard to a dialog above it", async () => {
    build({}, "tabs");
    await tour.start();
    click(".tour-next");
    const dialog = document.createElement("div");
    dialog.className = "modal-backdrop";
    document.body.append(dialog);
    press("Escape");
    expect(tour.isOpen).toBe(true);
    dialog.remove();
  });

  it("reports when it is closed", async () => {
    build({}, "tabs");
    const done = vi.fn();
    await tour.closed;
    await tour.start();
    void tour.closed.then(done);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    click(".tour-next");
    click(".tour-skip");
    await tour.closed;
    expect(done).toHaveBeenCalled();
  });
});

describe("card place", () => {
  const room = { width: 1000, height: 600 };
  const card = { width: 400, height: 200 };
  const box = { left: 10, top: 50, right: 200, bottom: 90 };
  it("stands clear of what it points at", () => {
    expect(cardPlace("annotate", [box], card, room, 210)).toEqual({ left: 228, top: 108 });
    expect(cardPlace("chapters", [box], card, room, 210)).toEqual({ left: 218, top: 50 });
    expect(cardPlace("listen", [{ left: 48, top: 45, right: 88, bottom: 85 }, { left: 620, top: 300, right: 990, bottom: 590 }], card, room, 210)).toEqual({ left: 48, top: 103 });
    expect(cardPlace("end", [], card, room, 210)).toEqual({ left: 300, top: 200 });
  });
  it("stays in the window", () => {
    expect(cardPlace("panel", [{ left: 0, top: 500, right: 900, bottom: 590 }], card, room, 900)).toEqual({ left: 584, top: 384 });
  });
});
