import { describe, expect, it } from "vitest";
import {
  collectDocumentRedactions,
  findLiteralMatches,
  findPatternMatches,
  isValidFrenchNir,
  isValidIban,
  isValidLuhn,
  isValidUsSsn,
} from "../redact-patterns";
import { textPage } from "./text-page";

describe("offline redaction validators", () => {
  it("validates IBAN with ISO 7064 Mod-97", () => {
    expect(isValidIban("FR76 3000 6000 0112 3456 7890 189")).toBe(true);
    expect(isValidIban("DE89370400440532013000")).toBe(true);
    expect(isValidIban("GB82 WEST 1234 5698 7654 32")).toBe(true);
    expect(isValidIban("FR76 3000 6000 0112 3456 7890 188")).toBe(false);
    expect(isValidIban("XX001234")).toBe(false);
  });

  it("validates payment cards with Luhn and rejects constant runs", () => {
    expect(isValidLuhn("4532 0151 1283 0366")).toBe(true);
    expect(isValidLuhn("4532-0151-1283-0367")).toBe(false);
    expect(isValidLuhn("0000 0000 0000 0000")).toBe(false);
    expect(isValidLuhn("123456")).toBe(false);
  });

  it("validates French NIR including Corsica 2A/2B and US SSN rules", () => {
    expect(isValidFrenchNir("1 85 05 78 006 084 91")).toBe(true);
    expect(isValidFrenchNir("2 90 11 2A 004 123 51")).toBe(true);
    expect(isValidFrenchNir("1 85 05 78 006 084 90")).toBe(false);

    expect(isValidUsSsn("123-45-6789")).toBe(true);
    expect(isValidUsSsn("000-45-6789")).toBe(false);
    expect(isValidUsSsn("666-45-6789")).toBe(false);
    expect(isValidUsSsn("900-45-6789")).toBe(false);
  });
});

describe("pattern and literal matching", () => {
  it("finds emails, phones, IBANs, cards and national IDs while ignoring false positives", () => {
    const sample = [
      "Contact: alice.dupont@example.org or +33 6 12 34 56 78",
      "Date: 2026-12-21, IBAN: FR76 3000 6000 0112 3456 7890 189",
      "Card: 4532 0151 1283 0366, Bad: 4532 0151 1283 0367",
      "NIR: 1 85 05 78 006 084 91, SSN: 123-45-6789, Invalid SSN: 666-12-3456",
    ].join("\n");

    expect(findPatternMatches(sample, "email").map((m) => m.match)).toEqual(["alice.dupont@example.org"]);
    expect(findPatternMatches(sample, "phone").map((m) => m.match)).toEqual(["+33 6 12 34 56 78"]);
    expect(findPatternMatches(sample, "iban").map((m) => m.match)).toEqual(["FR76 3000 6000 0112 3456 7890 189"]);
    expect(findPatternMatches(sample, "card").map((m) => m.match)).toEqual(["4532 0151 1283 0366"]);
    expect(findPatternMatches(sample, "id").map((m) => m.match)).toEqual([
      "1 85 05 78 006 084 91",
      "123-45-6789",
    ]);
  });

  it("matches literal terms case-insensitively", () => {
    const hits = findLiteralMatches("Confidential: ACME and acme Corp", "acme");
    expect(hits.map((h) => h.match)).toEqual(["ACME", "acme"]);
    expect(findLiteralMatches("anything", "   ")).toEqual([]);
  });
});

describe("PDF coordinate redaction mapping", () => {
  const documentOf = (page: ReturnType<typeof textPage>) => ({ numPages: 1, getPage: async () => page });
  const found = (page: ReturnType<typeof textPage>, kind: "email" | "iban") =>
    collectDocumentRedactions(documentOf(page), (text) => findPatternMatches(text, kind));

  it("covers the match and not the words around it", async () => {
    const [mark, ...others] = await found(textPage([{ str: "Email: alice@example.com done", x: 50, y: 700 }]), "email");
    expect(others).toEqual([]);
    expect(mark).toMatchObject({ page: 1, text: "alice@example.com" });
    expect(mark!.x).toBeCloseTo(50 + 7 * 6, 0);
    expect(mark!.x + mark!.width).toBeCloseTo(50 + 24 * 6, 0);
  });

  it("makes one box of the pieces of a match on one line", async () => {
    const marks = await found(textPage([{ str: "FR76 3000 6000", x: 50, y: 660 }, { str: "0112 3456 7890 189", x: 140, y: 660 }]), "iban");
    expect(marks.map((mark) => mark.text)).toEqual(["FR76 3000 6000 0112 3456 7890 189"]);
    expect(marks[0]!.x).toBeCloseTo(50, 0);
    expect(marks[0]!.x + marks[0]!.width).toBeCloseTo(140 + 18 * 6, 0);
  });

  it("covers the whole piece of text when the letters cannot be found", async () => {
    const page = { ...textPage([{ str: "Email: alice@example.com done", x: 50, y: 700 }]), getOperatorList: () => Promise.reject(new Error("broken page")) };
    const [mark] = await found(page, "email");
    expect([mark!.x, mark!.x + mark!.width]).toEqual([50, 50 + 29 * 6]);
  });
});
