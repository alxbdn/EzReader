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

  it("steps, types and resets the zoom", () => {
    const actions = { step: vi.fn(), set: vi.fn(), real: vi.fn() };
    const z = new ZoomControl(actions, { min: 0.25, max: 4 });
    document.body.append(z.el);
    z.show(67.4);
    expect(z.label.textContent).toBe("67 %");
    const [up, down] = Array.from(z.el.querySelectorAll<HTMLButtonElement>(".zoom-stack-btn"));
    up!.click();
    down!.click();
    z.el.querySelector<HTMLButtonElement>(".tb-real")!.click();
    expect(actions.step.mock.calls).toEqual([[1], [-1]]);
    expect(actions.real).toHaveBeenCalledOnce();
    z.label.click();
    const input = z.el.querySelector<HTMLInputElement>(".zoom-input")!;
    input.value = "150 %";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(actions.set).toHaveBeenCalledWith(150);
    z.label.click();
    input.value = "900";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(actions.set).toHaveBeenCalledOnce();
  });

  it("asks for the other theme and follows the app theme", async () => {
    document.documentElement.dataset["theme"] = "light";
    const toggle = vi.fn();
    const s = new ThemeSwitch(toggle);
    s.el.click();
    expect(toggle).toHaveBeenCalledWith(true);
    document.documentElement.dataset["theme"] = "dark";
    await Promise.resolve();
    expect(s.el.getAttribute("aria-checked")).toBe("true");
  });
});
