import { describe, expect, it } from "vitest";
import { type Box, joinedLines, sentenceBands, wordBands } from "../spoken-bands";

const box = (left: number, top: number, width: number, height = 20): Box => ({ left, top, right: left + width, bottom: top + height });

describe("the bands of a spoken sentence", () => {
  it("join the pieces of a line, and keep the lines and the columns apart", () => {
    const lines = joinedLines([box(0, 0, 50), box(54, 2, 30, 14), box(84, 0, 0), box(0, 30, 90), box(400, 30, 90)]);
    expect(lines).toEqual([box(0, 0, 84), box(0, 30, 90), box(400, 30, 90)]);
  });

  it("leave air around the text", () => {
    const [band] = sentenceBands([box(100, 100, 200)]);
    expect(band!.left).toBeLessThan(100);
    expect(band!.top).toBeLessThan(100);
    expect(band!.right).toBeGreaterThan(300);
    expect(band!.bottom).toBeGreaterThan(120);
  });

  it("never lie on top of each other, even when the lines touch or cross", () => {
    for (const pitch of [24, 21, 20, 17, 14]) {
      const bands = sentenceBands([0, 1, 2].map((n) => box(0, n * pitch, 200)));
      for (const i of [1, 2]) expect(bands[i]!.top, `${pitch}`).toBeGreaterThan(bands[i - 1]!.bottom);
    }
  });

  it("keep their height in two columns", () => {
    const [left, right] = sentenceBands([box(0, 500, 200), box(260, 0, 200)]);
    expect(left!.bottom - left!.top).toBeCloseTo(right!.bottom - right!.top);
  });

  it("hold the word that is said", () => {
    const sentence = sentenceBands([0, 1].map((n) => box(0, n * 17, 200)));
    const [word] = wordBands([box(50, 17, 40)], sentence);
    expect(word!.top).toBeGreaterThanOrEqual(sentence[1]!.top);
    expect(word!.bottom).toBeLessThanOrEqual(sentence[1]!.bottom);
    expect(word!.radius).toBeLessThan(sentence[1]!.radius);
  });
});
