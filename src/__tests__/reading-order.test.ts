import { describe, expect, it } from "vitest";
import { joined, pageEdges, readingOrder, resumption, rowsOf, withoutFurniture } from "../reading-order";
import type { TextRun } from "../text-layout";

const HEIGHT = 800;
const run = (str: string, x: number, y: number, size = 10): TextRun => ({ str, x, y, size, width: str.length * size * 0.5 });
const lines = (x: number, y: number, texts: string[], size = 10): TextRun[] => texts.map((text, i) => run(text, x, y + i * size * 1.3, size));
const read = (runs: TextRun[]) => readingOrder(rowsOf(runs), HEIGHT);
const texts = (runs: TextRun[]) => read(runs).map((p) => p.text);

const LEFT = ["The first column starts with this line", "and goes on with a second line that is", "followed by one more line of the text."];
const RIGHT = ["The second column has its own sentence", "that nobody must mix with the lines on", "the other side of the page at any time."];

describe("readingOrder", () => {
  it("has nothing to say about an empty page", () => {
    expect(read([])).toEqual([]);
  });

  it("joins the lines of a paragraph and the words that a hyphen cuts", () => {
    expect(texts(lines(50, 100, ["A long won-", "derful day on a well-", "Known road."]))).toEqual(["A long wonderful day on a well-Known road."]);
  });

  it("reads a line that comes in pieces", () => {
    expect(texts([run("Hel", 50, 100), run("lo", 65, 100), run("world", 78, 100.5)])).toEqual(["Hello world"]);
  });

  it("reads two columns one after the other", () => {
    expect(texts([...lines(50, 200, LEFT), ...lines(320, 200, RIGHT)])).toEqual([LEFT.join(" "), RIGHT.join(" ")]);
  });

  it("reads the full-width text above and below the columns in place", () => {
    const wide = "This line goes over the two columns of the page from one side to the other side, as an abstract does.";
    const order = texts([
      run(wide, 50, 100),
      ...lines(50, 200, LEFT), ...lines(320, 200, RIGHT),
      run(`${wide} Again.`, 50, 400),
    ]);
    expect(order).toEqual([wide, LEFT.join(" "), RIGHT.join(" "), `${wide} Again.`]);
  });

  it("takes a sentence from one column to the next", () => {
    const open = [...LEFT.slice(0, 2), "followed by a line that does not end"];
    const rest = ["here but in the next column of the page.", ...RIGHT.slice(1)];
    expect(texts([...lines(50, 200, open), ...lines(320, 200, rest)])).toEqual([[...open, ...rest].join(" ")]);
  });

  it("starts a paragraph at a gap, an indent, a heading and a list item", () => {
    const full = "This is a full line of body text that fills the column to the right.";
    const order = read([
      run("A heading", 50, 80, 16),
      run(full, 50, 110), run("It ends.", 50, 123),
      run(full, 50, 150),
      run("Indented start of the next paragraph, as novels do on every page.", 62, 163),
      run("• first point", 50, 176), run("• second point", 50, 189),
    ]);
    expect(order.map((p) => p.text)).toEqual([
      "A heading", `${full} It ends.`, full, "Indented start of the next paragraph, as novels do on every page.", "• first point", "• second point",
    ]);
    expect(order[0]!.heading).toBe(true);
    expect(order[0]!.main).toBe(false);
    expect(order[1]!.main).toBe(true);
  });

  it("separates the cells of a table with a comma", () => {
    expect(texts([run("Paris", 50, 100), run("2.1 million", 200, 100), run("Lyon", 50, 113), run("0.5 million", 200, 113)])).toEqual(["Paris, 2.1 million", "Lyon, 0.5 million"]);
  });

  it("leaves out footnotes and their marks", () => {
    const order = texts([
      run("The bell rang all night", 50, 100), run("1", 166, 96, 6), run(" for the ships.", 170, 100),
      ...lines(50, 113, LEFT),
      run("1", 50, 700, 5), run("The bell is in the museum.", 54, 703, 8),
    ]);
    expect(order).toEqual([`The bell rang all night for the ships. ${LEFT.join(" ")}`]);
  });

  it("does not mix a bold title of the same size with the text under it", () => {
    const font = (runs: TextRun[], name: string) => runs.map((r) => ({ ...r, font: name }));
    const order = texts([
      ...font(lines(50, 100, LEFT), "body"),
      ...font([run("2.1 Methods", 50, 139)], "bold"),
      ...font(lines(50, 152, RIGHT), "body"),
    ]);
    expect(order).toEqual([LEFT.join(" "), "2.1 Methods", RIGHT.join(" ")]);
  });

  it("tells a slightly larger title from a text that starts with two fonts", () => {
    const styled = (r: TextRun, name: string) => ({ ...r, font: name });
    const order = read([
      ...lines(50, 100, LEFT).map((r) => styled(r, "body")),
      styled(run("Methods", 50, 145, 10.8), "bold"),
      styled(run("The second column has its", 50, 158), "body"), styled(run("own sentence", 180, 158), "bold"),
      ...lines(50, 171, RIGHT.slice(1)).map((r) => styled(r, "body")),
    ]);
    expect(order.map((p) => [p.text, p.heading, p.main])).toEqual([
      [LEFT.join(" "), false, true], ["Methods", true, false], [RIGHT.join(" "), false, true],
    ]);
  });

  it("leaves out a list or a range of note numbers", () => {
    expect(texts([run("The bell rang all night.", 50, 100), run("18-21,24", 170, 96, 6), run("It was loud.", 196, 100)])).toEqual(["The bell rang all night. It was loud."]);
    expect(texts([run("The study by Moore et al", 50, 100), run("22", 170, 96, 6), run("is old.", 184, 100)])).toEqual(["The study by Moore et al is old."]);
  });

  it("does not read a column of numbers apart from its names", () => {
    const names = ["The lamp of the harbour", "The bell of the harbour", "The ship of the harbour"];
    const numbers = ["1.20 (1.83 to 0.58)", "1.01 (1.69 to 0.34)", "0.92 (1.57 to 0.26)"];
    expect(texts([...lines(50, 100, names), ...lines(320, 100, numbers)])).toEqual(names.map((name, i) => `${name}, ${numbers[i]}`));
  });

  it("keeps a line in italics in its paragraph", () => {
    const [first, second, third] = LEFT;
    expect(texts([{ ...run(first!, 50, 100), font: "body" }, { ...run(second!, 50, 113), font: "italic" }, { ...run(third!, 50, 126), font: "body" }])).toEqual([LEFT.join(" ")]);
  });

  it("reads the number of a chapter apart from its title", () => {
    expect(texts([run("CHAPTER 4", 50, 80, 20), run("The long night", 50, 104, 20), ...lines(50, 160, LEFT)])).toEqual(["CHAPTER 4", "The long night", LEFT.join(" ")]);
  });

  it("keeps a power as a power", () => {
    expect(texts([run("It weighs 10", 50, 100), run("6", 110, 96, 6), run("kg in all", 116, 100)])).toEqual(["It weighs 10⁶ kg in all"]);
  });

  it("knows where each word is on the page", () => {
    const [paragraph] = read([run("One line", 50, 100), run("and more", 50, 113)]);
    expect(paragraph!.pieces.map((p) => [paragraph!.text.slice(p.start, p.end), p.x, p.y])).toEqual([["One line", 50, 100], ["and more", 50, 113]]);
  });
});

describe("withoutFurniture", () => {
  const page = (n: number, body: string[]) => rowsOf([run(`Harbour Studies ${n}`, 50, 30, 8), ...lines(50, 200, body), run(`– ${n} –`, 300, 770, 8)]);
  const kept = (n: number, neighbours: number[]) =>
    withoutFurniture(page(n, LEFT), HEIGHT, neighbours.flatMap((m) => pageEdges(page(m, RIGHT), HEIGHT))).map((row) => row[0]!.runs[0]!.str);

  it("drops the page number and the header that comes back", () => {
    expect(kept(2, [1, 3])).toEqual(LEFT);
  });

  it("drops the footer above a page number and a stamp", () => {
    const stamped = (n: number, body: string[]) => rowsOf([...lines(50, 200, body), run("Harbour Studies", 50, 740, 8), run(String(n), 300, 760, 8), run("Copy made for the museum", 300, 785, 6)]);
    expect(withoutFurniture(stamped(1, LEFT), HEIGHT, pageEdges(stamped(2, RIGHT), HEIGHT)).map((row) => row[0]!.runs[0]!.str)).toEqual(LEFT);
  });

  it("keeps the large number of a chapter", () => {
    const rows = rowsOf([run("4", 300, 60, 30), ...lines(50, 200, LEFT)]);
    expect(withoutFurniture(rows, HEIGHT, [])).toEqual(rows);
  });

  it("keeps a first line that no other page has", () => {
    expect(kept(1, [])).toEqual(["Harbour Studies 1", ...LEFT]);
  });
});

describe("resumption", () => {
  const long = "This paragraph of the body is long enough to be a real one and it goes over the end of";
  const before = (text: string) => read(lines(50, 700, [text]));

  it("finds the paragraph that goes on", () => {
    const [a, b] = [before(long), before("the page to the next one.")];
    expect(resumption(a, b)).toEqual({ from: 0, to: 0 });
    const whole = joined(a[0]!, b[0]!);
    expect(whole.text).toBe(`${long} the page to the next one.`);
    expect(whole.text.slice(whole.pieces[1]!.start, whole.pieces[1]!.end)).toBe("the page to the next one.");
  });

  it("mends a word that the page cuts", () => {
    expect(joined(before(`${long} the wonder-`)[0]!, before("ful page.")[0]!).text).toBe(`${long} the wonderful page.`);
  });

  it.each([
    ["the paragraph ended", `${long} it.`, "the next one."],
    ["the next page starts a list", long, "1. the first point"],
    ["a page has no text", long, ""],
  ])("does not join when %s", (_, open, next) => {
    expect(resumption(before(open), before(next))).toBeNull();
  });
});
