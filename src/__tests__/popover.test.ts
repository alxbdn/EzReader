// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Popover } from "../popover";

function setup(hover = true) {
  const button = document.createElement("button");
  const panel = document.createElement("div");
  panel.append(document.createElement("button"));
  document.body.append(button, panel);
  let busy = false;
  const popover = new Popover(button, panel, { hover, busy: () => busy });
  return { button, panel, popover, setBusy: (on: boolean) => { busy = on; } };
}

const mouse = (el: EventTarget, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: type === "pointerdown" }));
const escape = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  mouse(document.body, "pointerdown");
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("Popover", () => {
  it("opens when the pointer rests on the button, not when it flies over", () => {
    const { button, panel } = setup();
    mouse(button, "pointerenter");
    vi.advanceTimersByTime(150);
    mouse(button, "pointerleave");
    vi.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(true);

    mouse(button, "pointerenter");
    vi.advanceTimersByTime(350);
    expect(panel.hidden).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("true");
  });

  it("closes a little after the pointer leaves, unless it goes into the menu", () => {
    const { button, panel } = setup();
    mouse(button, "pointerenter");
    vi.advanceTimersByTime(350);
    mouse(button, "pointerleave");
    vi.advanceTimersByTime(100);
    mouse(panel, "pointerenter");
    vi.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(false);
    mouse(panel, "pointerleave");
    vi.advanceTimersByTime(350);
    expect(panel.hidden).toBe(true);
  });

  it("stays after a click, until a click on the button or outside", () => {
    const { button, panel } = setup();
    button.click();
    mouse(button, "pointerleave");
    vi.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(false);
    button.click();
    expect(panel.hidden).toBe(true);

    button.click();
    mouse(panel, "pointerdown");
    expect(panel.hidden).toBe(false);
    mouse(document.body, "pointerdown");
    expect(panel.hidden).toBe(true);
  });

  it("a click keeps the menu that the pointer opened", () => {
    const { button, panel } = setup();
    mouse(button, "pointerenter");
    vi.advanceTimersByTime(350);
    button.click();
    expect(panel.hidden).toBe(false);
    mouse(button, "pointerleave");
    vi.advanceTimersByTime(1000);
    expect(panel.hidden).toBe(false);
  });

  it("closes on Escape and gives the focus back, but not while it is busy", () => {
    const { button, panel, setBusy } = setup();
    button.click();
    setBusy(true);
    escape();
    expect(panel.hidden).toBe(false);
    setBusy(false);
    escape();
    expect(panel.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it("opens one menu at a time, and only on a click when asked", () => {
    const first = setup(false), second = setup();
    mouse(first.button, "pointerenter");
    vi.advanceTimersByTime(1000);
    expect(first.panel.hidden).toBe(true);
    first.button.click();
    second.popover.open();
    expect(first.panel.hidden).toBe(true);
    expect(second.panel.hidden).toBe(false);
  });
});
