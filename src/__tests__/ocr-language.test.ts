import { describe, expect, it, vi } from "vitest";
import { recognizeInItsLanguage } from "../ocr-language";
import type { OcrResult } from "../ocr-modal";

const TEXTS: Record<string, string> = {
  fr: "Il n'est pas très agréable d'être caressée par des mains rugueuses dans la nuit",
  en: "The keeper climbed the stairs at dusk and wrote the number down in a book",
  sv: "Mannen är inte i huset och kvinnan är inte heller med honom",
  de: "Der Mann ist nicht in dem Haus und die Frau ist auch nicht mit ihm",
};
const LANGUAGES = [{ tag: "en-GB", name: "" }, { tag: "fr-FR", name: "" }];

function reader(known = LANGUAGES) {
  const recognize = vi.fn(async (picture: string, language: string): Promise<OcrResult> => ({ text: TEXTS[picture]!, lines: [], language: language || "en-US" }));
  return { recognize, read: recognizeInItsLanguage(recognize, async () => known) };
}
const asked = (recognize: ReturnType<typeof reader>["recognize"]) => recognize.mock.calls.map(([, language]) => language);

describe("recognizeInItsLanguage", () => {
  it("reads a page once when the language is right", async () => {
    const { recognize, read } = reader();
    expect((await read("en", "")).language).toBe("en-US");
    expect(asked(recognize)).toEqual([""]);
  });

  it("reads a French page again in French, and the next one in French at once", async () => {
    const { recognize, read } = reader();
    expect((await read("fr", "")).language).toBe("fr-FR");
    await read("fr", "");
    expect(asked(recognize)).toEqual(["", "fr-FR", "fr-FR"]);
  });

  it("goes back when the next page is in another language", async () => {
    const { recognize, read } = reader();
    await read("fr", "");
    expect((await read("en", "")).language).toBe("en-GB");
    expect(asked(recognize)).toEqual(["", "fr-FR", "fr-FR", "en-GB"]);
    recognize.mockClear();
    await read("sv", "");
    expect(asked(recognize)).toEqual(["en-GB", ""]);
  });

  it("reads a German page again in German", async () => {
    const { read } = reader([...LANGUAGES, { tag: "de-DE", name: "" }]);
    expect((await read("de", "")).language).toBe("de-DE");
  });

  it("keeps the first reading without the right language or when it fails", async () => {
    const alone = reader([]);
    expect((await alone.read("fr", "")).language).toBe("en-US");
    const broken = reader();
    broken.recognize.mockImplementationOnce(async () => ({ text: TEXTS.fr!, lines: [], language: "en-US" })).mockRejectedValueOnce(new Error("no"));
    expect((await broken.read("fr", "")).language).toBe("en-US");
  });
});
