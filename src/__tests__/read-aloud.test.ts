import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadAloud, type Sentence, type SpeechSource } from "../read-aloud";
import { savedVoice } from "../reading-voices";
import { readSound, type SpokenRequest, type VoiceHost, type VoiceMessage } from "../speaker";
import { SAMPLE_RATE } from "../time-stretch";
import type { AudioOutput } from "../voice-player";

const FRENCH = "Il était une fois une petite fille qui vivait dans un village avec sa mère et sa grand-mère.";

class FakeOutput implements AudioOutput {
  now = 0;
  paused = false;
  closed = false;
  play() {}
  silence() {}
  pause() { this.paused = true; }
  resume() { this.paused = false; }
  close() { this.closed = true; }
}

class FakeHost implements VoiceHost {
  said: SpokenRequest[] = [];
  cancelled: number[] = [];
  stopped = 0;
  answers = true;
  startFails = false;
  send: (message: VoiceMessage) => void = () => {};

  async readAloudAvailable() { return true; }
  async startVoice(onMessage: (message: VoiceMessage) => void) {
    if (this.startFails) throw new Error("no helper");
    this.send = onMessage;
  }
  async say(request: SpokenRequest) {
    this.said.push(request);
    if (!this.answers) return;
    this.send(sound(request.id, 1));
    this.send({ type: "done", id: request.id });
  }
  async cancelSpeech(through: number) { this.cancelled.push(through); }
  async stopVoice() { this.stopped++; }
}

function sound(id: number, seconds: number): ArrayBuffer {
  const buffer = new ArrayBuffer(4 + seconds * SAMPLE_RATE * 2);
  new DataView(buffer).setUint32(0, id, true);
  new Int16Array(buffer, 4).fill(16_384);
  return buffer;
}

class FakeSource implements SpeechSource {
  shown: (string | null)[] = [];
  words: string[] = [];
  readonly sentences: Sentence[];
  constructor(texts: string[], private readonly declared: string | null = "fr", private readonly text = FRENCH, private readonly start = 0) {
    this.sentences = texts.map((t) => ({ text: t, endsParagraph: false }));
  }
  async declaredLanguage() { return this.declared; }
  async sample() { return this.text; }
  async visible() { return this.sentences[this.start] ?? null; }
  async next(s: Sentence) { return this.sentences[this.sentences.indexOf(s) + 1] ?? null; }
  async previous(s: Sentence) { return this.sentences[this.sentences.indexOf(s) - 1] ?? null; }
  show(s: Sentence | null) { this.shown.push(s?.text ?? null); }
  showWord(s: Sentence, word: number) { this.words.push(s.text.split(" ")[word]!); }
}

describe("readSound", () => {
  it("reads the sentence number and the samples", () => {
    const { id, samples } = readSound(sound(70_000, 1));
    expect(id).toBe(70_000);
    expect(samples).toHaveLength(SAMPLE_RATE);
    expect(samples[0]).toBe(0.5);
  });
});

describe("ReadAloud", () => {
  let host: FakeHost;
  let output: FakeOutput;
  let failed: string[];
  let reading: ReadAloud;

  const listen = async (seconds: number) => {
    for (let t = 0; t < seconds; t += 0.04) {
      output.now += 0.04;
      await vi.advanceTimersByTimeAsync(40);
    }
  };

  beforeEach(() => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v) });
    vi.stubGlobal("document", { hidden: false });
    vi.useFakeTimers();
    host = new FakeHost();
    output = new FakeOutput();
    failed = [];
    reading = new ReadAloud(host, { changed: () => {}, failed: (m) => failed.push(m) }, () => "en", () => output);
  });
  afterEach(() => {
    reading.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("reads the document to the end, shows each sentence and stops", async () => {
    const source = new FakeSource(["Un.", "Deux.", "Trois."]);
    expect(await reading.start(source)).toBe("started");
    await listen(4);
    expect(host.said.map((r) => r.text)).toEqual(["Un.", "Deux.", "Trois."]);
    expect(host.said[0]).toMatchObject({ language: "fr", voice: "victoire" });
    expect(source.shown).toEqual(["Un.", "Deux.", "Trois.", null]);
    expect(reading.state).toBe("stopped");
    expect(host.stopped).toBe(1);
    expect(output.closed).toBe(true);
  });

  it("names a block of code in the language of the voice", async () => {
    const source = new FakeSource(["Un.", "", "Deux."]);
    source.sentences.splice(1, 1, { text: "", endsParagraph: true, code: true });
    await reading.start(source);
    await listen(0.04);
    reading.setVoice("en", "violet");
    await listen(4);
    expect(host.said.map((r) => `${r.language} ${r.text}`)).toEqual(["fr Un.", "fr Bloc de code.", "fr Deux.", "en Un.", "en Block of code.", "en Deux."]);
  });

  it("follows the voice word by word", async () => {
    const source = new FakeSource(["Un petit mot.", "Deux autres mots."]);
    await reading.start(source);
    await listen(3);
    expect(source.words).toEqual(["Un", "petit", "mot.", "Deux", "autres", "mots."]);
  });

  it("follows the words that the voice says, not the words as they are written", async () => {
    host.answers = false;
    const source = new FakeSource(["En 1789 il lit."]);
    await reading.start(source);
    host.send({ type: "words", id: 1, ends: [3, 40, 43, 47] });
    host.send(sound(1, 5));
    host.send({ type: "done", id: 1 });
    await listen(3.5);
    expect(source.words).toEqual(["En", "1789"]);
    await listen(1.4);
    expect(source.words).toEqual(["En", "1789", "il", "lit."]);
  });

  it("marks the word again after a pause and a jump", async () => {
    const source = new FakeSource(["Un.", "Deux."]);
    await reading.start(source);
    await listen(0.2);
    reading.pause();
    reading.resume();
    await listen(0.2);
    await reading.step(1);
    await listen(0.2);
    expect(source.words).toEqual(["Un.", "Un.", "Deux."]);
  });

  it("starts at the visible sentence", async () => {
    await reading.start(new FakeSource(["Un.", "Deux.", "Trois."], "fr", FRENCH, 1));
    expect(host.said[0]!.text).toBe("Deux.");
  });

  it("prepares only two sentences ahead", async () => {
    await reading.start(new FakeSource(Array.from({ length: 50 }, (_, i) => `Phrase ${i}.`)));
    await vi.advanceTimersByTimeAsync(0);
    expect(host.said).toHaveLength(3);
  });

  it("jumps to the next and the previous sentence and drops what was prepared", async () => {
    const source = new FakeSource(["Un.", "Deux.", "Trois.", "Quatre."]);
    await reading.start(source);
    await listen(0.3);
    await reading.step(1);
    expect(source.shown.at(-1)).toBe("Deux.");
    expect(host.cancelled).toEqual([3]);
    await reading.step(-1);
    expect(source.shown.at(-1)).toBe("Un.");
    await reading.step(-1);
    expect(source.shown.at(-1)).toBe("Un.");
  });

  it("holds its place while paused and keeps the pause on a jump", async () => {
    const source = new FakeSource(["Un.", "Deux.", "Trois."]);
    await reading.start(source);
    await listen(0.3);
    reading.toggle();
    expect(output.paused).toBe(true);
    await listen(3);
    expect(source.shown).toEqual(["Un."]);
    await reading.step(1);
    expect(reading.state).toBe("paused");
    reading.toggle();
    expect(output.paused).toBe(false);
    await listen(3);
    expect(source.shown.at(-1)).toBeNull();
  });

  it("reads from a chosen sentence, also from a pause", async () => {
    const source = new FakeSource(["Un.", "Deux.", "Trois."]);
    await reading.start(source);
    reading.pause();
    reading.readFrom(source.sentences[2]!);
    expect(reading.state).toBe("playing");
    expect(source.shown.at(-1)).toBe("Trois.");
  });

  it("says the sentence again with the voice of the new language", async () => {
    await reading.start(new FakeSource(["Un.", "Deux."]));
    reading.setVoice("en", "violet");
    expect(host.said.filter((r) => r.text === "Un.").at(-1)).toMatchObject({ voice: "violet", language: "en" });
    reading.setVoice("fr", "victoire");
    expect(host.said.filter((r) => r.text === "Un.").at(-1)).toMatchObject({ voice: "victoire", language: "fr" });
  });

  it("remembers the voice of each language for the next reading", async () => {
    await reading.start(new FakeSource(["Un."]));
    reading.setVoice("en", "oliver");
    reading.setVoice("fr", "arthur");
    reading.stop();
    await reading.start(new FakeSource(["One."], "en", "One."));
    expect(host.said.at(-1)).toMatchObject({ language: "en", voice: "oliver" });
    await reading.start(new FakeSource(["Un."]));
    expect(host.said.at(-1)).toMatchObject({ language: "fr", voice: "arthur" });
  });

  it("reads with the first voice when the saved one is unknown", async () => {
    localStorage.setItem("ezreader.readAloud.voice.fr", "charles");
    await reading.start(new FakeSource(["Un."]));
    expect(host.said.at(-1)).toMatchObject({ language: "fr", voice: "victoire" });
  });

  it.each([
    ["fr", "alex", "arthur"], ["fr", "loic", "arthur"], ["fr", "amelie", "victoire"], ["fr", "orlane", "victoire"],
    ["en", "ashley", "violet"], ["en", "brad", "oliver"], ["es", "carmen", "maria"], ["pt", "maria", "cristina"],
  ] as const)(
    "a person who chose the %s voice %s hears %s", (language, old, now) => {
      localStorage.setItem(`ezreader.readAloud.voice.${language}`, old);
      expect(savedVoice(language)).toBe(now);
    });

  it("goes faster at once and remembers the speed", async () => {
    const source = new FakeSource(["Un.", "Deux.", "Trois."]);
    await reading.start(source);
    reading.setSpeed(2);
    await listen(2.2);
    expect(reading.state).toBe("stopped");
    expect(new ReadAloud(host, { changed() {}, failed() {} }, () => "en", () => output).speed).toBe(2);
  });

  it("says why it does not start", async () => {
    expect(await reading.start(new FakeSource([]))).toBe("no-text");
    expect(await reading.start(new FakeSource(["Ett."], "sv", "Ett."))).toBe("unsupported-language");
    host.startFails = true;
    expect(await reading.start(new FakeSource(["Un."]))).toBe("failed");
    expect(reading.state).toBe("stopped");
  });

  it("uses the language of the app when the document gives no hint", async () => {
    await reading.start(new FakeSource(["OK."], null, "OK."));
    expect(host.said[0]!.language).toBe("en");
  });

  it("forgets a start that was stopped meanwhile", async () => {
    const start = reading.start(new FakeSource(["Un."]));
    reading.stop();
    expect(await start).toBe("superseded");
    expect(host.said).toEqual([]);
  });

  it("skips one bad sentence and gives up after three", async () => {
    host.answers = false;
    await reading.start(new FakeSource(["Un.", "Deux.", "Trois.", "Quatre."]));
    await vi.advanceTimersByTimeAsync(0);
    host.send({ type: "error", id: 1, message: "bad" });
    expect(failed).toEqual([]);
    host.send({ type: "error", id: 2, message: "bad" });
    host.send({ type: "error", id: 3, message: "worse" });
    expect(failed).toEqual(["worse"]);
    expect(reading.state).toBe("stopped");
  });

  it("stops and says so when the voice program ends", async () => {
    await reading.start(new FakeSource(["Un.", "Deux."]));
    host.send({ type: "closed", failed: true });
    expect(failed).toHaveLength(1);
    expect(reading.state).toBe("stopped");
  });

  it("stops without a word when another window starts to read", async () => {
    await reading.start(new FakeSource(["Un.", "Deux."]));
    host.send({ type: "closed", failed: false });
    expect(failed).toEqual([]);
    expect(reading.state).toBe("stopped");
  });

  it("stops a voice program that was still starting", async () => {
    const order: string[] = [];
    let ready = () => {};
    host.startVoice = () => { order.push("start"); return new Promise((resolve) => { ready = resolve; }); };
    host.stopVoice = async () => { order.push("stop"); };
    const start = reading.start(new FakeSource(["Un."]));
    await vi.advanceTimersByTimeAsync(0);
    reading.stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["start"]);
    ready();
    expect(await start).toBe("superseded");
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["start", "stop"]);
  });
});
