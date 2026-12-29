import { describe, expect, it } from "vitest";
import { spokenText } from "../spoken-text";
import { wordSpans } from "../spoken-words";

const words = (raw: string) => wordSpans(raw, spokenText(raw)).map(({ start, end }) => raw.slice(start, end));

describe("wordSpans", () => {
  it.each([
    ["plain words", "The old  pier\n stood.", ["The", "old", "pier", "stood."]],
    ["a citation that nobody says", "It rose [12] again.", ["It", "rose", "again."]],
    ["a soft hyphen", "A won\u00adder came.", ["A", "won\u00adder", "came."]],
    ["a spaced word", "C H A P T E R 1", ["C H A P T E R", "1"]],
    ["the same word twice", "the the cat", ["the", "the", "cat"]],
    ["a short word inside a long one", "a banana a day", ["a", "banana", "a", "day"]],
  ])("finds %s", (_, raw, expected) => {
    expect(words(raw)).toEqual(expected);
  });

  it("gives one span for each spoken word, in order, for any text", () => {
    const parts = ["mot", "[3]", "a\u00adb", "S P A C E D", "1 200", "....", "fin.", "•••", "é", "«", "x¹²"];
    for (let seed = 1; seed < 400; seed++) {
      let state = seed;
      const raw = Array.from({ length: 12 }, () => parts[(state = (state * 48271) % 2147483647) % parts.length]).join(" ");
      const spoken = spokenText(raw);
      const spans = wordSpans(raw, spoken);
      expect(spans).toHaveLength(spoken.split(" ").length);
      spans.reduce((before, { start, end }) => {
        expect(start).toBeGreaterThanOrEqual(before);
        expect(end).toBeGreaterThanOrEqual(start);
        expect(end).toBeLessThanOrEqual(raw.length);
        return end;
      }, 0);
    }
  });
});
