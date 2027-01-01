import { getDocument, type PDFDocumentProxy } from "pdfjs-dist";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RedactAnnotation } from "../models";
import { SAFE_PDF } from "../pdf-options";
import { collectDocumentRedactions, findLiteralMatches } from "../redact-patterns";
import { textPage } from "./text-page";

const WIDTHS: Record<string, number> = { i: 200, l: 220, " ": 250, m: 900, W: 1000 };
const widthOf = (letter: string) => WIDTHS[letter] ?? 500;
const SIZE = 10;
const TEXT = "illi illi ill lamp WWWW mmm lamp illi";

interface Line { draw: string; x: number; y: number; upward?: boolean; advance?: (letter: string, i: number) => number }

const plain = (letter: string) => (widthOf(letter) * SIZE) / 1000;
const show = (text: string) => `(${text}) Tj`;
const PAGES: Record<string, Line> = {
  "narrow and wide letters": { draw: `BT /F1 ${SIZE} Tf 50 700 Td ${show(TEXT)} ET`, x: 50, y: 700 },
  "spaced and narrowed letters": {
    draw: `BT /F1 ${SIZE} Tf 1 Tc 3 Tw 80 Tz 50 700 Td ${show(TEXT)} ET`, x: 50, y: 700,
    advance: (letter) => (plain(letter) + 1 + (letter === " " ? 3 : 0)) * 0.8,
  },
  "letters moved by the line": {
    draw: `BT /F1 ${SIZE} Tf 50 700 Td [(${TEXT.slice(0, 20)}) -900 (${TEXT.slice(20)})] TJ ET`, x: 50, y: 700,
    advance: (letter, i) => plain(letter) + (i === 19 ? 9 : 0),
  },
  "text in a scaled form": { draw: "q 2 0 0 2 10 20 cm /Form Do Q", x: 110, y: 720, advance: (letter) => plain(letter) * 2 },
  "text that goes up the page": { draw: `BT /F1 ${SIZE} Tf 0 1 -1 0 300 100 Tm ${show(TEXT)} ET`, x: 300, y: 100, upward: true },
};
const FORM = `BT /F1 ${SIZE} Tf 50 350 Td ${show(TEXT)} ET`;

function pdf(): Uint8Array {
  const draws = Object.values(PAGES).map(({ draw }) => draw);
  const font = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /LastChar 126 /Widths [${Array.from({ length: 95 }, (_, i) => widthOf(String.fromCharCode(32 + i))).join(" ")}] >>`;
  const resources = "/Resources << /Font << /F1 3 0 R >> /XObject << /Form 4 0 R >> >>";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${draws.length} /Kids [${draws.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] >>`,
    font,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Length ${FORM.length} >> stream\n${FORM}\nendstream`,
    ...draws.flatMap((draw, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${resources} /Contents ${6 + i * 2} 0 R >>`,
      `<< /Length ${draw.length} >> stream\n${draw}\nendstream`,
    ]),
  ];
  return new TextEncoder().encode(`%PDF-1.4\n${objects.map((object, i) => `${i + 1} 0 obj ${object} endobj\n`).join("")}trailer << /Root 1 0 R /Size ${objects.length + 1} >>\n%%EOF`);
}

function lettersAlong({ x, y, upward, advance = plain, draw }: Line) {
  let at = upward ? y : x;
  const zoom = draw.includes("/Form") ? 2 : 1;
  return [...TEXT].map((letter, i) => {
    const from = at;
    at += advance(letter, i);
    return { from, to: from + plain(letter) * zoom * (draw.includes("80 Tz") ? 0.8 : 1) };
  });
}

describe("the boxes of the words to redact", () => {
  const task = getDocument({ ...SAFE_PDF, data: pdf(), verbosity: 0 });
  let doc: PDFDocumentProxy;
  let marks: RedactAnnotation[];

  beforeAll(async () => {
    doc = await task.promise;
    marks = await collectDocumentRedactions(doc, (text) => findLiteralMatches(text, "lamp"));
  });
  afterAll(() => task.destroy());

  it.each(Object.entries(PAGES).map(([name, line], i) => ({ name, line, page: i + 1 })))("cover the word and touch no other letter: $name", ({ line, page }) => {
    const letters = lettersAlong(line);
    const words = [14, 28];
    const found = marks.filter((mark) => mark.page === page);
    expect(found).toHaveLength(words.length);
    found.forEach((mark, n) => {
      const [from, to] = line.upward ? [mark.y, mark.y + mark.height] : [mark.x, mark.x + mark.width];
      letters.forEach((letter, i) => {
        const touched = letter.to >= from && letter.from <= to;
        expect([i, touched]).toEqual([i, i >= words[n]! && i < words[n]! + 4]);
      });
      expect(Math.abs(from - letters[words[n]!]!.from)).toBeLessThan(0.5);
      expect(Math.abs(to - letters[words[n]! + 3]!.to)).toBeLessThan(0.5);
    });
  });

  it("stay clear of the lines above and below", () => {
    const mark = marks[0]!;
    const leading = SIZE * 1.15;
    expect(mark.y).toBeGreaterThan(700 - leading + SIZE * 0.85);
    expect(mark.y + mark.height).toBeLessThan(700 + leading - SIZE * 0.25);
  });

  const boxes = async (str: string, query: string, drawn: string[]) => {
    const page = textPage([{ str, x: 50, y: 700, drawn }]);
    const found = await collectDocumentRedactions({ numPages: 1, getPage: async () => page }, (text) => findLiteralMatches(text, query));
    return found.map((mark) => [Math.round(mark.x), Math.round(mark.x + mark.width)]);
  };

  it("cover a joined letter pair that the word shares", async () => {
    expect(await boxes("a fine day", "fine", ["a", " ", "\ufb01", "n", "e", " ", "d", "a", "y"])).toEqual([[62, 80]]);
  });

  it("find the letters of a text that reads from right to left", async () => {
    expect(await boxes("שלום עולם", "שלום", [..."םלוע םולש"])).toEqual([[80, 104]]);
  });
});
