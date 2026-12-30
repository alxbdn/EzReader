// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { durationText, lettersIn, listeningSeconds, makingSeconds, rememberPace } from "../spoken-length";

describe("the length of a spoken text", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => { document.documentElement.lang = ""; });

  it("follows the letters and the speed", () => {
    expect(listeningSeconds(2100, "fr", 1)).toBe(100);
    expect(listeningSeconds(2100, "fr", 2)).toBe(50);
    expect(lettersIn(50, "fr", 2)).toBe(2100);
  });

  it("learns how fast this computer works", () => {
    expect(makingSeconds(2100, "fr")).toBe(15);
    rememberPace(2100, "fr", 60);
    expect(makingSeconds(2100, "fr")).toBe(60);
    localStorage.setItem("ezreader.readAloud.pace", "nonsense");
    expect(makingSeconds(2100, "fr")).toBe(15);
  });

  it("is written in the language of the person", () => {
    expect([1, 31, 54, 60, 89, 2880, 3600, 4380].map(durationText)).toEqual([
      "5 seconds", "35 seconds", "55 seconds", "1 minute", "1 minute", "48 minutes", "1 hour", "1 hour, 13 minutes",
    ]);
    document.documentElement.lang = "fr";
    expect(durationText(4380)).toMatch(/^1\sheure,?\s(?:et\s)?13\sminutes$/);
  });
});
