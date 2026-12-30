import { OPS, type PDFDocumentProxy } from "pdfjs-dist";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type PageBox, PdfSpeech, runsOf, scannedRuns, type SpokenDocumentView } from "../pdf-speech";
import type { Sentence } from "../read-aloud";

const WIDTH = 600;
const HEIGHT = 800;
const FLIP = [1, 0, 0, -1, 0, HEIGHT];

interface Item { str: string; width: number; transform: number[] }

const item = (str: string, x: number, y: number, size = 10): Item => ({ str, width: str.length * size * 0.5, transform: [size, 0, 0, size, x, HEIGHT - y] });
const text = (...lines: string[]) => lines.map((line, i) => item(line, 50, 100 + i * 13));

function documentOf(pages: Item[][], info: Record<string, unknown> = {}, operators?: () => Promise<unknown>) {
  return {
    numPages: pages.length,
    getMetadata: () => Promise.resolve({ info }),
    getPage: (n: number) => Promise.resolve({
      pageNumber: n,
      getViewport: () => ({ width: WIDTH, height: HEIGHT, transform: FLIP }),
      getTextContent: () => Promise.resolve({ items: pages[n - 1] }),
      getOperatorList: operators,
    }),
  } as unknown as PDFDocumentProxy;
}

describe("PdfSpeech", () => {
  let top: { page: number; y: number };
  let visible: boolean;
  let scrolled: PageBox[];
  let marked: readonly PageBox[];
  let word: readonly PageBox[];
  let view: SpokenDocumentView;
  const readScan = vi.fn();

  const speechOf = (pages: Item[][], info = {}) => new PdfSpeech(documentOf(pages, info), view, readScan);
  const all = async (speech: PdfSpeech) => {
    const found: string[] = [];
    for (let s: Sentence | null = await speech.visible(); s; s = await speech.next(s)) found.push(s.text);
    return found;
  };

  beforeEach(() => {
    top = { page: 1, y: 0 };
    visible = true;
    scrolled = [];
    marked = [];
    word = [];
    readScan.mockReset().mockResolvedValue(null);
    view = {
      top: () => top,
      shows: () => visible,
      scrollTo: (box) => scrolled.push(box),
      mark: (boxes) => { marked = boxes; },
      markWord: (boxes) => { word = boxes; },
    };
  });

  it("reads the document to its end and goes back", async () => {
    const speech = speechOf([text("One is first. Two is second."), text("Three is last.")]);
    expect(await all(speech)).toEqual(["One is first.", "Two is second.", "Three is last."]);
    top = { page: 2, y: 0 };
    const third = (await speech.visible())!;
    const second = (await speech.previous(third))!;
    expect(second.text).toBe("Two is second.");
    expect(second.endsParagraph).toBe(true);
    expect((await speech.previous(second))!.text).toBe("One is first.");
  });

  it("reads the caption of a figure and not the words inside it", async () => {
    const page = [...text("The ship came home at dusk after a long day."), item("Figure 1. The ship.", 50, 200, 8), item("Mast", 100, 260, 7)];
    const picture = { fnArray: [OPS.save, OPS.transform, OPS.paintImageXObject, OPS.restore], argsArray: [null, [200, 0, 0, 100, 50, HEIGHT - 320], ["ship"], null] };
    const read = (operators: () => Promise<unknown>) => all(new PdfSpeech(documentOf([page], {}, operators), view, readScan));
    const caption = ["The ship came home at dusk after a long day.", "Figure 1.", "The ship."];
    expect(await read(() => Promise.resolve(picture))).toEqual(caption);
    expect(await read(() => Promise.reject(new Error("broken page")))).toEqual([...caption, "Mast"]);
  });

  it("marks the word that the voice says", async () => {
    const speech = speechOf([text("One is the very", "first. Two.")]);
    const first = (await speech.visible())!;
    speech.show(first, true);
    expect(word).toEqual([]);
    speech.showWord(first, 1);
    expect(word).toHaveLength(1);
    expect(word[0]!.x * WIDTH).toBeCloseTo(50 + 4 * 5);
    expect(word[0]!.width * WIDTH).toBeCloseTo(2 * 5);
    speech.showWord(first, 4);
    expect(word[0]!.x * WIDTH).toBeCloseTo(50);
    expect(word[0]!.y).toBeGreaterThan(marked[0]!.y);
    speech.showWord((await speech.next(first))!, 0);
    expect(word[0]!.x * WIDTH).toBeCloseTo(50);
    speech.show(null);
    expect(word).toEqual([]);
  });

  it("marks both parts of a word cut at the end of a line", async () => {
    const speech = speechOf([text("One is a won-", "derful day.")]);
    const first = (await speech.visible())!;
    speech.show(first, true);
    speech.showWord(first, 3);
    expect(word).toHaveLength(2);
  });

  it("scrolls to a word that leaves the screen, but not after the reader moved away", async () => {
    const speech = speechOf([text("One is the very", "first.")]);
    const first = (await speech.visible())!;
    speech.show(first, true);
    speech.showWord(first, 0);
    view.shows = (box) => box.y < 98 / HEIGHT;
    speech.showWord(first, 4);
    expect(scrolled).toHaveLength(1);
    view.shows = () => false;
    speech.showWord(first, 3);
    expect(scrolled).toHaveLength(1);
  });

  it("starts at the first sentence that the screen shows", async () => {
    const speech = speechOf([text("One is first.", "Two is second.")]);
    top = { page: 1, y: 105 / HEIGHT };
    expect((await speech.visible())!.text).toBe("Two is second.");
  });

  it("goes over pages without text, but not for ever", async () => {
    const empty = Array.from({ length: 4 }, () => []);
    expect(await all(speechOf([text("One is first."), ...empty, text("Two is second.")]))).toEqual(["One is first.", "Two is second."]);
    expect(await speechOf(Array.from({ length: 12 }, () => [])).visible()).toBeNull();
  });

  it("reads a sentence that goes over two pages once", async () => {
    const speech = speechOf([text("One is first. The second one goes on for a very long time, so"), text("it ends on the next page. Three is last.")]);
    expect(await all(speech)).toEqual(["One is first.", "The second one goes on for a very long time, so it ends on the next page.", "Three is last."]);
    const second = (await speech.next((await speech.visible())!))!;
    speech.show(second);
    expect(marked.map((box) => box.page)).toEqual([1, 2]);
    expect(await speech.at(2, 60 / WIDTH, 97 / HEIGHT)).toBe(second);
  });

  it("finds the sentence under a point", async () => {
    const speech = speechOf([text("One is first. Two is second.")]);
    const [first, second] = [(await speech.visible())!, (await speech.next((await speech.visible())!))!];
    expect(await speech.at(1, 60 / WIDTH, 97 / HEIGHT)).toBe(first);
    expect(await speech.at(1, 150 / WIDTH, 97 / HEIGHT)).toBe(second);
    expect(await speech.at(1, 500 / WIDTH, 97 / HEIGHT)).toBeNull();
    expect(await speech.at(1, 60 / WIDTH, 0.9)).toBeNull();
  });

  it("follows the voice unless the reader scrolls away", async () => {
    const speech = speechOf([text("One is first. Two is second.")]);
    const first = (await speech.visible())!;
    const second = (await speech.next(first))!;
    speech.show(first);
    expect(scrolled).toHaveLength(0);
    visible = false;
    speech.show(second);
    expect(scrolled).toHaveLength(0);
    speech.show(first, true);
    expect(scrolled).toHaveLength(1);
    speech.show(null);
    expect(marked).toEqual([]);
  });

  it("reads a scanned page with text recognition", async () => {
    readScan.mockResolvedValue({
      text: "", language: "en",
      lines: [
        { text: "The scan speaks.", words: [{ text: "The", x: 0.1, y: 0.2, w: 0.05, h: 0.02 }, { text: "scan", x: 0.16, y: 0.202, w: 0.06, h: 0.018 }, { text: "speaks.", x: 0.23, y: 0.2, w: 0.1, h: 0.02 }] },
      ],
    });
    const speech = speechOf([[]]);
    const only = (await speech.visible())!;
    expect(only.text).toBe("The scan speaks.");
    speech.show(only);
    expect(marked).toHaveLength(1);
    expect(marked[0]!.x).toBeCloseTo(0.1);
    expect(marked[0]!.width).toBeCloseTo(0.23);
    expect(marked[0]!.y).toBeGreaterThan(0.19);
  });

  it("reads the picture of the pages when their text is garbled, without what each page repeats", async () => {
    const line = (y: number, sentence: string) => ({
      text: sentence,
      words: sentence.split(" ").map((word, i) => ({ text: word, x: 0.1 + i * 0.08, y: /[bdhklt]/i.test(word) ? y : y + 0.003, w: 0.07, h: (/[bdhklt]/i.test(word) ? 0.0111 : 0.0081) + (/[gpy,]/.test(word) ? 0.003 : 0) })),
    });
    const scans = [
      [line(0.1, "The keeper went up"), line(0.12, "some stairs at dusk."), line(0.14, "He saw no ship and"), line(0.92, "Harbour Studies"), line(0.94, "1")],
      [line(0.1, "went back to bed."), line(0.12, "Morning came at last."), line(0.92, "Harbour Studies"), line(0.94, "2")],
    ];
    readScan.mockImplementation((page: { pageNumber: number }) => Promise.resolve({ text: "", language: "en", lines: scans[page.pageNumber - 1] }));
    const garbled = text("\u0001\u0002\u0003\u0004 \u0005\u0006\u0007\u0008", "\u000e\u000f!\u0010\u0011");
    expect(await all(speechOf([garbled, garbled]))).toEqual(["The keeper went up some stairs at dusk.", "He saw no ship and went back to bed.", "Morning came at last."]);
  });

  it("says nothing when garbled text cannot be recognized", async () => {
    expect(await all(speechOf([text("\u0001\u0002\u0003\u0004\u0005\u0006\u0007\u0008\u000e")]))).toEqual([]);
  });

  it("gives the declared language and a sample of the text", async () => {
    const speech = speechOf([text("One is first."), text("Two is second.")], { Language: "fr-FR" });
    expect(await speech.declaredLanguage()).toBe("fr-FR");
    expect(await speech.sample()).toBe("One is first.");
    expect(await speechOf([[]]).declaredLanguage()).toBeNull();
    expect(await speechOf([[]]).sample()).toBe("");
  });

  it("goes on when a page cannot be read", async () => {
    const doc = documentOf([[], text("Two is second.")]);
    const getPage = doc.getPage.bind(doc);
    doc.getPage = (n) => (n === 1 ? Promise.reject(new Error("broken")) : getPage(n));
    expect(await all(new PdfSpeech(doc, view, readScan))).toEqual(["Two is second."]);
  });
});

describe("runsOf", () => {
  it("leaves out marked content, spaces and turned text", () => {
    const turned = { str: "margin", width: 40, transform: [0, 10, -10, 0, 20, 300] };
    expect(runsOf([{ type: "beginMarkedContent" }, item(" ", 0, 0), turned, item("kept", 50, 100)], FLIP)).toEqual([{ str: "kept", x: 50, y: 100, width: 20, size: 10 }]);
  });
});

describe("scannedRuns", () => {
  it("gives lines of one size the same size, with or without tall letters", () => {
    const lines = [
      [{ text: "sous", x: 0, y: 0.1, w: 0.1, h: 0.0081 }, { text: "un", x: 0.2, y: 0.1, w: 0.1, h: 0.0081 }],
      [{ text: "Il", x: 0, y: 0.12, w: 0.1, h: 0.0111 }, { text: "était", x: 0.2, y: 0.12, w: 0.1, h: 0.0111 }],
      [{ text: "page", x: 0, y: 0.143, w: 0.1, h: 0.0111 }, { text: "jaune", x: 0.2, y: 0.14, w: 0.1, h: 0.0141 }],
    ].map((words) => ({ text: "", words }));
    const runs = scannedRuns({ text: "", language: "fr", lines }, 600, 1000);
    expect(new Set(runs.map((r) => r.size)).size).toBe(1);
    expect(runs[0]!.size).toBeCloseTo(15, 0);
  });

  it("puts the words of a line on one baseline", () => {
    const words = [{ text: "a", x: 0, y: 0.1, w: 0.1, h: 0.02 }, { text: "p", x: 0.2, y: 0.105, w: 0.1, h: 0.02 }];
    const runs = scannedRuns({ text: "", language: "en", lines: [{ text: "a p", words }] }, 100, 1000);
    expect(new Set(runs.map((r) => r.y)).size).toBe(1);
  });
});
