// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as icons from "../icons";

const drawn = (svg: string): Element => {
  const doc = new DOMParser().parseFromString(svg, "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc.documentElement;
};

const DRAWN = Object.entries(icons).filter(([, icon]) => typeof icon === "string") as [string, string][];
const HAND_DRAWN = ["ICON_GRIP", "ICON_READER_HEAD", "ICON_STAMP_CHECK", "ICON_STAMP_CROSS"];

describe("icons", () => {
  it.each(DRAWN)("%s is valid and hidden from screen readers", (_, icon) => {
    expect(drawn(icon).getAttribute("aria-hidden")).toBe("true");
  });

  it.each(DRAWN.filter(([name]) => !HAND_DRAWN.includes(name)))("%s has a solid shape in the colour of the text", (_, icon) => {
    expect(drawn(icon).querySelector('[fill="currentColor"]')).not.toBeNull();
  });

  it.each([
    "TOOL_SHAPES", "CROP", "STRAIGHTEN", "ROTATE_PAGE", "TRASH", "DOC",
    "SEARCH_MIRRORED", "SIDEBAR", "PANEL_RIGHT", "BOOKMARK", "FORM", "PRINT", "SETTINGS", "TOC", "OPT_TEXT_COLOR", "OPT_OUTLINE", "HL_UNDERLINE", "HL_STRIKEOUT",
    "SHAPE_RECT", "SHAPE_ELLIPSE", "SHAPE_LASSO", "SHAPE_POLY", "SHAPE_ARROW",
    "UNDO", "REDO", "TURN_LEFT", "TURN_RIGHT", "ROTATE_CW", "LOADER", "CHEVRON_UP", "CHEVRON_DOWN", "CHEVRON_LEFT", "CHEVRON_RIGHT",
    "CLOSE", "PLUS", "MINUS", "CHECK", "DISCARD", "STYLE_FREEFORM", "STYLE_STRAIGHT",
  ] as const)("ICON_%s is solid without an outline", (name) => {
    expect(icons[`ICON_${name}`]).not.toContain("stroke");
  });

  it.each(["SIDEBAR", "PANEL_RIGHT"] as const)("ICON_%s has a door that closes the panel", (name) => {
    expect(drawn(icons[`ICON_${name}`]).querySelectorAll(".pnl-door")).toHaveLength(1);
  });

  it("fades one more pair of rays at each lower brightness", () => {
    const faded = ([3, 2, 1] as const).map((level) => {
      const icon = drawn(icons.brightnessIcon(level));
      expect(icon.querySelector('[fill="currentColor"]')).not.toBeNull();
      return icon.querySelectorAll("[opacity]").length;
    });
    expect(faded).toEqual([0, 2, 4]);
  });
});
