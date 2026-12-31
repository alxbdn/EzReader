// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import indexHtml from "../../index.html?raw";
import { TRANSLATIONS } from "../i18n";
import { mountWelcomeCards } from "../welcome-cards";

describe("welcome cards", () => {
  const screen = new DOMParser().parseFromString(indexHtml, "text/html").getElementById("welcome-screen")!;
  mountWelcomeCards(screen);

  it("shows the six features that make the difference", () => {
    const titles = [...screen.querySelectorAll(".welcome-feature:not([hidden]) .welcome-feature-title")].map((el) => el.textContent);
    expect(titles).toEqual(["Listen to your ebooks", "Quick look", "Edit the text", "Remove private data", "Straighten scans", "Make files small"]);
  });

  it("promises only straight and sharp pages on the straighten card", () => {
    const text = "Make crooked pages straight and sharp.";
    expect(screen.querySelector('[data-i18n="welcomeCardStraightenDesc"]')!.textContent).toBe(text);
    expect(TRANSLATIONS["en"]!.welcomeCardStraightenDesc).toBe(text);
    const white = /white|blanche|洁白|सफ़ेद|blanca|بيضاء|সাদা|бел|branca|سفید|putih|weiß|白|nyeupe|पांढर|తెల్ల|beyaz|வெண்மை|trắng|하얗/i;
    const descriptions = Object.values(TRANSLATIONS).map((t) => t.welcomeCardStraightenDesc);
    expect(descriptions).toHaveLength(20);
    for (const description of descriptions) expect(description).not.toMatch(white);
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
