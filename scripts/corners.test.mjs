import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync("src/styles/app.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const ROUND_ON_PURPOSE = [
  ".menu-radio.marked::before",
  ".cp-knob", ".cp-hue", ".cp-hue::-webkit-slider-thumb", "::-webkit-scrollbar-thumb",
  ".adj-corner", ".adj-corner::before", ".adj-loupe", ".wm-loupe",
  ".toast::before", ".side-tab.dirty .side-tab-icon::after", ".tree-row.dirty::after", ".ws-tab.dirty .ws-open::after", ".pw-bang", ".tour-badge",
  ".color-swatch", ".color-dot", ".color-hex-chip", ".opt-chip-del", ".sel-pill-dot", ".sel-pill-swatch",
  ".read-aloud-play", ".tree-row :is(.tree-fork, .tree-end)::after",
];
const LARGE_BOXES = [".kb-board", ".modal-box", ".calib-card", ".info-panel", ".tour-card", ".read-aloud-player"];

function largeCorners() {
  const found = [];
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [, value] of body.matchAll(/border(?:-[a-z]+)*-radius:\s*([^;}]+)/g)) {
      if (/50%|radius-full|\b(?:[5-9]|\d{2,})(?:\.\d+)?px/.test(value)) found.push(selector.trim().replace(/\s+/g, " "));
    }
  }
  return found;
}

describe("corners", () => {
  it("are square on every control: 8px alone, 6px in a dialog, 4px inside another box", () => {
    expect(largeCorners()).not.toEqual([]);
    expect(largeCorners().filter((s) => !ROUND_ON_PURPOSE.includes(s) && !LARGE_BOXES.includes(s))).toEqual([]);
  });

  it("have no exception for a style that is gone", () => {
    const found = largeCorners();
    expect([...ROUND_ON_PURPOSE, ...LARGE_BOXES].filter((s) => !found.includes(s))).toEqual([]);
  });
});
