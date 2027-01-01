// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ColorRow, hsvToRgb, parseHex, rgbToHsv } from "../color-row";

const black = { r: 0, g: 0, b: 0 };

function setup(noneTitle?: string) {
  const onPick = vi.fn();
  const row = new ColorRow({ title: "Ink", presets: [["#000000", "Black"], ["#2563eb", "Blue"]], customTitle: "Custom", onPick, ...(noneTitle ? { noneTitle } : {}) });
  document.body.append(row.el);
  const q = <T extends HTMLElement>(css: string) => row.el.querySelector<T>(css)!;
  return { row, onPick, q, menu: q(".color-menu"), drop: q<HTMLButtonElement>(".color-drop") };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("parseHex", () => {
  it("reads six or three digits, with or without #", () => {
    expect(parseHex("#1D4ED8")).toEqual({ r: 29, g: 78, b: 216 });
    expect(parseHex("1d4ed8")).toEqual({ r: 29, g: 78, b: 216 });
    expect(parseHex("#fff")).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHex("#12345")).toBeNull();
    expect(parseHex("blue")).toBeNull();
  });
});

describe("rgb and hsv", () => {
  it("convert both ways", () => {
    for (const c of [{ r: 220, g: 38, b: 38 }, { r: 29, g: 78, b: 216 }, black, { r: 255, g: 255, b: 255 }]) {
      const [h, s, v] = rgbToHsv(c);
      expect(hsvToRgb(h, s, v)).toEqual(c);
    }
  });
});

describe("ColorRow", () => {
  it("a typed code picks the colour; a wrong one puts the old one back", () => {
    const { row, onPick, q } = setup();
    row.set(black);
    const input = q<HTMLInputElement>(".color-hex input");
    expect(input.value).toBe("#000000");
    input.value = "#dc2626";
    input.dispatchEvent(new Event("change"));
    expect(onPick).toHaveBeenCalledWith({ r: 220, g: 38, b: 38 });
    input.value = "nope";
    input.dispatchEvent(new Event("change"));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("#DC2626");
  });

  it("shows the presets and the full picker at once, and a preset closes the menu", () => {
    const { onPick, q, menu, drop } = setup();
    expect(menu.hidden).toBe(true);
    drop.click();
    expect(menu.hidden).toBe(false);
    expect(q(".color-picker").hidden).toBe(false);
    expect(menu.querySelector(".custom")).toBeNull();

    const hue = q<HTMLInputElement>(".cp-hue");
    hue.value = "240";
    hue.dispatchEvent(new Event("input"));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(menu.hidden).toBe(false);

    q<HTMLButtonElement>("[data-hex='#2563eb']").click();
    expect(onPick).toHaveBeenLastCalledWith({ r: 37, g: 99, b: 235 });
    expect(menu.hidden).toBe(true);
    expect(q("[data-hex='#2563eb']").classList.contains("on")).toBe(true);
  });

  it("shows no colour on the dot, and offers it only where it makes sense", () => {
    const { row, onPick, q } = setup("None");
    row.offerNone(false);
    expect(q(".color-swatch.none").hidden).toBe(true);
    row.offerNone(true);
    q<HTMLButtonElement>(".color-swatch.none").click();
    expect(onPick).toHaveBeenCalledWith(null);
    expect(q(".color-dot").classList.contains("none")).toBe(true);
  });
});
