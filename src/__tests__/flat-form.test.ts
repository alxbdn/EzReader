import { getDocument } from "pdfjs-dist";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import form from "../../src-tauri/tests/corpus/flat-form.pdf?inline";
import { fieldsIn, filledPlaces, findFlatFields, flatKey, isFlatField, placeOf, savedField, widgetOf } from "../flat-form";
import type { FlatPlace } from "../models";
import { SAFE_PDF } from "../pdf-options";

const FORM = Uint8Array.from(atob(form.split(",")[1]!), (c) => c.charCodeAt(0));
const NO_RULES = { across: [], down: [] };
const word = (text: string, x: number, base: number, width = text.length * 5) => ({ text, x, right: x + width, base, size: 10 });
const across = (x: number, right: number, y: number) => ({ x, right, y, bottom: y });
const down = (x: number, y: number, bottom: number) => ({ x, right: x, y, bottom });
const square = (x: number, y: number, side: number) => ({
  across: [across(x, x + side, y), across(x, x + side, y + side)],
  down: [down(x, y, y + side), down(x + side, y, y + side)],
});
const join = (...parts: { across: ReturnType<typeof across>[]; down: ReturnType<typeof down>[] }[]) => ({
  across: parts.flatMap((p) => p.across),
  down: parts.flatMap((p) => p.down),
});

describe("findFlatFields", () => {
  const task = getDocument({ ...SAFE_PDF, data: FORM, verbosity: 0 });
  const pages: FlatPlace[][] = [];

  beforeAll(async () => {
    const doc = await task.promise;
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      pages.push(await findFlatFields(page, (await page.getTextContent()).items));
    }
  });
  afterAll(() => task.destroy());

  it("finds letter boxes, check boxes and lines, but not the signature line", () => {
    expect(pages[0]!.map((f) => [f.kind, f.cells, f.label])).toEqual([
      ["comb", 20, "surname"],
      ["comb", 2, "date of birth"],
      ["comb", 2, "date of birth"],
      ["comb", 4, "date of birth"],
      ["check", 0, "Single scull"],
      ["check", 0, "Double scull"],
      ["check", 0, "Eight"],
      ["text", 0, "I rowed for"],
      ["text", 0, "Coach"],
      ["check", 0, "I accept the club rules"],
    ]);
    expect(pages[0]![0]!.rect).toEqual([72, 728, 312.5, 744]);
  });

  it("gives the places of a turned page in the page's own coordinates", () => {
    expect(pages[1]!.map((f) => [f.kind, f.label])).toEqual([["comb", "Locker"], ["check", "I want a key"]]);
    const [x0, y0, x1, y1] = pages[1]![0]!.rect;
    expect(y1 - y0).toBeGreaterThan(x1 - x0);
  });

  it("leaves a contents list, a proof mark and a calendar grid alone", () => {
    expect(pages[2]).toEqual([]);
  });
});

describe("fieldsIn", () => {
  const kinds = (...args: Parameters<typeof fieldsIn>) => fieldsIn(...args).map((f) => [f.kind, f.label]);

  it("reads boxes typed as signs, before or after their label", () => {
    expect(kinds([word("[ ] Yes", 50, 100), word("\u2610", 50, 130, 8), word("No", 62, 130)], NO_RULES)).toEqual([["check", "Yes"], ["check", "No"]]);
    expect(kinds([word("Yes \u25a1 No \u25a1", 50, 100)], NO_RULES)).toHaveLength(2);
    expect(kinds([word("\u2294", 50, 100, 6), word("First request:", 58, 100)], NO_RULES)).toEqual([["check", "First request"]]);
  });

  it("does not take code or set theory for check boxes", () => {
    expect(kinds([word("int items[] = list[3];", 50, 100), word("A \u2294 B is a union", 50, 130)], NO_RULES)).toEqual([]);
  });

  it("skips dots that lead to a number, and short pauses in a sentence", () => {
    expect(kinds([word("Weekly ............ 1,250.00", 50, 100), word("Preface ........ iv", 50, 120), word("Well.... maybe", 50, 140)], NO_RULES)).toEqual([]);
    expect(kinds([word("Amount: ............ €", 50, 100)], NO_RULES)).toEqual([["text", "Amount"]]);
    expect(kinds([word("Name: ________", 50, 100)], NO_RULES)).toEqual([["text", "Name"]]);
  });

  it("needs a label beside a line, and nothing on it", () => {
    const line = { across: [across(90, 250, 101)], down: [] };
    expect(kinds([word("Name:", 60, 100)], line)).toEqual([["text", "Name"]]);
    expect(kinds([word("Name:", 60, 100), word("Ada", 100, 99)], line)).toEqual([]);
    expect(kinds([word("Signature:", 38, 100)], line)).toEqual([]);
    expect(kinds([word("\u221a", 80, 100)], line)).toEqual([]);
    expect(kinds([], line)).toEqual([]);
  });

  it("takes drawn squares with a label for check boxes, and a row of them for letter boxes", () => {
    expect(kinds([word("Agree", 66, 109)], square(50, 100, 10))).toEqual([["check", "Agree"]]);
    expect(kinds([], square(50, 100, 10))).toEqual([]);
    const row = join(...[0, 1, 2, 3, 4].map((i) => square(100 + i * 14, 100, 11)));
    expect(fieldsIn([word("Code", 70, 109)], row)).toMatchObject([{ kind: "comb", cells: 5, label: "Code" }]);
  });

  it("reads a line with short ticks as letter boxes", () => {
    const ticks = Array.from({ length: 11 }, (_, i) => down(62 + i * 12, 117.6, 120));
    const row = { across: [across(50, 194, 120)], down: [down(50, 108, 120), ...ticks, down(194, 108, 120)] };
    expect(fieldsIn([word("SURNAME", 50, 106)], row)).toMatchObject([{ kind: "comb", cells: 12, label: "SURNAME" }]);
  });

  it("takes joined boxes with a heading each for check boxes, even when the text is garbled", () => {
    const table = {
      across: [across(50, 113, 100), across(50, 113, 108), across(50, 113, 129)],
      down: [down(50, 100, 129), down(71, 108, 129), down(92, 108, 129), down(113, 100, 129)],
    };
    expect(kinds([word("M.", 54, 106), word("Mme", 74, 106), word("Mlle", 94, 106, 15)], table)).toEqual([["check", "M"], ["check", "Mme"], ["check", "Mlle"]]);
    const garbled = [word("!04%\u0e00", 300, 40), word("4%-\u0e000/2", 300, 60)];
    expect(kinds([...garbled, word("-\u000e", 54, 106), word("-ME", 74, 106), word("-LLE", 94, 106, 15)], table).map(([kind]) => kind)).toEqual(["check", "check", "check"]);
  });

  it("ticks the empty half of a box that holds its own label", () => {
    const pair = { across: [across(100, 146, 100), across(100, 146, 116)], down: [down(100, 100, 116), down(126, 100, 116), down(146, 100, 116)] };
    expect(kinds([word("OUI", 105, 112)], pair)).toEqual([["check", "OUI"]]);
  });

  it("fills the empty rows of a table under its headings", () => {
    const table = { across: [100, 120, 140].map((y) => across(50, 250, y)), down: [50, 150, 250].map((x) => down(x, 100, 140)) };
    const headings = [word("Name", 55, 96), word("Born", 155, 96)];
    expect(kinds(headings, table)).toEqual([["text", "Name"], ["text", "Born"], ["text", "Name"], ["text", "Born"]]);
    expect(kinds([...headings, word("Ada", 55, 115), word("1815", 155, 115), word("Alan", 55, 135), word("1912", 155, 135)], table)).toEqual([]);
  });

  it("goes on to a second line without a label under a line that has one", () => {
    const lines = { across: [across(90, 250, 101), across(90, 250, 121)], down: [] };
    expect(kinds([word("Address:", 45, 100)], lines)).toEqual([["text", "Address"], ["text", "Address"]]);
  });

  it("leaves the grid of a chart and the square after a proof alone", () => {
    const grid = { across: [100, 130].map((y) => across(100, 160, y)), down: [100, 130, 160].map((x) => down(x, 100, 130)) };
    const title = word("Accuracy", 110, 96);
    expect(fieldsIn([title], grid)).not.toEqual([]);
    expect(fieldsIn([title, word("0.9", 80, 103.6), word("0.8", 80, 133.6)], grid)).toEqual([]);
    expect(fieldsIn([word("\u03bb", 51, 96)], square(50, 100, 7))).toEqual([]);
  });

  it("does not cover boxes that already hold text", () => {
    const cells = { across: [across(100, 160, 112)], down: [0, 1, 2, 3, 4, 5].map((i) => down(100 + i * 12, 100, 112)) };
    expect(fieldsIn([], cells)).toHaveLength(1);
    expect(fieldsIn([word("7", 104, 110, 5)], cells)).toEqual([]);
  });
});

describe("places kept as form values", () => {
  const place: FlatPlace = { page: 2, kind: "comb", rect: [1, 2, 30, 14], cells: 3, size: 9, label: "Code" };

  it("become fields to create on save", () => {
    expect(savedField(flatKey(place), "AB")).toEqual({ name: "Code", value: "AB", place });
    expect(savedField("author", "Ada")).toEqual({ name: "author", value: "Ada" });
  });

  it("come back for their own page only", () => {
    const values = new Map([[flatKey(place), "AB"], ["author", "Ada"], [flatKey({ ...place, page: 3 }), ""]]);
    expect(filledPlaces(values, 2)).toEqual([place]);
  });

  it("ignore a field of the file whose name only looks like a place", () => {
    expect(placeOf("ezreader-flat:{broken")).toBeNull();
    expect(savedField("ezreader-flat:{broken", "x")).toEqual({ name: "ezreader-flat:{broken", value: "x" });
  });

  it("are shown with the controls of real fields", () => {
    expect(widgetOf(place)).toMatchObject({ fieldType: "Tx", comb: true, maxLen: 3, alternativeText: "Code" });
    expect(widgetOf({ ...place, kind: "check" })).toMatchObject({ fieldType: "Btn", checkBox: true });
    expect(widgetOf({ ...place, kind: "text" }).comb).toBeUndefined();
    expect([flatKey(place), "EzReader-1-1", "nom"].map(isFlatField)).toEqual([true, true, false]);
  });
});
