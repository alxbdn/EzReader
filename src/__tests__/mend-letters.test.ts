import { describe, expect, it } from "vitest";
import { mendLetters } from "../mend-letters";

describe("mendLetters", () => {
  it.each([
    ["ceƩe ponctuaƟon liƩéralement", "cette ponctuation littéralement"],
    ["l'aƩenƟon et le quaƩro", "l'attention et le quattro"],
    ["neƩe aŌer the shiŌ", "nette after the shift"],
    ["aƫré, plaƞorme", "attiré, platforme"],
  ])("finds the joined letters of Calibri in %s", (broken, mended) => {
    expect(mendLetters(broken)).toBe(mended);
  });

  it("separates joined letters", () => {
    expect(mendLetters("suﬃsamment ﬁni, chapitre Ⅳ")).toBe("suffisamment fini, chapitre IV");
  });

  it("puts an accent back on its letter", () => {
    expect(mendLetters("L’e\u0301le\u0300ve a e\u0301te\u0301")).toBe("L’élève a été");
    expect(mendLetters("syst`eme? num´ erique, voil`a, `a Paris, maˆıtre")).toBe("système? numérique, voilà, à Paris, maître");
  });

  it("leaves other text alone", () => {
    for (const text of ["l´eau et qu´il", "Ōsaka", "10 m²", "It’s `code` here", "½ tasse"]) expect(mendLetters(text)).toBe(text);
  });
});
