// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import * as icons from "../icons";

const drawn = (svg: string): Element => {
  const doc = new DOMParser().parseFromString(svg, "application/xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc.documentElement;
};

const SOLID = [
  "READ_ALOUD", "MODE_READ", "MODE_ANNOTATE", "MODE_EDIT", "SAVE", "EXPORT", "POINTER", "HAND",
  "COMPRESS_LAYERS", "LOCK", "UNLOCK", "PAGES_1", "PAGES_2", "PAGES_2_EVEN", "ACTUAL_SIZE", "PRESENT", "INFO",
  "TOOLBOX", "SUN", "MOON",
  "TOOL_TEXT", "TOOL_PENCIL", "TOOL_SHAPES", "TOOL_NOTE", "TOOL_HIGHLIGHT", "TOOL_SIGN",
  "EDIT_TEXT", "IMAGE", "IMAGE_SMALL", "REDACT_EYE", "WATERMARK", "STAMP", "CROP", "STRAIGHTEN", "CLEAN_SCAN",
  "ROTATE_PAGE", "FLIP_V", "FLIP_H", "STYLE_ERASER", "OPT_FILL", "OPT_COLOR", "EYEDROPPER",
  "EYE", "OCR", "IDENTIFY", "TRASH", "COPY", "PEN", "DOC", "CIRCLE_CHECK", "CIRCLE_X", "X_CIRCLE", "TOUR", "TOUR_SETTINGS",
].map((name) => `ICON_${name}` as keyof typeof icons);

describe("icons", () => {
  it.each(Object.entries(icons).filter(([, icon]) => typeof icon === "string"))("%s is valid and hidden from screen readers", (_, icon) => {
    expect(drawn(icon as string).getAttribute("aria-hidden")).toBe("true");
  });

  it.each(SOLID)("%s has a solid shape in the colour of the text", (name) => {
    expect(drawn(icons[name] as string).querySelector('[fill="currentColor"]')).not.toBeNull();
  });

  it.each(["TOOL_SHAPES", "CROP", "STRAIGHTEN", "ROTATE_PAGE", "TRASH", "DOC"] as const)("ICON_%s is one shape without an outline", (name) => {
    const icon = drawn(icons[`ICON_${name}`]);
    expect(icon.querySelectorAll("path")).toHaveLength(1);
    expect(icon.outerHTML).not.toContain("stroke");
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
