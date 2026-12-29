import { describe, expect, it } from "vitest";
import { isCropped, paperLabel, partOnPaper, placePage, printPixelsPerPoint, type Sheet } from "../print-layout";

const SHEET: Sheet = { width: 600, height: 800, left: 10, top: 20, right: 30, bottom: 40 };
const PAGE = { width: 600, height: 800 };

describe("placePage", () => {
  it("fits the page in the middle of the printable area", () => {
    const placed = placePage(PAGE, SHEET, null);
    expect(placed.height).toBeCloseTo(740);
    expect(placed.width).toBeCloseTo(555);
    expect(placed.x).toBeCloseTo(10 + (560 - 555) / 2);
    expect(placed.y).toBeCloseTo(20);
    expect(isCropped(placed, SHEET)).toBe(false);
  });

  it("scales the page around the middle of the paper", () => {
    expect(placePage(PAGE, SHEET, 100)).toEqual({ x: 0, y: 0, width: 600, height: 800 });
    expect(placePage(PAGE, SHEET, 50)).toEqual({ x: 150, y: 200, width: 300, height: 400 });
    expect(placePage(PAGE, SHEET, 800)).toEqual({ x: -2100, y: -2800, width: 4800, height: 6400 });
  });
});

describe("partOnPaper", () => {
  it("keeps only what is on the paper", () => {
    expect(partOnPaper(placePage(PAGE, SHEET, 800), SHEET)).toEqual({ x: 0, y: 0, width: 600, height: 800 });
    expect(partOnPaper(placePage(PAGE, SHEET, 50), SHEET)).toEqual({ x: 150, y: 200, width: 300, height: 400 });
  });
});

describe("isCropped", () => {
  it("tells when the page goes over the margins of the printer", () => {
    expect(isCropped(placePage(PAGE, SHEET, 90), SHEET)).toBe(false);
    expect(isCropped(placePage(PAGE, SHEET, 100), SHEET)).toBe(true);
    expect(isCropped(placePage(PAGE, { ...PAGE, left: 0, top: 0, right: 0, bottom: 0 }, 100), { ...PAGE, left: 0, top: 0, right: 0, bottom: 0 })).toBe(false);
  });
});

describe("printPixelsPerPoint", () => {
  it("keeps 200 dpi on the paper, and in the page when it is made smaller", () => {
    expect(printPixelsPerPoint(PAGE, placePage(PAGE, SHEET, 800)) * 72).toBeCloseTo(200);
    expect(printPixelsPerPoint(PAGE, placePage(PAGE, SHEET, 50)) * 72).toBeCloseTo(400);
  });
});

describe("paperLabel", () => {
  it("names the usual papers", () => {
    expect(paperLabel({ width: 595.2, height: 841.92 })).toBe("A4 · 210 × 297 mm");
    expect(paperLabel({ width: 842, height: 595 })).toBe("A4 · 297 × 210 mm");
    expect(paperLabel({ width: 612, height: 792 })).toBe("Letter · 8.5 × 11 in");
    expect(paperLabel({ width: 283.5, height: 425.2 })).toBe("100 × 150 mm");
  });
});
