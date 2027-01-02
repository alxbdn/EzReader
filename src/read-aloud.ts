import { documentLanguage, type ReadingLanguage } from "./reading-language";
import { CODE_BLOCK, savedSpeed, savedVoice, saveSpeed, saveVoice, type Voice, type VoiceChoice } from "./reading-voices";
import { readSound, type VoiceHost, type VoiceMessage } from "./speaker";
import { type AudioOutput, VoicePlayer, WebAudioOutput } from "./voice-player";
import { WordClock } from "./word-clock";

export interface Sentence {
  readonly text: string;
  readonly endsParagraph: boolean;
  readonly code?: boolean;
}

export interface ReadingPlace {
  readonly page: number;
  readonly pages: number;
  readonly unnumbered?: boolean;
}

export interface SpeechSource {
  declaredLanguage(): Promise<string | null>;
  sample(): Promise<string>;
  visible(): Promise<Sentence | null>;
  next(sentence: Sentence): Promise<Sentence | null>;
  previous(sentence: Sentence): Promise<Sentence | null>;
  show(sentence: Sentence | null, jumped?: boolean): void;
  showWord(sentence: Sentence, word: number): void;
  placeOf?(sentence: Sentence): ReadingPlace;
}

export type ReadingState = "stopped" | "starting" | "playing" | "paused";
export type StartOutcome = "started" | "no-text" | "unsupported-language" | "failed" | "superseded";

export interface ReadAloudEvents {
  changed(): void;
  failed(message: string): void;
  loudness?(level: number): void;
}

interface Queued {
  id: number;
  sentence: Sentence;
  clock: WordClock;
}

const SENTENCES_AHEAD = 2;
const MAX_ERRORS_IN_A_ROW = 3;
const WORD_LEAD_SECONDS = 0.06;

export const pauseAfter = (sentence: Sentence): number => (sentence.endsParagraph ? 0.35 : 0.05);

export class ReadAloud {
  private source: SpeechSource | null = null;
  private player: VoicePlayer | null = null;
  private queue: Queued[] = [];
  private current: Sentence | null = null;
  private word = -1;
  private jump = 0;
  private session = 0;
  private helper: Promise<void> = Promise.resolve();
  private lastId = 0;
  private errors = 0;
  private filling = false;
  private ended = false;
  private _state: ReadingState = "stopped";
  private _language: ReadingLanguage;
  private _voice: Voice;
  private _speed = savedSpeed();

  constructor(
    private readonly host: VoiceHost,
    private readonly events: ReadAloudEvents,
    private readonly fallbackLanguage: () => ReadingLanguage,
    private readonly openOutput: () => AudioOutput = () => new WebAudioOutput(),
  ) {
    this._language = fallbackLanguage();
    this._voice = savedVoice(this._language);
  }

  get state(): ReadingState { return this._state; }
  get active(): boolean { return this._state !== "stopped"; }
  get language(): ReadingLanguage { return this._language; }
  get voice(): Voice { return this._voice; }
  get speed(): number { return this._speed; }
  get place(): ReadingPlace | null { return (this.current && this.source?.placeOf?.(this.current)) ?? null; }
  get atRest(): Promise<void> { return this.helper; }

  startWith(choice: VoiceChoice, source: SpeechSource): Promise<StartOutcome> {
    this._speed = choice.speed;
    return this.start(source, choice.language, choice.voice);
  }

  async start(source: SpeechSource, wanted: ReadingLanguage | null = null, voice: Voice | null = null): Promise<StartOutcome> {
    this.stop();
    const session = ++this.session;
    this.source = source;
    this.setState("starting");
    const superseded = () => session !== this.session;
    try {
      const first = await source.visible();
      const language = first && (wanted ?? documentLanguage(await source.declaredLanguage(), await source.sample()));
      if (superseded()) return "superseded";
      if (!first) return this.giveUp("no-text");
      if (language === "other") return this.giveUp("unsupported-language");
      this._language = language ?? this.fallbackLanguage();
      this._voice = voice ?? savedVoice(this._language);
      this.player = this.openPlayer();
      await this.inTurn(() => superseded() ? Promise.resolve() : this.host.startVoice((message) => { if (!superseded()) this.receive(message); }));
      if (superseded()) return "superseded";
      this.setState("playing");
      this.playFrom(first);
      return "started";
    } catch {
      return superseded() ? "superseded" : this.giveUp("failed");
    }
  }

  stop(): void {
    if (!this.active) return;
    this.session++;
    this.jump++;
    this.queue = [];
    this.current = null;
    this.word = -1;
    this.errors = 0;
    this.player?.close();
    this.player = null;
    this.source?.show(null);
    this.source = null;
    void this.inTurn(() => this.host.stopVoice()).catch(() => {});
    this.setState("stopped");
  }

  toggle(): void {
    if (this._state === "playing") this.pause();
    else if (this._state === "paused") this.resume();
  }

  pause(): void {
    if (this._state !== "playing") return;
    this.player?.setPaused(true);
    this.setState("paused");
  }

  resume(): void {
    if (this._state !== "paused") return;
    this.player?.setPaused(false);
    this.word = -1;
    if (this.current) this.source?.show(this.current, true);
    this.setState("playing");
  }

  async step(direction: 1 | -1): Promise<void> {
    const { source, current, jump } = this;
    if (!source || !current) return;
    const to = await (direction === 1 ? source.next(current) : source.previous(current)).catch(() => null);
    if (jump === this.jump && to) this.playFrom(to);
  }

  readFrom(sentence: Sentence): void {
    if (this._state !== "playing" && this._state !== "paused") return;
    this.resume();
    this.playFrom(sentence);
  }

  setSpeed(speed: number): void {
    this._speed = speed;
    saveSpeed(speed);
    if (this.player) this.player.speed = speed;
    this.events.changed();
  }

  useFallbackLanguage(): void {
    if (this.active) return;
    this._language = this.fallbackLanguage();
    this._voice = savedVoice(this._language);
  }

  setVoice(language: ReadingLanguage, voice: Voice): void {
    this._language = language;
    this._voice = voice;
    saveVoice(language, voice);
    if (this.current) this.playFrom(this.current);
    else this.events.changed();
  }

  private inTurn(change: () => Promise<void>): Promise<void> {
    const done = this.helper.then(change);
    this.helper = done.catch(() => {});
    return done;
  }

  private openPlayer(): VoicePlayer {
    const player = new VoicePlayer(this.openOutput(), {
      started: (id) => this.sentenceStarted(id),
      finished: (id) => this.sentenceFinished(id),
      reached: (id, seconds) => this.reached(id, seconds),
      loudness: (level) => this.events.loudness?.(level),
    });
    player.speed = this._speed;
    return player;
  }

  private giveUp(outcome: StartOutcome): StartOutcome {
    this.stop();
    return outcome;
  }

  private setState(state: ReadingState): void {
    this._state = state;
    this.events.changed();
  }

  private playFrom(sentence: Sentence): void {
    this.jump++;
    this.queue = [];
    this.ended = false;
    this.filling = false;
    this.player?.clear();
    if (this.lastId > 0) void this.host.cancelSpeech(this.lastId).catch(() => {});
    this.current = sentence;
    this.word = -1;
    this.source?.show(sentence, true);
    this.enqueue(sentence);
    this.events.changed();
    void this.fill();
  }

  private enqueue(sentence: Sentence): void {
    const id = ++this.lastId;
    const text = sentence.code ? CODE_BLOCK[this._language] : sentence.text;
    this.queue.push({ id, sentence, clock: new WordClock(text) });
    this.player?.expect(id, pauseAfter(sentence));
    this.host
      .say({ id, language: this._language, voice: this._voice, text })
      .catch((error: unknown) => this.receive({ type: "error", id, message: String(error) }));
  }

  private async fill(): Promise<void> {
    if (this.filling) return;
    this.filling = true;
    const { jump, source } = this;
    while (source && !this.ended && this.queue.length <= SENTENCES_AHEAD) {
      const last = this.queue[this.queue.length - 1]?.sentence ?? this.current;
      const next = last ? await source.next(last).catch(() => null) : null;
      if (jump !== this.jump) return;
      if (next) this.enqueue(next);
      else this.ended = true;
    }
    this.filling = false;
    this.stopAtTheEnd();
  }

  private stopAtTheEnd(): void {
    if (this.ended && this.queue.length === 0) this.stop();
  }

  private sentenceStarted(id: number): void {
    const sentence = this.queue.find((item) => item.id === id)?.sentence;
    if (!sentence || sentence === this.current) return;
    this.current = sentence;
    this.word = -1;
    this.source?.show(sentence);
    this.events.changed();
  }

  private reached(id: number, seconds: number): void {
    const item = this.queue.find((queued) => queued.id === id);
    if (!item || item.sentence !== this.current) return;
    const word = item.clock.wordAt(seconds + WORD_LEAD_SECONDS);
    if (word < 0 || word === this.word) return;
    this.word = word;
    this.source?.showWord(item.sentence, word);
  }

  private clockOf(id: number): WordClock | undefined {
    return this.queue.find((item) => item.id === id)?.clock;
  }

  private sentenceFinished(id: number): void {
    this.queue = this.queue.filter((item) => item.id !== id);
    if (this.ended) this.stopAtTheEnd();
    else void this.fill();
  }

  private receive(message: VoiceMessage): void {
    if (message instanceof ArrayBuffer) {
      const { id, samples } = readSound(message);
      this.player?.push(id, samples);
      this.clockOf(id)?.push(samples);
    } else if (message.type === "words") {
      this.clockOf(message.id)?.setEnds(message.ends);
    } else if (message.type === "done") {
      this.errors = 0;
      this.clockOf(message.id)?.end();
      this.player?.complete(message.id);
    } else if (message.type === "closed") {
      if (message.failed) this.fail("");
      else this.stop();
    } else if (this.queue.some((item) => item.id === message.id)) {
      this.player?.complete(message.id);
      if (++this.errors >= MAX_ERRORS_IN_A_ROW) this.fail(message.message);
    }
  }

  private fail(message: string): void {
    this.stop();
    this.events.failed(message);
  }
}
