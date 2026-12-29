import { describe, expect, it } from "vitest";
import { SAMPLE_RATE } from "../time-stretch";
import { WordClock } from "../word-clock";

const sound = (...parts: [seconds: number, level: number][]) =>
  Float32Array.from(parts.flatMap(([seconds, level]) => Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => (i % 2 ? level : -level))));

const startsOf = (clock: WordClock, seconds: number) => {
  const starts: number[] = [];
  for (let t = 0; t < seconds; t += 0.01) {
    const word = clock.wordAt(t);
    while (starts.length <= word) starts.push(Number(t.toFixed(2)));
  }
  return starts;
};

describe("WordClock", () => {
  it("shares the time by the length of the words", () => {
    const clock = new WordClock("one three");
    clock.push(sound([0.2, 0], [1, 0.3], [0.5, 0]));
    clock.end();
    const [one, three] = startsOf(clock, 1.7);
    expect(one).toBeCloseTo(0.2, 1);
    expect(three).toBeGreaterThan(0.55);
    expect(three).toBeLessThan(0.7);
    expect(clock.wordAt(0.1)).toBe(-1);
  });

  it("starts the word after a comma where the voice starts again", () => {
    const clock = new WordClock("Then, slowly");
    clock.push(sound([0.7, 0.3], [0.4, 0], [0.5, 0.3]));
    clock.end();
    expect(startsOf(clock, 1.6)[1]).toBeCloseTo(1.1, 1);
  });

  it("does not take a silence inside a word for a comma", () => {
    const clock = new WordClock("Then slowly");
    clock.push(sound([0.7, 0.3], [0.4, 0], [0.5, 0.3]));
    clock.end();
    expect(startsOf(clock, 1.6)[1]).toBeLessThan(0.8);
  });

  it("gives a number the time that the voice needs for it", () => {
    const clock = new WordClock("in 1789 he");
    clock.setEnds([3, 40, 43]);
    clock.push(sound([4, 0.3]));
    clock.end();
    const starts = startsOf(clock, 4);
    expect(starts[2]! - starts[1]!).toBeGreaterThan(3);
  });

  it("ignores a list that does not fit the words", () => {
    const clock = new WordClock("one two");
    clock.setEnds([4]);
    clock.push(sound([1, 0.3]));
    clock.end();
    expect(startsOf(clock, 1)).toHaveLength(2);
  });

  it("works before all the sound is there, whatever the size of the parts", () => {
    const clock = new WordClock("a sentence that is still on its way to us");
    const all = sound([0.5, 0.3]);
    for (let at = 0; at < all.length; at += 777) clock.push(all.subarray(at, at + 777));
    const word = clock.wordAt(0.45);
    expect(word).toBeGreaterThanOrEqual(0);
    expect(word).toBeLessThan(3);
  });

  it("never goes back and names every word", () => {
    const text = "Well, one, two, three: four; five. Six!";
    const clock = new WordClock(text);
    clock.push(sound([0.3, 0.3], [0.2, 0], [0.9, 0.2], [0.15, 0], [0.3, 0.3], [0.3, 0], [1.2, 0.1]));
    clock.end();
    const starts = startsOf(clock, 4);
    expect(starts).toHaveLength(text.split(" ").length);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });

  it("has an answer without sound", () => {
    expect(new WordClock("one two").wordAt(0)).toBe(0);
  });
});
