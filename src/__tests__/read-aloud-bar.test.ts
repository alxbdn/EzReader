// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSLATIONS } from "../i18n";
import type { Sentence, SpeechSource } from "../read-aloud";
import { ReadAloudBar } from "../read-aloud-bar";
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
  };
}

describe("ReadAloudBar", () => {
  let host: VoiceHost;
  let notes: [string, boolean][];
  let what: SpeechSource | null;
  let bar: ReadAloudBar;
  const press = (key: string, init: KeyboardEventInit = {}) => bar.handleKey(new KeyboardEvent("keydown", { key, ...init }));
  const titled = (title: string) => bar.el.querySelector<HTMLButtonElement>(`[title="${title}"]`)!;

  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    host = { readAloudAvailable: async () => true, startVoice: async () => {}, say: vi.fn(async () => {}), cancelSpeech: async () => {}, stopVoice: async () => {} };
    notes = [];
    what = source(["Un.", "Deux."]);
    bar = new ReadAloudBar({ host, notify: (text, isError) => notes.push([text, isError === true]), source: () => what, openOutput: () => quiet });
    document.body.append(bar.toggleButton, bar.el);
  });

  it("shows its button only when the voices are there", async () => {
    expect(bar.toggleButton.hidden).toBe(true);
    await bar.detect();
    expect(bar.toggleButton.hidden).toBe(false);
    host.readAloudAvailable = async () => { throw new Error("no"); };
    await bar.detect();
    expect(bar.toggleButton.hidden).toBe(true);
  });

  it("opens with the reading and closes with it", async () => {
    await bar.toggle();
    expect(bar.el.hidden).toBe(false);
    expect(bar.toggleButton.getAttribute("aria-pressed")).toBe("true");
    await bar.toggle();
    expect(bar.el.hidden).toBe(true);
    expect(notes).toEqual([]);
  });

  it("says why nothing is read", async () => {
    what = source([]);
    await bar.toggle();
    what = source(["Ett."], "Ett.", "sv");
    await bar.toggle();
    host.startVoice = async () => { throw new Error("gone"); };
    what = source(["Un."]);
    await bar.toggle();
    expect(notes).toEqual([
      ["There is no text to read aloud here.", false],
      ["Read aloud speaks these languages: Dutch, English, French, German, Italian, Portuguese, and Spanish.", false],
      ["The voice stopped. Start Read aloud again.", true],
    ]);
    expect(bar.el.hidden).toBe(true);
  });

  it("takes Space and Escape only while it reads", async () => {
    expect(press(" ")).toBe(false);
    expect(press("Escape")).toBe(false);
    await bar.toggle();
    expect(press(" ", { shiftKey: true })).toBe(false);
    expect(press(" ")).toBe(true);
    expect(bar.reading.state).toBe("paused");
    expect(titled("Play (Space)")).not.toBeNull();
    expect(press("ArrowRight")).toBe(false);
    expect(press("Escape")).toBe(true);
    expect(bar.active).toBe(false);
  });

  it("leaves Space to a button of the bar that has the focus", async () => {
    await bar.toggle();
    titled("Next sentence").focus();
    expect(press(" ")).toBe(false);
  });

  it("moves through the voice menu with the keyboard and gives the focus back", async () => {
    await bar.toggle();
    const voice = titled("Voice");
    voice.click();
    const entries = [...bar.el.querySelectorAll<HTMLButtonElement>(".menu-entry")];
    expect(entries.map((e) => e.textContent)).toEqual([
      "Dutch · Anneke", "Dutch · Kees", "English · Ashley", "English · Brad", "French · Amélie", "French · Alex", "German · Heidi", "German · Hans",
      "Italian · Bianca", "Italian · Mario", "Portuguese · Maria", "Portuguese · João", "Spanish · Carmen", "Spanish · Pablo",
    ]);
    expect(document.activeElement).toBe(entries[4]);
    entries[0]!.focus();
    entries[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(entries[13]);
    entries[13]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(entries[0]);
    entries[2]!.click();
    expect(voice.textContent).toBe("Ashley");
    expect(document.activeElement).toBe(voice);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "en", voice: "ashley" }));
  });

  it("marks only the voice that reads", async () => {
    await bar.toggle();
    const marked = () => [...bar.el.querySelectorAll(".menu-entry.marked")].map((e) => e.textContent);
    titled("Voice").click();
    expect(marked()).toEqual(["French · Amélie"]);
    bar.el.querySelectorAll<HTMLButtonElement>(".menu-entry")[5]!.click();
    titled("Voice").click();
    expect(marked()).toEqual(["French · Alex"]);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "fr", voice: "alex" }));
  });

  it("speaks the language of the app", () => {
    bar.applyTranslations(TRANSLATIONS["fr"]!);
    expect(bar.toggleButton.title).toBe("Lecture à voix haute (Ctrl+Maj+U)");
    expect(titled("Phrase suivante")).not.toBeNull();
  });
});
