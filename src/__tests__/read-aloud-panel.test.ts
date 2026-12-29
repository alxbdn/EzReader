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
  const opener = () => panel.opener;
  const folded = () => panel.el.classList.contains("collapsed");
  const titled = (title: string) => panel.el.querySelector<HTMLButtonElement>(`[title="${title}"]`)!;

  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
    host = { readAloudAvailable: async () => true, startVoice: async () => {}, say: vi.fn(async () => {}), cancelSpeech: async () => {}, stopVoice: async () => {} };
    notes = [];
    what = source(["Un.", "Deux."]);
    panel = new ReadAloudPanel({ host, notify: (text, isError) => notes.push([text, isError === true]), source: () => what, openOutput: () => quiet });
    document.body.append(panel.opener, panel.el);
  });

  it("shows only its button, and only when the voices are there", async () => {
    expect([opener().hidden, panel.el.hidden]).toEqual([true, true]);
    await panel.detect();
    expect([opener().hidden, panel.el.hidden]).toEqual([false, true]);
    expect(panel.el.contains(opener())).toBe(false);
    host.readAloudAvailable = async () => { throw new Error("no"); };
    await panel.detect();
    expect([opener().hidden, panel.el.hidden]).toEqual([true, true]);
  });

  it("opens and reads with its button, and leaves nothing behind when the reading ends", async () => {
    await panel.detect();
    opener().click();
    await vi.waitFor(() => expect(panel.reading.state).toBe("playing"));
    expect(folded()).toBe(false);
    expect(opener().getAttribute("aria-expanded")).toBe("true");
    await panel.toggle();
    expect(panel.el.hidden).toBe(true);
    expect(opener().getAttribute("aria-expanded")).toBe("false");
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
    expect(panel.active).toBe(false);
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

  it("leaves Space to a focused button of the panel, and to its own button", async () => {
    await panel.detect();
    await panel.toggle();
    for (const b of [titled("Next sentence"), opener()]) {
      b.focus();
      expect(panel.holdsFocus).toBe(true);
      expect(press(" ")).toBe(false);
    }
    opener().blur();
    expect(panel.holdsFocus).toBe(false);
  });

  it("does not take the focus with the mouse, so that Space pauses", () => {
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    opener().dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });

  it("gives the focus back to its button when the panel closes from the keyboard", async () => {
    await panel.detect();
    opener().focus();
    opener().click();
    await vi.waitFor(() => expect(panel.reading.state).toBe("playing"));
    expect(document.activeElement).toBe(opener());
    titled("Stop reading (Esc)").focus();
    titled("Stop reading (Esc)").click();
    expect(panel.el.hidden).toBe(true);
    expect(document.activeElement).toBe(opener());
  });

  it("pauses with Space while the slider has the focus", async () => {
    await panel.toggle();
    const slider = panel.el.querySelector("input")!;
    slider.focus();
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    slider.dispatchEvent(space);
    expect(panel.reading.state).toBe("paused");
    expect(space.defaultPrevented).toBe(true);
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

  it("keeps the voice when it folds, and opens again without a new start", async () => {
    await panel.toggle();
    const said = vi.mocked(host.say).mock.calls.length;
    titled("Hide the panel").focus();
    titled("Hide the panel").click();
    expect(folded()).toBe(true);
    expect(document.activeElement).toBe(titled("Show the panel"));
    expect(panel.reading.state).toBe("playing");
    expect(opener().classList.contains("active")).toBe(true);
    titled("Show the panel").click();
    expect(folded()).toBe(false);
    expect(document.activeElement).toBe(titled("Hide the panel"));
    opener().click();
    expect([folded(), panel.el.hidden]).toEqual([true, false]);
    opener().click();
    expect(folded()).toBe(false);
    expect(host.say).toHaveBeenCalledTimes(said);
  });

  it("stays open without the voice for an unknown language, and reads with the language and the voice chosen there", async () => {
    await panel.detect();
    what = source(["Ett."], "Ett.", "sv");
    await panel.toggle();
    expect([panel.el.hidden, folded(), panel.active]).toEqual([false, false, false]);
    expect(titled("Next sentence").disabled).toBe(true);
    const language = panel.el.querySelector("select")!;
    language.value = "es";
    language.dispatchEvent(new Event("change"));
    panel.el.querySelectorAll<HTMLButtonElement>('[role="radio"]')[1]!.click();
    expect(host.say).not.toHaveBeenCalled();
    titled("Play (Space)").click();
    await vi.waitFor(() => expect(panel.reading.state).toBe("playing"));
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "es", voice: "pablo" }));
    panel.stop();
    what = source(["Un."]);
    await panel.toggle();
    expect(host.say).toHaveBeenLastCalledWith(expect.objectContaining({ language: "fr" }));
  });

  it("starts with Space and closes with Escape when it is open and silent", async () => {
    await panel.detect();
    what = source(["Ett."], "Ett.", "sv");
    await panel.toggle();
    expect(press("Escape")).toBe(true);
    expect(panel.el.hidden).toBe(true);
    await panel.toggle();
    what = source(["Un."]);
    expect(press(" ")).toBe(true);
    await vi.waitFor(() => expect(panel.reading.state).toBe("playing"));
  });

  it("gives its room to another panel, and is there only while it reads", async () => {
    await panel.detect();
    panel.giveRoom(true);
    expect(panel.el.hidden).toBe(true);
    await panel.toggle();
    expect([panel.el.hidden, folded()]).toEqual([false, true]);
    opener().click();
    expect(folded()).toBe(false);
    panel.stop();
    expect(panel.el.hidden).toBe(true);
    panel.giveRoom(false);
    expect([panel.el.hidden, opener().hidden]).toEqual([true, false]);
    await panel.toggle();
    expect(folded()).toBe(false);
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
    expect(opener().title).toBe("Lecture à voix haute (Ctrl+Maj+U)");
    expect(titled("Phrase suivante")).not.toBeNull();
  });
});
