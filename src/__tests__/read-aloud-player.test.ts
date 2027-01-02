// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRANSLATIONS } from "../i18n";
import type { Sentence, SpeechSource } from "../read-aloud";
import { ReadAloudPlayer } from "../read-aloud-player";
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
    placeOf: (s) => ({ page: sentences.indexOf(s) + 1, pages: sentences.length }),
  };
}

describe("ReadAloudPlayer", () => {
  let host: VoiceHost;
  let notes: [string, boolean][];
  let what: SpeechSource | null;
  let player: ReadAloudPlayer;
  const press = (key: string, init: KeyboardEventInit = {}) => player.handleKey(new KeyboardEvent("keydown", { key, ...init }));
  const opener = () => player.opener;
  const options = () => player.el.querySelector<HTMLElement>(".read-aloud-options")!;
  const voices = () => [...player.el.querySelectorAll('[role="radio"]')].map((el) => `${el.textContent}${el.getAttribute("aria-checked") === "true" ? "*" : ""}`);
  const pick = (code: string) => {
    player.el.querySelector<HTMLButtonElement>(".lang-select-button")!.click();
    const items = [...player.el.querySelectorAll<HTMLButtonElement>(".lang-menu-item")];
    expect(items.every((item) => item.querySelector("svg"))).toBe(true);
    const names = items.map((item) => item.textContent);
    items.find((item) => item.dataset["lang"] === code)!.click();
    return names;
  };
  const titled = (title: string) => player.el.querySelector<HTMLButtonElement>(`[title="${title}"]`)!;

  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    host = { readAloudAvailable: async () => true, startVoice: async () => {}, say: vi.fn(async () => {}), cancelSpeech: async () => {}, stopVoice: async () => {} };
    notes = [];
    what = source(["Un.", "Deux."]);
    player = new ReadAloudPlayer({ host, notify: (text, isError) => notes.push([text, isError === true]), source: () => what, title: () => "The harbour", room: () => document.body, openOutput: () => quiet });
    document.body.append(player.opener, player.el);
  });

  it("has no button for a file that it does not read", async () => {
    await player.detect();
    player.offer(false);
    expect(opener().hidden).toBe(true);
    player.offer(true);
    expect(opener().hidden).toBe(false);
  });

  it("shows only its button, and only when the voices are there", async () => {
    expect([opener().hidden, player.el.hidden]).toEqual([true, true]);
    await player.detect();
    expect([opener().hidden, player.el.hidden]).toEqual([false, true]);
    expect(player.el.contains(opener())).toBe(false);
    host.readAloudAvailable = async () => { throw new Error("no"); };
    await player.detect();
    expect([opener().hidden, player.el.hidden]).toEqual([true, true]);
  });

  it("reads with its button, and closes with the same button", async () => {
    await player.detect();
    opener().click();
    await vi.waitFor(() => expect(player.reading.state).toBe("playing"));
    expect([player.el.hidden, opener().getAttribute("aria-pressed"), opener().title]).toEqual([false, "true", "Stop reading (Esc)"]);
    opener().click();
    expect([player.el.hidden, opener().getAttribute("aria-pressed"), opener().title]).toEqual([true, "false", "Read aloud (Ctrl+Shift+U)"]);
    expect(player.active).toBe(false);
    expect(notes).toEqual([]);
  });

  it("shows itself for the welcome tour without a voice, then goes back as it was", async () => {
    await player.detect();
    const start = vi.spyOn(host, "startVoice");
    player.demonstrate(true, true);
    expect([player.el.hidden, options().hidden, player.active, player.el.classList.contains("demo")]).toEqual([false, false, false, true]);
    expect([titled("Previous sentence").disabled, titled("Next sentence").disabled]).toEqual([false, false]);
    player.demonstrate(false);
    expect([player.el.hidden, options().hidden, player.el.classList.contains("demo")]).toEqual([true, true, false]);
    expect(start).not.toHaveBeenCalled();
    expect(opener().getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the voices of the interface language in the welcome tour", () => {
    document.documentElement.lang = "fr";
    player.demonstrate(true, true);
    expect(player.reading.language).toBe("fr");
    expect(voices()).toEqual(["Victoire*", "Arthur"]);
    expect(localStorage.length).toBe(0);
    document.documentElement.lang = "";
  });

  it("has no button to close it", async () => {
    await player.toggle();
    expect([...player.el.querySelectorAll("button")].map((b) => b.title).filter((title) => /stop|close|hide/i.test(title))).toEqual([]);
  });

  it("says why nothing is read", async () => {
    what = source([]);
    await player.toggle();
    host.startVoice = async () => { throw new Error("gone"); };
    what = source(["Un."]);
    await player.toggle();
    expect(player.el.hidden).toBe(true);
    what = source(["Ett."], "Ett.", "sv");
    await player.toggle();
    expect(notes).toEqual([
      ["There is no text to read aloud here.", false],
      ["The voice stopped. Start Read aloud again.", true],
      ["Read aloud speaks these languages: Dutch, English, French, German, Italian, Portuguese, and Spanish.", false],
    ]);
    expect(player.active).toBe(false);
  });

  it("takes Space and Escape only while it reads", async () => {
    expect(press(" ")).toBe(false);
    expect(press("Escape")).toBe(false);
    await player.toggle();
    expect(press(" ", { shiftKey: true })).toBe(false);
    expect(press(" ")).toBe(true);
    expect(player.reading.state).toBe("paused");
    expect(titled("Play (Space)")).not.toBeNull();
    expect(press("ArrowRight")).toBe(false);
    expect(press("Escape")).toBe(true);
    expect(player.active).toBe(false);
  });

  it("leaves Space to a focused button of the player, and to its own button", async () => {
    await player.detect();
    await player.toggle();
    for (const b of [titled("Next sentence"), opener()]) {
      b.focus();
      expect(player.holdsFocus).toBe(true);
      expect(press(" ")).toBe(false);
    }
    opener().blur();
    expect(player.holdsFocus).toBe(false);
  });

  it("does not take the focus with the mouse, so that Space pauses", () => {
    for (const el of [opener(), titled("Next sentence")]) {
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      el.dispatchEvent(down);
      expect(down.defaultPrevented).toBe(true);
    }
  });

  it("gives the focus back to its button when it closes from the keyboard", async () => {
    await player.detect();
    await player.toggle();
    titled("Next sentence").focus();
    titled("Next sentence").click();
    expect(press("Escape")).toBe(true);
    expect(player.el.hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
  });

  it("shows the title of the document, the flag, the voice, the speed and the page", async () => {
    await player.toggle();
    expect(player.el.querySelector(".read-aloud-title")!.textContent).toBe("The harbour");
    expect(player.el.querySelector(".read-aloud-now")!.textContent).toBe("Victoire · 1×");
    expect(player.el.querySelector(".read-aloud-now svg")).not.toBeNull();
    const progress = () => player.el.querySelector(".read-aloud-progress")!.textContent;
    expect(progress()).toBe("1 / 250 %");
    expect(player.el.querySelector<HTMLElement>(".read-aloud-bar")!.style.width).toBe("50%");
    await player.reading.step(1);
    expect(progress()).toBe("2 / 2100 %");
  });

  it("unfolds the language, the voice and the speed", async () => {
    await player.toggle();
    const more = titled("Language, voice and speed");
    expect([options().hidden, more.getAttribute("aria-expanded")]).toEqual([true, "false"]);
    more.click();
    expect([options().hidden, more.getAttribute("aria-expanded")]).toEqual([false, "true"]);
    more.click();
    expect(options().hidden).toBe(true);
  });

  it("offers the languages with their flag and the two voices of the chosen one", async () => {
    await player.toggle();
    expect(pick("de")).toEqual(["Deutsch", "English", "Español", "Français", "Italiano", "Nederlands", "Português"]);
    expect(voices()).toEqual(["Heidi*", "Hans"]);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "de", voice: "heidi" }));
    pick("fr");
    player.el.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!.click();
    expect(voices()).toEqual(["Victoire", "Arthur*"]);
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "fr", voice: "arthur" }));
    pick("de");
    pick("fr");
    expect(voices()).toEqual(["Victoire", "Arthur*"]);
  });

  it("does not start the sentence again for the voice that already reads", async () => {
    await player.toggle();
    const said = vi.mocked(host.say).mock.calls.length;
    player.el.querySelector<HTMLButtonElement>('[role="radio"]')!.click();
    expect(host.say).toHaveBeenCalledTimes(said);
  });

  it("changes the speed step by step, up to its limits", async () => {
    await player.toggle();
    const speed = () => player.el.querySelector("output")!.textContent;
    expect(speed()).toBe("1×");
    titled("Slower").click();
    expect([speed(), titled("Slower").disabled]).toEqual(["0.75×", true]);
    for (let i = 0; i < 9; i++) titled("Faster").click();
    expect([speed(), titled("Faster").disabled, player.reading.speed]).toEqual(["2×", true, 2]);
  });

  it("stays open without the voice for an unknown language, and reads with the language and the voice chosen there", async () => {
    await player.detect();
    what = source(["Ett."], "Ett.", "sv");
    await player.toggle();
    expect([player.el.hidden, options().hidden, player.active]).toEqual([false, false, false]);
    expect(titled("Next sentence").disabled).toBe(true);
    pick("es");
    player.el.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!.click();
    expect(host.say).not.toHaveBeenCalled();
    titled("Play (Space)").click();
    await vi.waitFor(() => expect(player.reading.state).toBe("playing"));
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "es", voice: "pablo" }));
    player.stop();
    what = source(["Un."]);
    await player.toggle();
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "fr" }));
  });

  it("starts with Space and closes with Escape when it is open and silent", async () => {
    await player.detect();
    what = source(["Ett."], "Ett.", "sv");
    await player.toggle();
    expect(press("Escape")).toBe(true);
    expect(player.el.hidden).toBe(true);
    await player.toggle();
    what = source(["Un."]);
    expect(press(" ")).toBe(true);
    await vi.waitFor(() => expect(player.reading.state).toBe("playing"));
  });

  it("closes the list of languages with Escape before it stops", async () => {
    await player.toggle();
    player.el.querySelector<HTMLButtonElement>(".lang-select-button")!.click();
    press("Escape");
    expect(player.active).toBe(true);
    press("Escape");
    expect(player.active).toBe(false);
  });

  it("is bright when the state changes, then lets the page show through", async () => {
    vi.useFakeTimers();
    await player.toggle();
    const awake = () => player.el.classList.contains("awake");
    expect(awake()).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(awake()).toBe(false);
    player.reading.toggle();
    expect(awake()).toBe(true);
    vi.useRealTimers();
  });

  it("keeps the arrow keys away from the pages", async () => {
    await player.toggle();
    const pages = vi.fn();
    document.body.addEventListener("keydown", pages, { once: true });
    titled("Next sentence").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(pages).not.toHaveBeenCalled();
  });

  it("speaks the language of the app", () => {
    player.applyTranslations(TRANSLATIONS["fr"]!);
    expect(opener().title).toBe("Lecture à voix haute (Ctrl+Maj+U)");
    expect(titled("Phrase suivante")).not.toBeNull();
    expect(titled("Langue, voix et vitesse")).not.toBeNull();
  });
});
