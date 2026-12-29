// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AudioExport, spread, type SpokenPages, survey } from "../audio-export";
import { createMessages } from "../messages";
import type { ReadingState, Sentence } from "../read-aloud";
import type { AudioHost, AudioJob, VoiceHost } from "../speaker";
import { CommandError } from "../errors";
import { fakeBackend, fakeFeedback } from "./fake-backend";

const FRENCH = "Il était une fois une petite fille qui vivait dans un village avec sa mère et sa grand-mère.";
const messages = createMessages(() => "en");
const choice = { language: "fr", voice: "alex", speed: 1.5 } as const;

function pagesOf(texts: (string | null)[], declared: string | null = null) {
  const sentences = (page: number): Sentence[] => (texts[page - 1] ?? FRENCH).split("|").filter(Boolean)
    .map((text, i, all) => ({ text, endsParagraph: i === all.length - 1 }));
  return {
    declaredLanguage: vi.fn(async () => declared),
    printedText: vi.fn(async (page: number) => texts[page - 1] ?? null),
    sentencesOn: vi.fn(async (page: number) => sentences(page)),
  } satisfies SpokenPages;
}

describe("survey", () => {
  it("looks at a few pages spread over the document", () => {
    expect(spread([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(spread(Array.from({ length: 100 }, (_, i) => i + 1), 4)).toEqual([1, 26, 51, 76]);
  });

  it("guesses the length of the whole from these pages", async () => {
    const source = pagesOf(Array.from({ length: 240 }, () => FRENCH));
    const all = Array.from({ length: 240 }, (_, i) => i + 1);
    expect(await survey(source, all)).toEqual({ language: "fr", letters: FRENCH.length * 240 });
    expect(source.printedText).toHaveBeenCalledTimes(24);
    expect(source.sentencesOn).not.toHaveBeenCalled();
  });

  it("reads one scanned page to find the language, and does not guess the length", async () => {
    const source = pagesOf([null, null]);
    expect(await survey(source, [1, 2])).toEqual({ language: "fr", letters: null });
    expect(source.sentencesOn).toHaveBeenCalledTimes(1);
  });
});

describe("AudioExport", () => {
  let jobs: AudioJob[];
  let make: (job: AudioJob, progress: (done: number) => void) => Promise<number>;
  let host: VoiceHost & AudioHost;

  beforeEach(() => {
    document.body.innerHTML = "";
    jobs = [];
    make = async () => 0;
    host = {
      readAloudAvailable: async () => true,
      startVoice: vi.fn(async () => {}),
      say: vi.fn(async () => {}),
      cancelSpeech: async () => {},
      stopVoice: vi.fn(async () => {}),
      exportAudio: vi.fn(async (job, _out, progress) => { jobs.push(job); return make(job, progress); }),
      stopAudioExport: vi.fn(async () => {}),
    };
  });
  afterEach(() => vi.useRealTimers());

  function setUp(source: SpokenPages, savePath?: string | null) {
    const { backend } = fakeBackend(savePath === undefined ? {} : { savePath });
    const { ui, toasts } = fakeFeedback();
    const quiet = vi.fn(async () => {});
    const audio = new AudioExport({
      session: { materialize: vi.fn(async () => "/tmp/bare.pdf") },
      onScreen: () => source,
      withPages: (_path, use) => use(source),
      quiet, language: () => "en", host, backend, messages, ui,
      openOutput: () => ({ now: 0, play() {}, silence() {}, pause() {}, resume() {}, close() {} }),
    });
    return { audio, toasts, backend, quiet };
  }
  const card = () => document.querySelector(".audio-card");

  it("sends every sentence with its pause", async () => {
    const { audio, toasts } = setUp(pagesOf(["Un.|Deux.", "", "Trois."]));
    await audio.run([1, 2, 3], choice, "livre");
    expect(host.exportAudio).toHaveBeenCalledWith(expect.anything(), "/out/livre.mp3", expect.any(Function));
    expect(jobs).toEqual([{
      ...choice, sentences: [{ text: "Un.", pause: 0.05 }, { text: "Deux.", pause: 0.35 }, { text: "Trois.", pause: 0.35 }],
    }]);
    expect(toasts).toEqual([{ text: "Saved as livre.mp3", isError: false }]);
    expect([card(), audio.busy]).toEqual([null, false]);
  });

  it("shows how far it is, by length and not by number of sentences", async () => {
    const { audio } = setUp(pagesOf([`${"a".repeat(30)}|${"b".repeat(70)}`]));
    let shown = "";
    make = async (_job, progress) => { progress(1); shown = card()!.textContent!; return 0; };
    await audio.run([1], choice, "a");
    expect(shown).toContain("30%");
    expect(shown).toContain("a.mp3");
  });

  it("does nothing when no place is chosen, and tells when there is no text", async () => {
    const nowhere = setUp(pagesOf(["Un."]), null);
    await nowhere.audio.run([1], choice, "a");
    expect([jobs, nowhere.toasts, nowhere.audio.busy]).toEqual([[], [], false]);
    const empty = setUp(pagesOf([""]));
    await empty.audio.run([1], choice, "a");
    expect(jobs).toEqual([]);
    expect(empty.toasts).toEqual([{ text: messages.msg("msgReadAloudNoText"), isError: true }]);
  });

  it("stops without a message, while it reads and while it speaks", async () => {
    const source = pagesOf(["Un.", "Deux."]);
    const { audio, toasts } = setUp(source);
    source.sentencesOn.mockImplementationOnce(async () => { audio.stop(); return [{ text: "Un.", endsParagraph: true }]; });
    await audio.run([1, 2], choice, "a");
    expect(source.sentencesOn).toHaveBeenCalledTimes(1);
    expect(jobs).toEqual([]);
    make = async () => { audio.stop(); throw new CommandError("cancelled", "stopped"); };
    await audio.run([1, 2], choice, "a");
    expect(host.stopAudioExport).toHaveBeenCalledTimes(1);
    expect([toasts, card(), audio.busy]).toEqual([[], null, false]);
  });

  it("makes one file at a time", async () => {
    const { audio, toasts } = setUp(pagesOf(["Un."]));
    let finish = () => {};
    make = () => new Promise((done) => { finish = () => done(0); });
    const first = audio.run([1], choice, "a");
    await vi.waitFor(() => expect(jobs).toHaveLength(1));
    await audio.run([1], choice, "b");
    expect(toasts).toEqual([{ text: messages.msg("msgAudioBusy"), isError: true }]);
    finish();
    await first;
    expect(jobs).toHaveLength(1);
  });

  it("tells what failed and what was left out", async () => {
    const { audio, toasts } = setUp(pagesOf(["Un."]));
    make = async () => 3;
    await audio.run([1], choice, "a");
    make = async () => { throw new CommandError("other", "no room"); };
    await audio.run([1], choice, "a");
    expect(toasts.map((t) => t.text)).toEqual(["Saved as a.mp3. 3 sentence(s) could not be read.", expect.stringContaining("no room")]);
    expect([card(), audio.busy]).toEqual([null, false]);
  });

  it("plays about thirty seconds of the chosen pages in the chosen voice, after the other reading stops", async () => {
    const source = pagesOf(Array.from({ length: 50 }, () => "x".repeat(400)));
    const { audio, quiet } = setUp(source);
    const states: ReadingState[] = [];
    await audio.listen([7, 8, 9, 10], choice, (state) => states.push(state));
    expect(source.sentencesOn.mock.calls.flat()).toEqual([7, 8, 9]);
    expect(quiet).toHaveBeenCalledBefore(vi.mocked(host.startVoice));
    expect(host.say).toHaveBeenCalledWith(expect.objectContaining({ language: "fr", voice: "alex" }));
    expect(states.at(-1)).toBe("playing");
    audio.silence();
    expect(states.at(-1)).toBe("stopped");
    expect(localStorage.getItem("ezreader.readAloud.speed")).toBeNull();
  });
});
