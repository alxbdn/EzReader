import { describe, expect, it } from "vitest";
import { documentLanguage, guessReadingLanguage, readingLanguage } from "../reading-language";

describe("readingLanguage", () => {
  it.each([["fr", "fr"], ["fr-CA", "fr"], ["EN_us", "en"], [" fr-FR ", "fr"], ["de-AT", "de"], ["pt-BR", "pt"], ["es", "es"], ["it", "it"], ["nl-BE", "nl"]])("reads the code %s", (code, expected) => {
    expect(readingLanguage(code)).toBe(expected);
  });

  it.each(["sv", "ca", "", null, undefined, "french"])("does not know %s", (code) => {
    expect(readingLanguage(code)).toBeNull();
  });
});

describe("guessReadingLanguage", () => {
  it.each([
    ["fr", "Il était une fois une petite fille qui vivait dans un village avec sa mère et sa grand-mère."],
    ["en", "Once upon a time there was a little girl who lived in a village with her mother."],
    ["es", "En un lugar de la Mancha, de cuyo nombre no quiero acordarme, vivía un hidalgo de los de lanza."],
    ["de", "Es war einmal ein kleines Mädchen, das mit seiner Mutter und Großmutter wohnte und immer fröhlich sang."],
    ["it", "C'era una volta una bambina che viveva in un villaggio con la madre e la nonna, ed era sempre felice."],
    ["pt", "Era uma vez uma menina que vivia em uma aldeia com a sua mãe e a sua avó, e cantava sempre."],
    ["nl", "Er was eens een klein meisje dat met haar moeder en grootmoeder in een dorp woonde en altijd zong."],
    ["fr", "La liberté de la presse et de la parole"],
  ])("finds %s", (expected, text) => {
    expect(guessReadingLanguage(text)).toBe(expected);
  });

  it.each([
    ["Swedish", "Det var en gång en liten flicka som bodde i en by med sin mor och som alltid var glad."],
    ["Danish", "Der var engang en lille pige, som boede i en landsby med sin mor, og hun var altid glad."],
    ["Polish", "Była sobie raz mała dziewczynka, która mieszkała na wsi z matką i nie była nigdy smutna."],
    ["Romanian", "A fost odată o fetiță care locuia într-un sat cu mama ei și care nu era tristă."],
    ["Catalan", "Hi havia una vegada una nena que vivia en un poble amb la seva mare i que era més feliç."],
    ["Galician", "Había unha vez unha nena que vivía nunha aldea coa súa nai e que non era máis feliz."],
    ["Russian", "Жила-была маленькая девочка, которая жила в деревне со своей матерью."],
  ])("tells %s apart", (_, text) => {
    expect(guessReadingLanguage(text)).toBe("other");
  });

  it("gives no answer for too few words", () => {
    expect(guessReadingLanguage("the end")).toBeNull();
  });

  it("reads letters whose accents are stored apart", () => {
    expect(guessReadingLanguage("Tất cả mọi người sinh ra đều được tự do và bình đẳng".normalize("NFD"))).toBe("other");
  });
});

describe("documentLanguage", () => {
  const french = "Il était une fois une petite fille qui vivait dans un village avec sa mère.";
  const dutch = "Er was eens een klein meisje dat met haar moeder in een dorp woonde.";

  it("trusts the text more than what the file says", () => {
    expect(documentLanguage("en-US", french)).toBe("fr");
    expect(documentLanguage("sv", french)).toBe("fr");
    expect(documentLanguage("en-US", dutch)).toBe("nl");
    expect(documentLanguage("und", dutch)).toBe("nl");
  });

  it("does not read a language without a voice as its neighbour", () => {
    expect(documentLanguage("af", dutch)).toBe("other");
  });

  it("uses what the file says when the text is too short", () => {
    expect(documentLanguage("de-DE", "Eins.")).toBe("de");
    expect(documentLanguage("sv", "Ett.")).toBe("other");
    expect(documentLanguage(null, "Eins.")).toBeNull();
  });
});
