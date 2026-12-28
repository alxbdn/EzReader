import { describe, expect, it } from "vitest";
import { spokenText } from "../spoken-text";

describe("spokenText", () => {
  it.each([
    ["a soft hyphen", "won\u00adder", "wonder"],
    ["a raised note figure", "He left.¹² She stayed.", "He left. She stayed."],
    ["a citation", "Deep networks [12, 3] are hard [7–9].", "Deep networks are hard."],
    ["the dots of a contents table", "Introduction ........ 12", "Introduction, 12"],
    ["extra spaces", "  one \n two  ", "one two"],
  ])("cleans %s", (_, raw, clean) => {
    expect(spokenText(raw)).toBe(clean);
  });

  it("keeps a power and a year in brackets", () => {
    expect(spokenText("10 m² in [2024]")).toBe("10 m² in [2024]");
  });
});
