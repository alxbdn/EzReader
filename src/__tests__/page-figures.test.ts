import { describe, expect, it } from "vitest";
import type { Drawing } from "../page-drawings";
import { hasCaption, withFigures } from "../page-figures";
import { readingOrder, rowsOf } from "../reading-order";
import type { TextRun } from "../text-layout";

const [WIDTH, HEIGHT] = [600, 800];
const run = (str: string, x: number, y: number, size = 10): TextRun => ({ str, x, y, size, width: str.length * size * 0.5 });
const BODY = ["The first paragraph starts with this line", "and goes on with a second line that is", "followed by one more line of the text."];
const body = BODY.map((text, i) => run(text, 50, 100 + i * 13));
const box = (x: number, y: number, right: number, bottom: number, picture = false): Drawing => ({ x, y, right, bottom, picture });
const rule = (y: number, x = 50, right = 400): Drawing => box(x, y, right, y + 0.5);
const read = (runs: TextRun[], drawings: Drawing[]) =>
  readingOrder(withFigures(rowsOf([...body, ...runs]), drawings, WIDTH, HEIGHT), HEIGHT).map((p) => p.text);

describe("hasCaption", () => {
  const caption = (text: string) => hasCaption(rowsOf([run(text, 50, 100)]));

  it.each(["Figure 1. The path", "Fig 2", "FIGURE 3 | The path", "Table 1 Ships of the harbour", "TABLE IV", "Tableau 1. Les navires", "Abb. 2: Karte", "eTable 4. Ships", "Figura S2. El puerto"])("knows %s", (text) => {
    expect(caption(text)).toBe(true);
  });

  it.each(["Figure 4 illustrates that the ships", "Table of contents", "Figures of speech", "The Table 2"])("leaves %s", (text) => {
    expect(caption(text)).toBe(false);
  });
});

describe("withFigures", () => {
  const CAPTION = "Figure 1. The path of a ship.";
  const LEGEND = "The number in each box is the count of all the ships of one day.";
  const boxes = Array.from({ length: 6 }, (_, i) => box(60, 320 + i * 20, 200, 330 + i * 20));
  const labels = [run("Ships seen", 70, 335, 7), run("Twelve", 150, 355, 7), run("Harbour", 215, 380, 7)];
  const figure = [run(CAPTION, 50, 300, 8), ...labels, run(LEGEND, 50, 470, 7)];

  it("reads the caption and the legend of a figure, and not its labels", () => {
    expect(read(figure, boxes)).toEqual([BODY.join(" "), CAPTION, LEGEND]);
  });

  it("reads the labels on a picture no more than those of a drawing", () => {
    expect(read(figure, [box(60, 320, 200, 430, true)])).toEqual([BODY.join(" "), CAPTION, LEGEND]);
  });

  it("keeps every word when no drawing is near the caption", () => {
    const order = read(figure, [box(60, 600, 200, 700, true)]).join(" ");
    for (const { str } of labels) expect(order).toContain(str);
  });

  it("keeps every word of a drawing without a caption", () => {
    expect(read(labels, boxes).join(" ")).toContain("Ships seen");
  });

  it("keeps the body text that a frame surrounds", () => {
    expect(read(figure, [...boxes, box(40, 80, 420, 480)])[0]).toBe(BODY.join(" "));
  });

  it("keeps a small title on the other side of the caption", () => {
    const below = [run("Ships seen", 70, 335, 7), run(CAPTION, 50, 440, 7.5), run("The keeper", 50, 458, 9)];
    expect(read(below, boxes)).toEqual([BODY.join(" "), CAPTION, "The keeper"]);
  });

  it("reads a table row by row, with the lines of each cell together", () => {
    const table = [
      run("Table 1. The ships of the harbour", 50, 300, 8),
      run("Name", 55, 322, 8), run("Cargo", 150, 322, 8), run("Days", 300, 322, 8),
      run("Maria", 55, 345, 8), run("Salted fish and", 150, 345, 8), run("12", 300, 345, 8),
      run("barrels of wine", 150, 355, 8),
      run("Vesper", 55, 375, 8), run("Timber", 150, 375, 8), run("8", 300, 375, 8),
    ];
    expect(read(table, [rule(310), rule(330), rule(400)])).toEqual([
      BODY.join(" "), "Table 1. The ships of the harbour", "Name, Cargo, Days", "Maria, Salted fish and barrels of wine, 12", "Vesper, Timber, 8",
    ]);
  });

  it("gives each table to its own caption when the captions are below", () => {
    const tables = [
      run("Boats", 55, 312, 8), run("5", 300, 312, 8), run("Crews", 55, 330, 8), run("7", 300, 330, 8), run("Table 1. Boats", 50, 352, 8),
      run("Lamps", 55, 377, 8), run("3", 300, 377, 8), run("Bells", 55, 395, 8), run("4", 300, 395, 8), run("Table 2. Lamps", 50, 417, 8),
    ];
    expect(read(tables, [rule(300), rule(340), rule(365), rule(405)])).toEqual([
      BODY.join(" "), "Boats, 5", "Crews, 7", "Table 1. Boats", "Lamps, 3", "Bells, 4", "Table 2. Lamps",
    ]);
  });

  it("does not take the paragraphs between two rules for a table", () => {
    const text = BODY.map((line, i) => run(line, 50, 340 + i * 13));
    expect(read([run("Table 1. Nothing", 50, 300, 8), ...text], [rule(310, 50, 250), rule(400, 50, 250)])).toEqual([BODY.join(" "), "Table 1. Nothing", BODY.join(" ")]);
  });
});
