import { describe, expect, it, vi } from "vitest";
import type { OcrResult } from "../ocr-modal";
import { readPages } from "../ocr-pages";

const word = (text: string) => ({ text, x: 0.1, y: 0.1, w: 0.2, h: 0.05 });
const result = (...words: string[]): OcrResult =>
  ({ text: words.join(" "), language: "fr", lines: words.map((w) => ({ text: w, words: [word(w)] })) });

describe("readPages", () => {
  it("keeps the words of each page and leaves out empty pages", async () => {
    const recognize = vi.fn(async (picture: string) => (picture === "picture 2" ? result() : result("Bonjour", picture)));
    const read = await readPages([1, 2, 5], { picture: async (n) => `picture ${n}`, recognize });
    expect(read.failure).toBeNull();
    expect(read.layers).toEqual([
      { page: 1, words: [word("Bonjour"), word("picture 1")] },
      { page: 5, words: [word("Bonjour"), word("picture 5")] },
    ]);
  });

  it("reads the other pages when one fails, and reports the first failure", async () => {
    const read = await readPages([1, 2, 3], {
      picture: async (n) => { if (n === 3) throw new Error("no picture"); return String(n); },
      recognize: async (picture) => { if (picture === "1") throw new Error("no language"); return result("ok"); },
    });
    expect(read.layers.map((l) => l.page)).toEqual([2]);
    expect(read.failure).toEqual(new Error("no language"));
  });
});
