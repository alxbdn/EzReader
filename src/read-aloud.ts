import { documentLanguage, type ReadingLanguage } from "./reading-language";
import { savedSpeed, savedVoice, saveSpeed, saveVoice, type Voice } from "./reading-voices";
import { readSound, type VoiceHost, type VoiceMessage } from "./speaker";
import { type AudioOutput, VoicePlayer, WebAudioOutput } from "./voice-player";

export interface Sentence {
  readonly text: string;
  readonly endsParagraph: boolean;
}

export interface SpeechSource {
  readonly declaredLanguage: string | null;
  sample(): Promise<string>;
  visible(): Promise<Sentence | null>;
  next(sentence: Sentence): Promise<Sentence | null>;
  previous(sentence: Sentence): Promise<Sentence | null>;
  show(sentence: Sentence | null, jumped?: boolean): void;
}

export type ReadingState = "stopped" | "starting" | "playing" | "paused";
export type StartOutcome = "started" | "no-text" | "unsupported-language" | "failed" | "superseded";

export interface ReadAloudEvents {
  changed(): void;
  failed(message: string): void;
}

interface Queued {
  id: number;
  sentence: Sentence;
}

const SENTENCES_AHEAD = 2;
const SENTENCE_PAUSE = 0.05;
const PARAGRAPH_PAUSE = 0.35;
const MAX_ERRORS_IN_A_ROW = 3;

export class ReadAloud {
  private source: SpeechSource | null = null;
  private player: VoicePlayer | null = null;
  private queue: Queued[] = [];
  private current: Sentence | null = null;
  private jump = 0;
  private session = 0;
  private helper: Promise<void> = Promise.resolve();
  private lastId = 0;
  private errors = 0;
  private filling = false;
  private ended = false;
  private _state: ReadingState = "stopped";
  private _language: ReadingLanguage = "en";
  private _speed = savedSpeed();

  constructor(
    private readonly host: VoiceHost,
    private readonly events: ReadAloudEvents,
    private readonly fallbackLanguage: () => ReadingLanguage,
    private readonly openOutput: () => AudioOutput = () => new WebAudioOutput(),
  ) {}

  get state(): ReadingState { return this._state; }
  get active(): boolean { return this._state !== "stopped"; }
  get language(): ReadingLanguage { return this._language; }
  get voice(): Voice { return savedVoice(this._language); }
  get speed(): number { return this._speed; }

  async start(source: SpeechSource): Promise<StartOutcome> {
    this.stop();
    const session = ++this.session;
    this.source = source;
    this.setState("starting");
    const superseded = () => session !== this.session;
    try {
      const [first, sample] = [await source.visible(), await source.sample()];
      if (superseded()) return "superseded";
      if (!first) return this.giveUp("no-text");
      const language = documentLanguage(source.declaredLanguage, sample);
      if (language === "other") return this.giveUp("unsupported-language");
      this._language = language ?? this.fallbackLanguage();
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

  setVoice(voice: Voice): void {
    saveVoice(this._language, voice);
    this.restartSentence();
  }

  setLanguage(language: ReadingLanguage): void {
    this._language = language;
    this.restartSentence();
  }

  private inTurn(change: () => Promise<void>): Promise<void> {
    const done = this.helper.then(change);
    this.helper = done.catch(() => {});
    return done;
  }

  private restartSentence(): void {
    if (this.current) this.playFrom(this.current);
    this.events.changed();
  }

  private openPlayer(): VoicePlayer {
    const player = new VoicePlayer(this.openOutput(), {
      started: (id) => this.sentenceStarted(id),
      finished: (id) => this.sentenceFinished(id),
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
    this.source?.show(sentence, true);
    this.enqueue(sentence);
    void this.fill();
  }

  private enqueue(sentence: Sentence): void {
    const id = ++this.lastId;
    this.queue.push({ id, sentence });
    this.player?.expect(id, sentence.endsParagraph ? PARAGRAPH_PAUSE : SENTENCE_PAUSE);
    this.host
      .say({ id, language: this._language, voice: this.voice, text: sentence.text })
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
    this.source?.show(sentence);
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
    } else if (message.type === "done") {
      this.errors = 0;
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
