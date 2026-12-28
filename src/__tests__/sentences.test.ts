import { describe, expect, it } from "vitest";
import { splitSentences } from "../sentences";

const cut = (text: string, language: string) => splitSentences(text, language).map(({ start, end }) => text.slice(start, end));

describe("splitSentences", () => {
  it("cuts a paragraph into sentences without the spaces around them", () => {
    expect(cut("  It rained. She left!  Why? ", "en")).toEqual(["It rained.", "She left!", "Why?"]);
  });

  it.each([
    ["en", "Mr. Smith met Dr. Jones. They talked."],
    ["fr", "M. Dupont a vu Mme. Leroy. Ils ont parlé."],
    ["es", "El Sr. Pérez vio a la Dra. Ruiz. Hablaron."],
  ])("keeps a title with its name in %s", (language, text) => {
    expect(cut(text, language)).toHaveLength(2);
  });

  it("keeps initials with the name", () => {
    expect(cut("J. R. R. Tolkien wrote it. We read it.", "en")).toEqual(["J. R. R. Tolkien wrote it.", "We read it."]);
  });

  it("keeps the words that say who speaks with the quote", () => {
    expect(cut("« Où vas-tu ? » demanda-t-il. Elle partit.", "fr")).toEqual(["« Où vas-tu ? » demanda-t-il.", "Elle partit."]);
  });

  it("does not cut where a line of the file ends", () => {
    expect(cut("He met\nPeter in\r\nLondon. Then he left.", "en")).toEqual(["He met\nPeter in\r\nLondon.", "Then he left."]);
  });

  it("drops pieces with nothing to say", () => {
    expect(cut("* * *", "en")).toEqual([]);
    expect(cut("", "en")).toEqual([]);
  });

  it("cuts a very long sentence at a comma and loses no word", () => {
    const text = `${Array.from({ length: 120 }, (_, i) => `word${i}`).join(", ")}.`;
    const parts = cut(text, "en");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 420)).toBe(true);
    expect(parts.join(" ")).toBe(text);
  });
});
