// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSLATIONS } from "../i18n";
import type { Sentence, SpeechSource } from "../read-aloud";
import { ReadAloudPanel } from "../read-aloud-panel";
import type { VoiceHost } from "../speaker";

const FRENCH = "Il était une fois une petite fille qui vivait dans un village avec sa mère.";
const quiet = { now: 0, play() {}, silence() {}, pause() {}, resume() {}, close() {} };

function source(texts: string[], sample = FRENCH, declaredLanguage: string | null = "fr"): SpeechSource {
  const sentences: Sentence[] = texts.map((text) => ({ text, endsParagraph: true }));
  return {
    declaredLanguage: async () => declaredLanguage,
    sample: async () => sample,
    visible: async () => sentences[0] ?? null,
    next: async (s) => sentences[sentences.indexOf(s) + 1] ?? null,
    previous: async (s) => sentences[sentences.indexOf(s) - 1] ?? null,
    show: () => {},
    showWord: () => {},
  };
}

describe("ReadAloudPanel", () => {
  let host: VoiceHost;
  let notes: [string, boolean][];
  let what: SpeechSource | null;
  let panel: ReadAloudPanel;
  const press = (key: string, init: KeyboardEventInit = {}) => panel.handleKey(new KeyboardEvent("keydown", { key, ...init }));
  const titled = (title: string) => panel.el.querySelector<HTMLButtonElement>(`[title="${title}"]`)!;

  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    host = { readAloudAvailable: async () => true, startVoice: async () => {}, say: vi.fn(async () => {}), cancelSpeech: async () => {}, stopVoice: async () => {} };
    notes = [];
    what = source(["Un.", "Deux."]);
    panel = new ReadAloudPanel({ host, notify: (text, isError) => notes.push([text, isError === true]), source: () => what, openOutput: () => quiet });
    document.body.append(panel.toggleButton, panel.el);
  });

  it("shows its button only when the voices are there", async () => {
    expect(panel.toggleButton.hidden).toBe(true);
    await panel.detect();
    expect(panel.toggleButton.hidden).toBe(false);
    host.readAloudAvailable = async () => { throw new Error("no"); };
    await panel.detect();
    expect(panel.toggleButton.hidden).toBe(true);
  });

  it("opens with the reading and closes with it", async () => {
    await panel.toggle();
    expect(panel.el.hidden).toBe(false);
    expect(panel.toggleButton.getAttribute("aria-pressed")).toBe("true");
    await panel.toggle();
    expect(panel.el.hidden).toBe(true);
    expect(notes).toEqual([]);
  });

  it("says why nothing is read", async () => {
    what = source([]);
    await panel.toggle();
    what = source(["Ett."], "Ett.", "sv");
    await panel.toggle();
    host.startVoice = async () => { throw new Error("gone"); };
    what = source(["Un."]);
    await panel.toggle();
    expect(notes).toEqual([
      ["There is no text to read aloud here.", false],
      ["Read aloud speaks these languages: Dutch, English, French, German, Italian, Portuguese, and Spanish.", false],
      ["The voice stopped. Start Read aloud again.", true],
    ]);
    expect(panel.el.hidden).toBe(true);
  });

  it("takes Space and Escape only while it reads", async () => {
    expect(press(" ")).toBe(false);
    expect(press("Escape")).toBe(false);
    await panel.toggle();
    expect(press(" ", { shiftKey: true })).toBe(false);
    expect(press(" ")).toBe(true);
    expect(panel.reading.state).toBe("paused");
    expect(titled("Play (Space)")).not.toBeNull();
    expect(press("ArrowRight")).toBe(false);
    expect(press("Escape")).toBe(true);
    expect(panel.active).toBe(false);
  });

  it("leaves Space to a button of the panel that has the focus", async () => {
    await panel.toggle();
    titled("Next sentence").focus();
    expect(press(" ")).toBe(false);
  });

  it("offers the seven languages and the two voices of the chosen one", async () => {
    await panel.toggle();
    const language = panel.el.querySelector("select")!;
    const voices = () => [...panel.el.querySelectorAll('[role="radio"]')].map((el) => `${el.textContent}${el.getAttribute("aria-checked") === "true" ? "*" : ""}`);
    expect([...language.options].map((o) => o.text)).toEqual(["Dutch", "English", "French", "German", "Italian", "Portuguese", "Spanish"]);
    expect(language.value).toBe("fr");
    expect(voices()).toEqual(["Amélie*", "Alex"]);
    panel.el.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!.click();
    expect(voices()).toEqual(["Amélie", "Alex*"]);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "fr", voice: "alex" }));
    language.value = "de";
    language.dispatchEvent(new Event("change"));
    expect(voices()).toEqual(["Heidi*", "Hans"]);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "de", voice: "heidi" }));
    language.value = "fr";
    language.dispatchEvent(new Event("change"));
    expect(voices()).toEqual(["Amélie", "Alex*"]);
  });

  it("does not start the sentence again for the voice that already reads", async () => {
    await panel.toggle();
    const said = vi.mocked(host.say).mock.calls.length;
    panel.el.querySelector<HTMLButtonElement>('[role="radio"]')!.click();
    expect(host.say).toHaveBeenCalledTimes(said);
  });

  it("changes the speed with the slider", async () => {
    await panel.toggle();
    const slider = panel.el.querySelector<HTMLInputElement>('input[type="range"]')!;
    expect(slider.getAttribute("aria-valuetext")).toBe("1×");
    slider.value = "4";
    slider.dispatchEvent(new Event("input"));
    expect(panel.reading.speed).toBe(2);
    expect(slider.getAttribute("aria-valuetext")).toBe("2×");
    slider.value = "0";
    slider.dispatchEvent(new Event("input"));
    expect(panel.el.querySelector(".read-aloud-speed")!.textContent).toBe("0.75×");
  });

  it("folds into a strip that can still pause, and stays folded", async () => {
    await panel.toggle();
    titled("Hide the panel").click();
    expect(panel.el.classList.contains("collapsed")).toBe(true);
    panel.el.querySelector<HTMLButtonElement>(".read-aloud-play-small")!.click();
    expect(panel.reading.state).toBe("paused");
    const again = new ReadAloudPanel({ host, notify: () => {}, source: () => what, openOutput: () => quiet });
    expect(again.el.classList.contains("collapsed")).toBe(true);
    titled("Show the panel").click();
    expect(panel.el.classList.contains("collapsed")).toBe(false);
  });

  it("keeps the arrow keys of its slider away from the pages", async () => {
    await panel.toggle();
    const pages = vi.fn();
    document.body.addEventListener("keydown", pages, { once: true });
    panel.el.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(pages).not.toHaveBeenCalled();
  });

  it("speaks the language of the app", () => {
    panel.applyTranslations(TRANSLATIONS["fr"]!);
    expect(panel.toggleButton.title).toBe("Lecture à voix haute (Ctrl+Maj+U)");
    expect(titled("Phrase suivante")).not.toBeNull();
  });
});
