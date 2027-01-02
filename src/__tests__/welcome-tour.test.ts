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

const ORDER: TourStep[] = ["open", "browse", "home", "listen", "fill", "annotate", "marks", "edit", "pages", "end"];
const title = () => $("h2")!.textContent;
const size = () => document.querySelectorAll(".tour-progress i").length;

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
    expect($(".tour-back")).toBeNull();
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
    expect(steps.at(-1)).toBe("open");
  });

  it("keeps an earlier choice", async () => {
    build({}, "tabs");
    await tour.start();
    expect($('.tour-choice[data-mode="tabs"]')!.getAttribute("aria-checked")).toBe("true");
    click(".tour-next");
    expect(steps.at(-1)).toBe("open");
  });

  it("walks through every step and never comes back by itself", async () => {
    const deps = build({}, "tabs");
    await tour.offer();
    expect(document.body.dataset["tour"]).toBe("start");
    for (let i = 0; i < 10; i++) click(".tour-next");
    expect(steps).toEqual(["start", ...ORDER]);
    expect(title()).toBe("All set");
    expect(text()).toContain("You can replay this tour from the Tools menu.");
    expect($(".tour-tip")!.textContent).toContain("Preview without opening");
    expect($(".tour-skip")).toBeNull();
    expect($(".tour-next")!.textContent).toBe("Start reading");
    click(".tour-next");
    expect(tour.isOpen).toBe(false);
    expect(document.body.dataset["tour"]).toBeUndefined();
    expect(deps.stage.leave).toHaveBeenCalledOnce();
    build({}, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
    await tour.start();
    expect(tour.isOpen).toBe(true);
    expect(steps.at(-1)).toBe("start");
  });

  it.each(["the button", "Escape"])("stays away after a skip with %s", async (way) => {
    build({}, "tabs");
    await tour.offer();
    click(".tour-next");
    if (way === "Escape") press("Escape");
    else click(".tour-skip");
    expect(tour.isOpen).toBe(false);
    build({}, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
  });

  it("tells a reader who closed the older tour what is new, one time", async () => {
    localStorage.setItem(SEEN, "seen");
    build({}, "tabs");
    await tour.offer();
    expect(title()).toBe("A lot has changed");
    expect(text()).toContain("See what's new in under a minute.");
    expect($(".tour-choice")).toBeNull();
    expect($(".tour-next")!.textContent).toBe("Show me");
    press("Enter");
    expect(steps).toEqual(["news", "open"]);
    click(".tour-skip");
    build({}, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
  });

  it("gives each step one title and one line", async () => {
    build({}, "tabs");
    await tour.start();
    for (const step of ORDER.slice(0, -1)) {
      click(".tour-next");
      expect(steps.at(-1)).toBe(step);
      expect(document.querySelectorAll(".tour-card :is(h2, p)")).toHaveLength(2);
    }
  });

  it("sets the default reader only when the tour closes", async () => {
    const deps = build({}, "tabs");
    await tour.start();
    click(".tour-default input");
    for (let i = 0; i < 10; i++) click(".tour-next");
    expect(text()).toContain("Windows will now ask you");
    expect(deps.setDefaultReader).not.toHaveBeenCalled();
    click(".tour-next");
    expect(deps.setDefaultReader).toHaveBeenCalledOnce();
  });

  it("hides what does not apply", async () => {
    build({ isDefaultReader: async () => true, quickLookAvailable: async () => { throw new Error("mac"); } }, "tabs");
    await tour.start();
    expect($(".tour-default")).toBeNull();
    for (let i = 0; i < 10; i++) click(".tour-next");
    expect(steps.at(-1)).toBe("end");
    expect($(".tour-tip")).toBeNull();
    expect($(".tour-next")!.textContent).toBe("Start reading");
  });

  it("waits for a document that can change, and skips the editing steps on replay", async () => {
    build({ canEdit: () => false }, "tabs");
    await tour.offer();
    expect(tour.isOpen).toBe(false);
    await tour.start();
    expect(size()).toBe(7);
    for (let i = 0; i < 5; i++) click(".tour-next");
    expect(steps).toEqual(["start", "open", "browse", "home", "listen", "marks"]);
  });

  it.each([["are missing", async () => false], ["cannot be checked", async () => { throw new Error("no"); }]])("leaves Read aloud out when the voices %s", async (_, readAloudAvailable) => {
    build({ readAloudAvailable }, "tabs");
    await tour.start();
    expect(size()).toBe(10);
    for (let i = 0; i < 4; i++) click(".tour-next");
    expect(steps).toEqual(["start", "open", "browse", "home", "fill"]);
  });

  it("puts a red copy of the button above the dark layer", async () => {
    const nav = document.createElement("nav");
    nav.className = "ws-tabs";
    nav.innerHTML = '<button class="ws-home"><svg></svg></button><button aria-haspopup="menu"><svg></svg><span>Open</span></button>';
    document.body.append(nav);
    const shape = { left: 50, top: 4, right: 86, bottom: 32, width: 36, height: 28 } as DOMRect;
    for (const el of nav.querySelectorAll("*")) el.getBoundingClientRect = () => shape;
    build({}, "tabs");
    await tour.start();
    expect(document.querySelector(".tour-target")).toBeNull();
    click(".tour-next");
    const copy = document.querySelector<HTMLElement>(".tour-target")!;
    expect([copy.textContent, copy.style.left, copy.style.width, copy.style.height]).toEqual(["Open", "50px", "36px", "28px"]);
    expect(document.querySelectorAll(".tour-lit")).toHaveLength(0);
    expect(document.querySelector<HTMLElement>(".tour-card")!.style.top).toBe("50px");
    click(".tour-next");
    expect(document.querySelector(".tour-target")).toBeNull();
    click(".tour-next");
    expect(document.querySelectorAll(".tour-target")).toHaveLength(1);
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
    expect(steps).toEqual(["start", "open", "browse", "open"]);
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
  const button = { left: 48, top: 45, right: 88, bottom: 85 };
  const row = { left: 10, top: 90, right: 500, bottom: 125 };
  const panel = { left: 3, top: 50, right: 200, bottom: 190 };
  it("stands clear of what it points at", () => {
    expect(cardPlace(button, [], null, card, room, 210)).toEqual({ left: 48, top: 103 });
    expect(cardPlace(button, [row], null, card, room, 210)).toEqual({ left: 228, top: 143 });
    expect(cardPlace(button, [{ left: 620, top: 300, right: 990, bottom: 590 }], null, card, room, 210)).toEqual({ left: 48, top: 103 });
    expect(cardPlace(null, [button, panel], panel, card, room, 210)).toEqual({ left: 218, top: 58 });
    expect(cardPlace(null, [], null, card, room, 210)).toEqual({ left: 300, top: 200 });
  });
  it("stays in the window", () => {
    const low = { left: 0, top: 500, right: 900, bottom: 590 };
    expect(cardPlace(null, [low], low, card, room, 900)).toEqual({ left: 584, top: 384 });
  });
});
