import { describe, expect, it } from "vitest";
import { fieldsOnScan, readFrom } from "../scan-form";
import { DrawnScan, clubForm } from "./drawn-scan";

const found = (scan: DrawnScan) => fieldsOnScan(scan.picture, scan.read);
const summary = (scan: DrawnScan) => found(scan).map((f) => [f.kind, f.cells, f.label]);

const CLUB_FIELDS = [["comb", 12, "Surname"], ["check", 0, "Eight"], ["check", 0, "Double"], ["text", 0, "Coach"]];

describe("fieldsOnScan", () => {
  it("finds letter boxes, check boxes and lines in the picture of a page", () => {
    expect(summary(clubForm())).toEqual(CLUB_FIELDS);
  });

  it("gives each place as a part of the page", () => {
    const [surname] = found(clubForm());
    expect(surname!.box.x * 595).toBeCloseTo(120.5, -1);
    expect(surname!.box.right * 595).toBeCloseTo(312.5, -1);
    expect(surname!.box.bottom * 842).toBeCloseTo(112.5, -1);
  });

  it("finds the same places on a page that was scanned at a slant", () => {
    expect(summary(clubForm(0.012))).toEqual(CLUB_FIELDS);
  });

  it("finds letter boxes and check boxes that are only tints", () => {
    const scan = new DrawnScan().text("Number", 60, 112).fill(110, 98, 300, 18, 205);
    for (let i = 0; i <= 8; i++) scan.fill(150 + i * 16, 98, 1.5, 18, 236);
    scan.fill(330, 100, 14, 14, 250);
    expect(summary(scan)).toEqual([["comb", 8, "Number"], ["check", 0, "Number"]]);
  });

  it("leaves letter boxes that are already filled in alone", () => {
    const scan = clubForm();
    for (let i = 0; i < 12; i++) scan.fill(125 + i * 16, 99, 6, 9).fill(127 + i * 16, 101, 2, 5, 236);
    expect(summary(scan)).toEqual(CLUB_FIELDS.slice(1));
  });

  it("finds nothing on a page of prose, and nothing on an empty page", () => {
    const prose = new DrawnScan();
    for (let i = 0; i < 20; i++) prose.text("The old lighthouse stood at the end of the pier white and silent", 60, 100 + i * 16);
    expect(found(prose)).toEqual([]);
    expect(found(new DrawnScan())).toEqual([]);
  });
});

describe("readFrom", () => {
  const page = { width: 600, height: 800, transform: [1, 0, 0, -1, 0, 800] };
  const item = (str: string, x: number, y: number, width: number) => ({ str, transform: [10, 0, 0, 10, x, y], width });

  it("gives the words of a text layer like recognized text", () => {
    const read = readFrom([item("Surname and first name", 60, 700, 120), item("of the member", 184, 700, 70), item("Town", 60, 650, 24)], page);
    expect(read.lines.map((l) => l.text)).toEqual(["Surname and first name of the member", "Town"]);
    const town = read.lines[1]!.words[0]!;
    expect(town.x).toBeCloseTo(0.1);
    expect(town.w).toBeCloseTo(0.04);
    expect(town.y + town.h).toBeCloseTo(150 / 800);
  });
});
