// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReadingLanguage } from "../reading-language";
import type { LanguagePicker } from "../language-picker";
import { readingChoice, readingLanguagePicker } from "../reading-language-picker";

describe("the list of the languages that have a voice", () => {
  const picked = vi.fn<(language: ReadingLanguage) => void>();
  let picker: LanguagePicker<ReadingLanguage>;
  const button = () => picker.el.querySelector<HTMLButtonElement>(".lang-select-button")!;
  const items = () => [...picker.el.querySelectorAll<HTMLButtonElement>(".lang-menu-item")];
  const key = (name: string) => document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));

  beforeEach(() => {
    picked.mockClear();
    document.documentElement.lang = "ja";
    picker = readingLanguagePicker(() => document.body, picked);
    document.body.replaceChildren(picker.el);
    picker.show(readingChoice("fr"), "Language", false);
  });

  it("shows the flag and the name that its readers use", () => {
    expect(button().textContent).toBe("Français");
    expect(button().querySelector("svg")).not.toBeNull();
    expect(button().getAttribute("aria-label")).toBe("Language: Français");
  });

  it("shows a dash until a language is known", () => {
    picker.show(null, "Language", false);
    expect(button().textContent).toBe("–");
    expect(button().querySelector(".lang-flag")).toBeNull();
    button().click();
    expect(items().some((item) => item.getAttribute("aria-checked") === "true")).toBe(false);
  });

  it("ticks the language that reads", () => {
    button().click();
    expect(items().filter((item) => item.getAttribute("aria-checked") === "true").map((item) => item.dataset["lang"])).toEqual(["fr"]);
    expect(items()).toHaveLength(7);
  });

  it("puts the language of the app first, above a line", () => {
    document.documentElement.lang = "fr";
    button().click();
    const menu = picker.el.querySelector(".lang-menu")!;
    expect([...menu.children].map((el) => el.getAttribute("role") === "separator" ? "-" : el.textContent))
      .toEqual(["Français", "-", "Deutsch", "English", "Español", "Italiano", "Nederlands", "Português"]);
  });

  it("has no line when no voice speaks the language of the app", () => {
    button().click();
    expect(picker.el.querySelector('[role="separator"]')).toBeNull();
    expect(items()[0]!.textContent).toBe("Deutsch");
  });

  it("closes after a choice, and tells only a new language", () => {
    button().click();
    items().find((item) => item.dataset["lang"] === "fr")!.click();
    expect([picker.isOpen, picked.mock.calls]).toEqual([false, []]);
    button().click();
    items().find((item) => item.dataset["lang"] === "it")!.click();
    expect([picker.isOpen, picked.mock.calls]).toEqual([false, [["it"]]]);
  });

  it("works from the keyboard", () => {
    button().click();
    expect((document.activeElement as HTMLElement).dataset["lang"]).toBe("fr");
    key("End");
    key("ArrowDown");
    expect(document.activeElement).toBe(items().at(-1));
    key("Home");
    key("ArrowDown");
    expect(document.activeElement).toBe(items()[1]);
    key("Escape");
    expect([picker.isOpen, document.activeElement]).toEqual([false, button()]);
  });

  it("closes on a press elsewhere", () => {
    button().click();
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(picker.isOpen).toBe(false);
  });
});
