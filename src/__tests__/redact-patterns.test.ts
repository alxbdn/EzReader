import { describe, expect, it } from "vitest";
import {
  collectDocumentRedactions,
  collectPageRedactionRects,
  findLiteralMatches,
  findPatternMatches,
  isValidFrenchNir,
  isValidIban,
  isValidLuhn,
  isValidUsSsn,
  type PageTextSpan,
} from "../redact-patterns";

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
  it("slices proportional X bounds within a single span and merges multi-span matches on one line", async () => {
    const spans: PageTextSpan[] = [
      { str: "Email: alice@example.com done", transform: [12, 0, 0, 12, 50, 700], width: 290, height: 12, hasEOL: true },
      { str: "FR76 3000 6000", transform: [12, 0, 0, 12, 50, 660], width: 100, height: 12 },
      { str: "0112 3456 7890 189", transform: [12, 0, 0, 12, 155, 660], width: 130, height: 12, hasEOL: true },
    ];

    const emailRects = collectPageRedactionRects(1, spans, (t) => findPatternMatches(t, "email"));
    expect(emailRects).toHaveLength(1);
    expect(emailRects[0].page).toBe(1);
    expect(emailRects[0].text).toBe("alice@example.com");
    expect(emailRects[0].x).toBeGreaterThan(100);
    expect(emailRects[0].x + emailRects[0].width).toBeLessThan(310);

    const doc = {
      numPages: 1,
      async getPage() {
        return { async getTextContent() { return { items: spans }; } };
      },
    };
    const ibanRects = await collectDocumentRedactions(doc, (t) => findPatternMatches(t, "iban"));
    expect(ibanRects).toHaveLength(1);
    expect(ibanRects[0].text).toBe("FR76 3000 6000 0112 3456 7890 189");
    expect(ibanRects[0].x).toBeCloseTo(49, 0);
    expect(ibanRects[0].x + ibanRects[0].width).toBeCloseTo(286, 0);
  });
});
