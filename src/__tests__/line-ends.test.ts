import { describe, expect, it } from "vitest";
import { lineEnds, type TextPiece } from "../line-ends";

const SIZE = 10;
const line = (str: string, y: number, x = 50, size = SIZE): TextPiece => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, hasEOL: true });
const lines = (texts: string[], step = 12) => texts.map((text, i) => line(text, 700 - i * step));
const copied = (items: TextPiece[]) => {
  const ends = lineEnds(items);
  return items.map(({ str }, i) => str + (ends.get(i) ?? "")).join("").trimEnd();
};

describe("lineEnds", () => {
  it("puts a space where a sentence goes on, and a new line after a paragraph", () => {
    expect(copied(lines([
      "Sometimes a client comes into therapy telling horrific stories",
      "of chronic and systematic abuse that went on for many years,",
      "every day.",
      "They recount how their caregivers criticized, humiliated, hurt",
      "and derided them.",
    ]))).toBe([
      "Sometimes a client comes into therapy telling horrific stories of chronic and systematic abuse that went on for many years, every day.",
      "They recount how their caregivers criticized, humiliated, hurt and derided them.",
    ].join("\n"));
  });

  it("keeps the lines of an address, a list and a table", () => {
    expect(copied(lines(["Ada Lovelace", "12 Garden Street", "London"]))).toBe("Ada Lovelace\n12 Garden Street\nLondon");
    const list = ["- the first thing to do before the winter comes back", "- the second thing to do before the winter comes"];
    expect(copied(lines(list))).toBe(list.join("\n"));
    const row = (name: string, price: string, y: number) => [{ ...line(name, y), hasEOL: false }, { ...line(" ", y, 230), width: 70, hasEOL: false }, line(price, y, 300)];
    expect(copied([...row("A very long name of a lamp in white", "12.50", 700), ...row("Another very long name of a lamp", "9.00", 688)]))
      .toBe("A very long name of a lamp in white 12.50\nAnother very long name of a lamp 9.00");
  });

  it("starts a new line after a wide gap, before an indent and for another size", () => {
    const first = "The keeper climbed the stairs at dusk every day";
    const second = "He counted the steps to stay awake and warm";
    expect(copied([line(first, 700), line(second, 680)])).toBe(`${first}\n${second}`.replace("\n", " "));
    expect(copied([line(first, 724), line(first, 712), line(second, 692)])).toBe(`${first} ${first}\n${second}`);
    expect(copied([line(first, 700), line(second, 688, 65)])).toBe(`${first}\n${second}`);
    expect(copied([line(first, 700), line(second, 688, 50, 14)])).toBe(`${first}\n${second}`);
  });

  it("adds no space after a hyphen, after a space or between Chinese lines", () => {
    expect(copied(lines(["The old lighthouse of the harbour is a well-", "known place for the people who live here"]))).toContain("well-known");
    expect(copied(lines(["The old lighthouse of the harbour is white ", "and silent, and the people who live here"]))).toContain("white and");
    const chinese = "灯塔矗立在码头的尽头洁白而寂静每一艘船都认得它的灯光每一位水手都信赖它";
    expect(copied(lines([chinese, chinese]))).toBe(chinese + chinese);
  });

  it("reads a page that is turned", () => {
    const up = (str: string, x: number): TextPiece => ({ str, transform: [0, SIZE, -SIZE, 0, x, 50], width: str.length * 5, hasEOL: true });
    expect(copied([up("The keeper climbed the stairs at dusk every day", 100), up("and counted the steps to stay awake and warm", 112)])).toContain("day and");
  });
});
