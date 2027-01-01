import { describe, expect, it } from "vitest";
import { DEFAULT_DATE_FORMAT, dateFormatLabel, formatDate, isDateFormat } from "../date-format";

const day = new Date(2026, 0, 5);

describe("date format", () => {
  it("defaults to the ISO order", () => {
    expect(DEFAULT_DATE_FORMAT).toBe("YYYY-MM-DD");
    expect(formatDate(day, DEFAULT_DATE_FORMAT)).toBe("2026-01-05");
  });

  it("writes each numeric pattern with padded day and month", () => {
    expect(formatDate(day, "DD/MM/YYYY")).toBe("05/01/2026");
    expect(formatDate(day, "MM/DD/YYYY")).toBe("01/05/2026");
    expect(formatDate(day, "DD.MM.YYYY")).toBe("05.01.2026");
  });

  it("spells the long date in the interface language", () => {
    expect(formatDate(day, "long", "en")).toBe("January 5, 2026");
    expect(formatDate(day, "long", "fr")).toBe("5 janvier 2026");
  });

  it("labels a numeric pattern without an example and spells out the long format", () => {
    expect(dateFormatLabel("DD/MM/YYYY", "en", day)).toBe("DD/MM/YYYY");
    expect(dateFormatLabel("long", "fr", day)).toBe("5 janvier 2026");
  });

  it("only accepts known formats", () => {
    expect(isDateFormat("YYYY-MM-DD")).toBe(true);
    expect(isDateFormat("YY/MM")).toBe(false);
    expect(isDateFormat(undefined)).toBe(false);
  });
});
