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
    ["es", "El Sr. García vio a la Dra. Ruiz. ¿Hablaron?"],
    ["de", "Hr. Müller traf z. B. Dr. Weber. Sie sprachen."],
    ["it", "Il Sig. Rossi vide la Dott.ssa Bianchi. Parlarono."],
    ["pt-BR", "O Sr. Silva viu a Dra. Costa. Eles falaram."],
    ["nl", "Dhr. Jansen zag mevr. De Vries. Ze praatten."],
    ["fr-FR", "M. Dupont est là. Il parle."],
    ["fr", "Voir p. ex. Paris et la vit. D. Il fait beau."],
    ["fr", "Voir www.ameli.fr et doctolib.fr. Il fait beau."],
  ])("keeps a title with its name in %s", (language, text) => {
    expect(cut(text, language)).toHaveLength(2);
  });

  it("keeps initials with the name", () => {
    expect(cut("J. R. R. Tolkien wrote it. We read it.", "en")).toEqual(["J. R. R. Tolkien wrote it.", "We read it."]);
  });

  it("does not cut a German date or rank", () => {
    expect(cut("Am 14. Juli begann es. Im 19. Jahrhundert endete es.", "de")).toEqual(["Am 14. Juli begann es.", "Im 19. Jahrhundert endete es."]);
    expect(cut("Der 3. Band ist hier. Es waren 12. Dann kamen mehr.", "de")).toEqual(["Der 3. Band ist hier.", "Es waren 12.", "Dann kamen mehr."]);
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
