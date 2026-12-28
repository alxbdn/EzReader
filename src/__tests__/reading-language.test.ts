import { describe, expect, it } from "vitest";
import { guessReadingLanguage, readingLanguage } from "../reading-language";

describe("readingLanguage", () => {
  it.each([["fr", "fr"], ["fr-CA", "fr"], ["EN_us", "en"], [" fr-FR ", "fr"]])("reads the code %s", (code, expected) => {
    expect(readingLanguage(code)).toBe(expected);
  });

  it.each(["de", "es", "", null, undefined, "french"])("does not know %s", (code) => {
    expect(readingLanguage(code)).toBeNull();
  });
});

describe("guessReadingLanguage", () => {
  it.each([
    ["fr", "Il était une fois une petite fille qui vivait dans un village avec sa mère et sa grand-mère."],
    ["en", "Once upon a time there was a little girl who lived in a village with her mother."],
  ])("finds %s", (expected, text) => {
    expect(guessReadingLanguage(text)).toBe(expected);
  });

  it.each([
    ["German", "Es war einmal ein kleines Mädchen, das mit seiner Mutter und Großmutter wohnte und immer fröhlich sang."],
    ["Spanish", "En un lugar de la Mancha, de cuyo nombre no quiero acordarme, vivía un hidalgo de los de lanza."],
  ])("tells %s apart", (_, text) => {
    expect(guessReadingLanguage(text)).toBe("other");
  });

  it("gives no answer for too few words", () => {
    expect(guessReadingLanguage("the end")).toBeNull();
  });
});
