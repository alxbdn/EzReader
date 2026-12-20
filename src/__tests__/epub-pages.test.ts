import { describe, expect, it } from "vitest";
import {
  A4, chapterBreaks, clampSlot, decodePosition, encodePosition, fitScale, leadPages, pageForPosition, pagesLabel,
  parseSpread, parseZoom, positionForPage, sectionAt, stepZoom, viewStart, TEXT_ROOM, fitRatio, headingTooLow, nextFit, MIN_FIT, rowPlan,
  shouldFloatTable, barGap, DEFAULT_BAR_GAP, MAX_BAR_GAP, MIN_BAR_GAP,
} from "../epub-pages";
import type { BookInfo } from "../epub-book";

const info = (toc: [string, number][], spine: string[]): BookInfo => ({
  title: "", author: "", language: "en", spine,
  toc: toc.map(([path, depth]) => ({ label: path, path, fragment: "", depth })),
});

describe("EPUB pages", () => {
  it("lays out a real A4 sheet at 100 %", () => {
    expect(A4.width / 96 * 25.4).toBeCloseTo(210, 0);
    expect(A4.height / 96 * 25.4).toBeCloseTo(297, 0);
  });

  it("fits one page or a spread in the room", () => {
    expect(fitScale({ width: 2000, height: 1123 + 48 }, 1)).toBeCloseTo(1);
    expect(fitScale({ width: 794 + 48, height: 3000 }, 2)).toBeCloseTo(0.5);
  });

  it("steps through the zoom levels and keeps stored values in range", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(0.62, -1)).toBe(0.5);
    expect(stepZoom(0.62, 1)).toBe(0.67);
    expect(parseZoom("1.25")).toBe(1.25);
    expect(parseZoom("fit")).toBe("fit");
    expect(parseZoom("9")).toBe("fit");
    expect(parseZoom(null)).toBe("fit");
  });

  it("reads the stored spread and adds a blank lead page when even pages go left", () => {
    expect(parseSpread("2-even")).toBe("2-even");
    expect(parseSpread("junk")).toBe("1");
    expect(leadPages("2-even")).toBe(1);
    expect(leadPages("2-odd")).toBe(0);
  });

  it("starts a spread on an even slot and never passes the last page", () => {
    expect(viewStart(5, 2)).toBe(4);
    expect(viewStart(5, 1)).toBe(5);
    expect(clampSlot(99, 10, 2)).toBe(8);
    expect(clampSlot(-3, 10, 1)).toBe(0);
  });

  it("labels the pages in view", () => {
    expect(pagesLabel(0, 0, 1, 12)).toBe("1 / 12");
    expect(pagesLabel(2, 0, 2, 12)).toBe("3–4 / 12");
    expect(pagesLabel(0, 1, 2, 12)).toBe("1 / 12");
    expect(pagesLabel(12, 1, 2, 12)).toBe("12 / 12");
  });

  it("keeps a reading position through a new layout", () => {
    const starts = [0, 3, 10];
    expect(sectionAt(starts, 4)).toBe(1);
    expect(positionForPage(starts, 20, 6)).toEqual({ section: 1, fraction: 0.5 });
    expect(pageForPosition(starts, 20, 1, 0.5)).toBe(6);
    expect(pageForPosition([0, 6, 22], 40, 1, 0.5)).toBe(14);
    expect(decodePosition(encodePosition({ section: 2, fraction: 0.25 }))).toEqual({ section: 2, fraction: 0.25 });
    expect(decodePosition("1:0.5000")).toEqual({ section: 1, fraction: 0.5 });
    expect(decodePosition("garbage")).toBeNull();
  });

  it("starts a new page only at main chapters, not at every file", () => {
    const book = info([["a", 0], ["b", 1], ["c", 1], ["d", 0]], ["a", "b", "c", "d"]);
    expect([...chapterBreaks(book, [false, false, false, false], [false, false, false, false])]).toEqual([3]);
  });

  it("falls back to h1 headings without contents and keeps pictures on their own page", () => {
    const book = info([], ["a", "b", "c", "d"]);
    expect([...chapterBreaks(book, [false, false, false, false], [true, false, true, false])].sort()).toEqual([2]);
    expect([...chapterBreaks(book, [false, true, false, false], [false, false, false, false])].sort()).toEqual([1, 2]);
  });
});

describe("page fitting rules", () => {
  it("moves a heading only from the last quarter of a page", () => {
    expect(headingTooLow(0)).toBe(false);
    expect(headingTooLow(TEXT_ROOM * 0.75)).toBe(false);
    expect(headingTooLow(TEXT_ROOM * 0.8)).toBe(true);
    expect(headingTooLow(TEXT_ROOM)).toBe(false);
  });

  it("shrinks a slightly long recipe and leaves a long one alone", () => {
    expect(fitRatio(TEXT_ROOM)).toBe(1);
    expect(fitRatio(0)).toBe(1);
    expect(fitRatio(TEXT_ROOM * 1.1)).toBe(0.9);
    expect(fitRatio(TEXT_ROOM * 1.3)).toBeNull();
    expect(nextFit(0.9)).toBe(0.88);
    expect(nextFit(MIN_FIT)).toBeNull();
  });
});

describe("tables side by side", () => {
  it("puts three narrow tables, or two half-width tables, on one row", () => {
    expect(rowPlan(0.3)).toEqual({ perRow: 3, zoom: 1 });
    expect(rowPlan(0.45)).toEqual({ perRow: 2, zoom: 1 });
    expect(rowPlan(0.53)).toEqual({ perRow: 2, zoom: 0.92 });
    expect(rowPlan(0.6)).toBeNull();
    expect(rowPlan(0)).toBeNull();
  });

  it("floats a narrow, moderately tall table only when text follows it", () => {
    expect(shouldFloatTable(0.3, 220, 200)).toBe(true);
    expect(shouldFloatTable(0.45, 400, 60)).toBe(true);
    expect(shouldFloatTable(0.5, 220, 200)).toBe(false);
    expect(shouldFloatTable(0.3, TEXT_ROOM * 0.7, 200)).toBe(false);
    expect(shouldFloatTable(0.3, 220, 30)).toBe(false);
    expect(shouldFloatTable(0, 220, 200)).toBe(false);
  });

  it("pads tight left-bordered elements and matches an indented sibling", () => {
    expect(barGap(0)).toBe(DEFAULT_BAR_GAP);
    expect(barGap(2, 16)).toBe(16);
    expect(barGap(0, 48)).toBe(MAX_BAR_GAP);
    expect(barGap(0, 4)).toBe(DEFAULT_BAR_GAP);
    expect(barGap(MIN_BAR_GAP)).toBeNull();
    expect(barGap(16, 20)).toBeNull();
  });
});
