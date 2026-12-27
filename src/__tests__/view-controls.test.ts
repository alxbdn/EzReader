// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { PagesButton, ThemeSwitch, ZoomControl, nextSpread } from "../view-controls";
import type { Translations } from "../i18n";

describe("shared view controls", () => {
  it("cycles one page, odd spread, even spread", () => {
    expect(nextSpread("1")).toBe("2-odd");
    expect(nextSpread("2-odd")).toBe("2-even");
    expect(nextSpread("2-even")).toBe("1");
    const pick = vi.fn();
    const b = new PagesButton(pick);
    b.show("2-odd");
    b.applyTranslations({ ttPages2Even: "Deux pages (paire à gauche)" } as Translations);
    expect(b.el.dataset["cols"]).toBe("2-odd");
    expect(b.el.title).toBe("Deux pages (paire à gauche)");
    b.el.click();
    expect(pick).toHaveBeenCalledWith("2-even");
  });

  it("zooms with the wheel, resets on click and types on double-click", () => {
    const actions = { wheel: vi.fn(), set: vi.fn() };
    const z = new ZoomControl(actions, { min: 0.25, max: 4 });
    document.body.append(z.el);
    z.show(67.4);
    expect(z.label.textContent).toBe("67 %");
    const notch = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    z.el.dispatchEvent(notch);
    z.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 3, deltaMode: 1 }));
    z.el.dispatchEvent(new WheelEvent("wheel", { deltaX: 20 }));
    expect(notch.defaultPrevented).toBe(true);
    expect(actions.wheel.mock.calls).toEqual([[-100], [120]]);
    z.label.click();
    expect(actions.set.mock.calls).toEqual([[100]]);
    const input = z.el.querySelector<HTMLInputElement>(".zoom-input")!;
    expect(input.hidden).toBe(true);
    z.label.dispatchEvent(new MouseEvent("dblclick"));
    expect(input.hidden).toBe(false);
    input.value = "150 %";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(actions.set).toHaveBeenLastCalledWith(150);
    z.label.dispatchEvent(new MouseEvent("dblclick"));
    input.value = "900";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(actions.set).toHaveBeenCalledTimes(2);
  });

  it("shows the current theme and asks for the other one", async () => {
    document.documentElement.dataset["theme"] = "light";
    const toggle = vi.fn();
    const s = new ThemeSwitch(toggle);
    const sun = s.el.innerHTML;
    s.applyTranslations({ ttToDarkTheme: "Vers le sombre", ttToLightTheme: "Vers le clair" } as Translations);
    expect(s.el.title).toBe("Vers le sombre");
    s.el.click();
    expect(toggle).toHaveBeenCalledWith(true);
    document.documentElement.dataset["theme"] = "dark";
    await Promise.resolve();
    expect(s.el.title).toBe("Vers le clair");
    expect(s.el.innerHTML).not.toBe(sun);
  });
});
