// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import indexHtml from "../../index.html?raw";
import { mountWelcomeCards } from "../welcome-cards";

describe("welcome cards", () => {
  const screen = new DOMParser().parseFromString(indexHtml, "text/html").getElementById("welcome-screen")!;
  mountWelcomeCards(screen);

  it("shows the six features that make the difference", () => {
    const titles = [...screen.querySelectorAll(".welcome-feature:not([hidden]) .welcome-feature-title")].map((el) => el.textContent);
    expect(titles).toEqual(["Listen to your ebooks", "Quick look", "Edit the text", "Remove private data", "Straighten scans", "Make files small"]);
  });

  it("draws a picture on every card", () => {
    const arts = [...screen.querySelectorAll(".welcome-art")];
    expect(arts).toHaveLength(6);
    for (const art of arts) {
      expect(art.querySelector("svg, .kb-mini")).not.toBeNull();
      expect(art.innerHTML).not.toMatch(/NaN|undefined/);
    }
  });

  it("gives every picture its own dot pattern", () => {
    const ids = [...screen.querySelectorAll("pattern")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
