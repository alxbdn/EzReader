import { describe, expect, it } from "vitest";
import { TRANSLATIONS } from "../i18n";
import { LANGUAGES, systemLanguage } from "../languages";

const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();
const english = TRANSLATIONS["en"]!;
const englishKeys = Object.keys(english).sort();

describe("translations", () => {
  it("cover every language offered in settings", () => {
    expect(Object.keys(TRANSLATIONS).sort()).toEqual(LANGUAGES.map((l) => l.code).sort());
  });

  for (const [code, table] of Object.entries(TRANSLATIONS)) {
    it(`${code} has every English key`, () => {
      expect(Object.keys(table).sort()).toEqual(englishKeys);
    });

    it(`${code} keeps the English placeholders`, () => {
      const mismatched = englishKeys.filter((key) => {
        const source = english[key as keyof typeof english];
        const target = table[key as keyof typeof table];
        return typeof source === "string" && typeof target === "string" && placeholders(source).join() !== placeholders(target).join();
      });
      expect(mismatched).toEqual([]);
    });

    it(`${code} has no empty strings`, () => {
      const empty = Object.entries(table).filter(([, value]) => typeof value === "string" && value.trim() === "");
      expect(empty.map(([key]) => key)).toEqual([]);
    });
  }
});

describe("systemLanguage", () => {
  it("maps a regional tag to its supported base language", () => {
    expect(systemLanguage(["pt-BR"])).toBe("pt");
    expect(systemLanguage(["zh_TW"])).toBe("zh");
  });

  it("takes the first supported preference", () => {
    expect(systemLanguage(["nl-NL", "de-AT", "fr"])).toBe("de");
  });

  it("falls back to English", () => {
    expect(systemLanguage(["nl", "pl"])).toBe("en");
    expect(systemLanguage([])).toBe("en");
  });
});
