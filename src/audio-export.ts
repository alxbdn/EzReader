import { AudioCard } from "./audio-card";
import type { Backend, Feedback } from "./backend";
import { errorCode } from "./errors";
import { fileNameOf } from "./file-paths";
import type { Messages } from "./messages";
import { pauseAfter, ReadAloud, type ReadingState, type Sentence, type SpeechSource } from "./read-aloud";
import { documentLanguage, type Guess } from "./reading-language";
import { appReadingLanguage, type VoiceChoice } from "./reading-voices";
import type { AudioHost, VoiceHost } from "./speaker";
import { durationText, lettersIn, makingSeconds, rememberPace } from "./spoken-length";
import type { AudioOutput } from "./voice-player";

export interface SpokenPages {
  declaredLanguage(): Promise<string | null>;
  printedText(page: number): Promise<string | null>;
  sentencesOn(page: number): Promise<Sentence[]>;
}

export interface Survey {
  language: Guess;
  letters: number | null;
}

export interface AudioSource {
  readonly busy: boolean;
  survey(pages: number[]): Promise<Survey>;
  listen(pages: number[], choice: VoiceChoice, changed: (state: ReadingState) => void): Promise<void>;
  silence(): void;
}

export interface SpokenDocument {
  readonly onScreen: SpokenPages;
  read<T>(use: (pages: SpokenPages) => Promise<T>): Promise<T>;
  quiet(): Promise<void>;
}

export interface AudioExportDeps {
  document(): SpokenDocument | null;
  language(): string;
  host: VoiceHost & AudioHost;
  backend: Pick<Backend, "saveAsDialog">;
  messages: Messages;
  ui: Feedback;
  openOutput?: () => AudioOutput;
}

const PAGES_IN_SURVEY = 24;
const SAMPLE_SECONDS = 30;
const SECONDS_BEFORE_ESTIMATE = 3;

export function spread(pages: readonly number[], most: number): number[] {
  if (pages.length <= most) return [...pages];
  return Array.from({ length: most }, (_, i) => pages[Math.floor((i * pages.length) / most)]!);
}

export async function survey(source: SpokenPages, pages: readonly number[]): Promise<Survey> {
  const declared = await source.declaredLanguage();
  const texts: string[] = [];
  for (const page of spread(pages, PAGES_IN_SURVEY)) {
    const text = await source.printedText(page);
    if (text !== null) texts.push(text);
  }
  if (texts.length > 0) {
    const letters = texts.reduce((sum, text) => sum + text.length, 0);
    return { language: documentLanguage(declared, texts.join(" ")), letters: Math.round((letters / texts.length) * pages.length) };
  }
  const first = pages[0] === undefined ? [] : await source.sentencesOn(pages[0]);
  return { language: documentLanguage(declared, first.map((sentence) => sentence.text).join(" ")), letters: null };
}

class Sample implements SpeechSource {
  constructor(private readonly sentences: readonly Sentence[]) {}
  async declaredLanguage(): Promise<null> { return null; }
  async sample(): Promise<string> { return ""; }
  async visible(): Promise<Sentence | null> { return this.sentences[0] ?? null; }
  async next(sentence: Sentence): Promise<Sentence | null> { return this.sentences[this.sentences.indexOf(sentence) + 1] ?? null; }
  async previous(): Promise<null> { return null; }
  show(): void {}
  showWord(): void {}
}

async function firstSentences(source: SpokenPages, pages: readonly number[], letters: number): Promise<Sentence[]> {
  const found: Sentence[] = [];
  let length = 0;
  for (const page of pages) {
    for (const sentence of await source.sentencesOn(page)) {
      found.push(sentence);
      length += sentence.text.length;
      if (length >= letters) return found;
    }
  }
  return found;
}

export class AudioExport implements AudioSource {
  private readonly reading: ReadAloud;
  private stopJob: (() => void) | null = null;
  private collecting = false;
  private listener: (state: ReadingState) => void = () => {};
  private asked = 0;

  constructor(private readonly d: AudioExportDeps) {
    this.reading = new ReadAloud(
      d.host,
      { changed: () => this.listener(this.reading.state), failed: () => d.ui.notify(d.messages.msg("msgReadAloudFailed"), true) },
      appReadingLanguage,
      d.openOutput,
    );
  }

  get busy(): boolean { return this.stopJob !== null; }

  get needsDocument(): boolean { return this.collecting; }

  async survey(pages: number[]): Promise<Survey> {
    const source = this.d.document()?.onScreen;
    return source ? survey(source, pages) : { language: null, letters: null };
  }

  async listen(pages: number[], choice: VoiceChoice, changed: (state: ReadingState) => void): Promise<void> {
    this.silence();
    const asked = ++this.asked;
    const document = this.d.document();
    if (!document) return;
    this.listener = changed;
    changed("starting");
    const sentences = await firstSentences(document.onScreen, pages, lettersIn(SAMPLE_SECONDS, choice.language, choice.speed)).catch(() => []);
    await document.quiet();
    if (asked !== this.asked) return;
    const outcome = await this.reading.startWith(choice, new Sample(sentences));
    if (outcome === "no-text") this.d.ui.notify(this.d.messages.msg("msgReadAloudNoText"));
    else if (outcome === "failed") this.d.ui.notify(this.d.messages.msg("msgReadAloudFailed"), true);
  }

  silence(): void {
    this.asked++;
    this.reading.stop();
    this.listener("stopped");
    this.listener = () => {};
  }

  async run(pages: readonly number[], choice: VoiceChoice, stem: string): Promise<void> {
    const { msg, errText } = this.d.messages;
    const { ui, backend, host } = this.d;
    if (this.busy) return ui.notify(msg("msgAudioBusy"), true);
    const document = this.d.document();
    if (!document) return;
    let stopped = false;
    this.stopJob = () => { stopped = true; };
    let card: AudioCard | null = null;
    try {
      const out = await backend.saveAsDialog(`${stem}.mp3`, "mp3");
      if (!out) return;
      const name = fileNameOf(out);
      card = new AudioCard(name, this.d.language, () => this.stop());
      this.collecting = true;
      const sentences = await this.gather(document, pages, card, () => stopped).finally(() => { this.collecting = false; });
      if (stopped) return;
      if (sentences.length === 0) return ui.notify(msg("msgReadAloudNoText"), true);
      this.stopJob = () => {
        stopped = true;
        void host.stopAudioExport().catch(() => {});
      };
      const skipped = await this.make(sentences, choice, out, card);
      ui.notify(skipped ? msg("msgAudioSkipped", { name, n: skipped }) : msg("msgConverted", { name }), skipped > 0);
    } catch (err) {
      if (!stopped && errorCode(err) !== "cancelled") ui.notify(msg("msgExportFailed", { err: errText(err) }), true);
    } finally {
      card?.remove();
      this.stopJob = null;
    }
  }

  stop(): void {
    this.stopJob?.();
  }

  private gather(document: SpokenDocument, pages: readonly number[], card: AudioCard, stopped: () => boolean): Promise<Sentence[]> {
    return document.read(async (source) => {
      const found: Sentence[] = [];
      for (const [i, page] of pages.entries()) {
        if (stopped()) break;
        found.push(...await source.sentencesOn(page));
        card.reading((i + 1) / pages.length);
      }
      return found;
    });
  }

  private async make(sentences: readonly Sentence[], choice: VoiceChoice, out: string, card: AudioCard): Promise<number> {
    let letters = 0;
    const lettersThrough = [0, ...sentences.map((sentence) => (letters += sentence.text.length))];
    const started = performance.now();
    const seconds = () => (performance.now() - started) / 1000;
    const expected = makingSeconds(letters, choice.language);
    const show = (done: number) => {
      const share = (lettersThrough[done] ?? 0) / letters;
      const left = seconds() > SECONDS_BEFORE_ESTIMATE && share > 0 ? (seconds() / share) * (1 - share) : expected * (1 - share);
      card.making(share, durationText(left));
    };
    show(0);
    const job = { ...choice, sentences: sentences.map((sentence) => ({ text: sentence.text, pause: pauseAfter(sentence) })) };
    const skipped = await this.d.host.exportAudio(job, out, show);
    if (seconds() > SECONDS_BEFORE_ESTIMATE) rememberPace(letters, choice.language, seconds());
    return skipped;
  }
}
