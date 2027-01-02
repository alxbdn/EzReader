import { flagMarkup } from "./flags";
import { Floating } from "./floating";
import type { Translations } from "./i18n";
import {
  ICON_CHEVRON_DOWN, ICON_GRIP, ICON_MINUS, ICON_PAUSE, ICON_PLAY, ICON_PLUS, ICON_READ_ALOUD, ICON_READER_HEAD, ICON_SKIP_BACK, ICON_SKIP_FORWARD,
} from "./icons";
import { ReadAloud, type SpeechSource } from "./read-aloud";
import type { ReadingLanguage } from "./reading-language";
import type { LanguagePicker } from "./language-picker";
import { readingChoice, readingLanguagePicker } from "./reading-language-picker";
import { appReadingLanguage, savedVoice, SPEEDS, speedText, spokenLanguages, type Voice, VOICE_NAMES, VOICES } from "./reading-voices";
import type { VoiceHost } from "./speaker";
import type { AudioOutput } from "./voice-player";

export interface ReadAloudDeps {
  host: VoiceHost;
  notify(text: string, isError?: boolean): void;
  source(): SpeechSource | null;
  title(): string;
  room(): HTMLElement;
  openOutput?: () => AudioOutput;
}

const SPOT_KEY = "ezreader.readAloud.spot";
const FULL_LOUDNESS = 0.16;
const LOUDNESS_FADE = 0.86;
const AWAKE_MS = 2500;

const EN = {
  ttReadAloud: "Read aloud",
  ttReadAloudPrev: "Previous sentence",
  ttReadAloudNext: "Next sentence",
  ttReadAloudPlay: "Play (Space)",
  ttReadAloudPause: "Pause (Space)",
  ttReadAloudSpeed: "Reading speed",
  ttReadAloudSlower: "Slower",
  ttReadAloudFaster: "Faster",
  ttReadAloudOptions: "Language, voice and speed",
  readAloudVoice: "Voice",
  infoLanguage: "Language",
  ttReadAloudStop: "Stop reading (Esc)",
  msgReadAloudNoText: "There is no text to read aloud here.",
  msgReadAloudLanguage: "Read aloud speaks these languages: {languages}.",
  msgReadAloudFailed: "The voice stopped. Start Read aloud again.",
} satisfies Partial<Translations>;

function button(cls: string, icon = ""): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = cls;
  b.innerHTML = icon;
  return b;
}

function label(b: HTMLButtonElement, title: string): void {
  b.title = title;
  b.setAttribute("aria-label", title);
}

function div(cls: string, ...children: Node[]): HTMLElement {
  const el = document.createElement("div");
  el.className = cls;
  el.append(...children);
  return el;
}

function icon(cls: string, svg: string): HTMLElement {
  const el = div(cls);
  el.innerHTML = svg;
  return el;
}

export class ReadAloudPlayer {
  readonly opener = button("icon-btn tb-square read-aloud-opener", ICON_READ_ALOUD);
  readonly el = div("read-aloud-player");
  readonly reading: ReadAloud;
  private readonly title = div("read-aloud-title");
  private readonly now = div("read-aloud-now");
  private readonly back = button("read-aloud-button", ICON_SKIP_BACK);
  private readonly play = button("read-aloud-play", ICON_PAUSE);
  private readonly forward = button("read-aloud-button", ICON_SKIP_FORWARD);
  private readonly more = button("read-aloud-button read-aloud-more", ICON_CHEVRON_DOWN);
  private readonly head = div("read-aloud-head",
    icon("read-aloud-grip", ICON_GRIP), icon("read-aloud-cover", ICON_READER_HEAD), div("read-aloud-meta", this.title, this.now),
    this.back, this.play, this.forward, this.more);
  private readonly bar = div("read-aloud-bar");
  private readonly page = document.createElement("span");
  private readonly percent = document.createElement("span");
  private readonly languageLabel = document.createElement("span");
  private readonly picker: LanguagePicker<ReadingLanguage>;
  private readonly voiceLabel = document.createElement("span");
  private readonly voices = div("read-aloud-voices");
  private readonly speedLabel = document.createElement("span");
  private readonly slower = button("read-aloud-button", ICON_MINUS);
  private readonly speed = document.createElement("output");
  private readonly faster = button("read-aloud-button", ICON_PLUS);
  private readonly speedField = div("read-aloud-speed", this.slower, this.speed, this.faster);
  private readonly options: HTMLElement;
  private readonly place: Floating;
  private t: Translations | null = null;
  private available = false;
  private offered = true;
  private asksLanguage = false;
  private demo = false;
  private foldedBefore = true;
  private wantedLanguage: ReadingLanguage | null = null;
  private wasState = "";
  private pulse = 0;
  private usesKeyboard = false;
  private sleep = 0;

  constructor(private readonly deps: ReadAloudDeps) {
    this.reading = new ReadAloud(
      deps.host,
      {
        changed: () => this.render(),
        failed: () => deps.notify(this.text("msgReadAloudFailed"), true),
        loudness: (level) => this.showLoudness(level),
      },
      appReadingLanguage,
      deps.openOutput,
    );
    this.picker = readingLanguagePicker(deps.room, (language) => {
      if (!this.active) this.wantedLanguage = language;
      this.reading.setVoice(language, savedVoice(language));
    });
    this.voices.setAttribute("role", "radiogroup");
    this.speedField.setAttribute("role", "group");
    this.options = div("read-aloud-options",
      div("read-aloud-progress", this.page, this.percent),
      div("read-aloud-field", this.languageLabel, this.picker.el),
      div("read-aloud-field", this.voiceLabel, this.voices),
      div("read-aloud-field", this.speedLabel, this.speedField));
    this.options.hidden = true;
    this.el.setAttribute("role", "region");
    this.el.append(this.head, div("read-aloud-track", this.bar), this.options);
    this.place = new Floating(this.el, this.head, deps.room, SPOT_KEY);

    this.opener.addEventListener("mousedown", (e) => e.preventDefault());
    this.opener.addEventListener("click", (e) => {
      this.usesKeyboard = e.detail === 0;
      void this.toggle();
    });
    this.back.addEventListener("click", () => void this.reading.step(-1));
    this.forward.addEventListener("click", () => void this.reading.step(1));
    this.play.addEventListener("click", () => this.active ? this.reading.toggle() : void this.start());
    this.more.addEventListener("click", () => this.unfold(this.options.hidden === true));
    this.slower.addEventListener("click", () => this.changeSpeed(-1));
    this.faster.addEventListener("click", () => this.changeSpeed(1));
    this.el.addEventListener("click", (e) => { this.usesKeyboard = e.detail === 0; }, true);
    this.el.addEventListener("mousedown", (e) => e.preventDefault());
    this.el.addEventListener("keydown", (e) => {
      if (/^(?:Arrow|Page|Home$|End$)/.test(e.key)) e.stopPropagation();
    });
    this.render();
  }

  get active(): boolean { return this.reading.active; }

  get holdsFocus(): boolean {
    const at = document.activeElement;
    return at === this.opener || (this.el.contains(at) && at!.matches("button"));
  }

  private get shown(): boolean { return this.active || this.asksLanguage || this.demo; }

  offer(on: boolean): void {
    this.offered = on;
    this.render();
  }

  async detect(): Promise<boolean> {
    this.available = await this.deps.host.readAloudAvailable().catch(() => false);
    this.render();
    return this.available;
  }

  async toggle(): Promise<void> {
    if (this.shown) this.stop();
    else await this.start();
  }

  private async start(): Promise<void> {
    const source = this.deps.source();
    if (!source) return;
    const outcome = await this.reading.start(source, this.wantedLanguage);
    if (outcome === "started") this.asksLanguage = false;
    else if (outcome === "no-text") this.deps.notify(this.text("msgReadAloudNoText"));
    else if (outcome === "failed") this.deps.notify(this.text("msgReadAloudFailed"), true);
    else if (outcome === "unsupported-language") {
      this.deps.notify(this.text("msgReadAloudLanguage").replace("{languages}", spokenLanguages()));
      this.asksLanguage = true;
      this.unfold(true);
    }
  }

  stop(): void {
    this.wantedLanguage = null;
    this.asksLanguage = false;
    this.reading.stop();
    this.render();
  }

  quiet(): Promise<void> {
    this.stop();
    return this.reading.atRest;
  }

  demonstrate(on: boolean, unfolded = false): void {
    if (on === this.demo) return;
    if (on) {
      this.foldedBefore = this.options.hidden === true;
      this.reading.useFallbackLanguage();
    }
    this.demo = on;
    this.options.hidden = on ? !unfolded : this.foldedBefore;
    this.render();
    this.place.keepInCorner(on);
  }

  handleKey(e: KeyboardEvent): boolean {
    if (!this.shown || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === "Escape") {
      if (this.picker.isOpen) this.picker.close();
      else this.stop();
      return true;
    }
    if (e.key !== " " || e.shiftKey || this.holdsFocus) return false;
    if (this.active) this.reading.toggle();
    else void this.start();
    return true;
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.render();
  }

  private unfold(open: boolean): void {
    this.options.hidden = !open;
    this.render();
    this.place.place();
  }

  private changeSpeed(by: 1 | -1): void {
    const next = SPEEDS[this.speedAt + by];
    if (next) this.reading.setSpeed(next);
  }

  private get speedAt(): number { return Math.max(0, SPEEDS.findIndex((one) => one === this.reading.speed)); }

  private showLoudness(level: number): void {
    const pulse = Math.max(Math.min(1, level / FULL_LOUDNESS), this.pulse * LOUDNESS_FADE);
    this.pulse = pulse < 0.01 ? 0 : pulse;
    for (const el of [this.opener, this.el]) el.style.setProperty("--pulse", this.pulse.toFixed(2));
  }

  private text(key: keyof typeof EN): string {
    return this.t?.[key] ?? EN[key];
  }

  private wake(): void {
    clearTimeout(this.sleep);
    this.el.classList.add("awake");
    this.sleep = window.setTimeout(() => this.el.classList.remove("awake"), AWAKE_MS);
  }

  private render(): void {
    const { state, speed, language, voice, active, place } = this.reading;
    const reads = state === "starting" || state === "playing";
    const appears = this.el.hidden && this.shown;
    const held = !this.shown && this.usesKeyboard && this.el.contains(document.activeElement);
    const open = !this.options.hidden;

    this.opener.hidden = !this.available || !this.offered;
    this.opener.classList.toggle("active", this.shown);
    this.opener.classList.toggle("speaking", state === "playing");
    label(this.opener, this.text("ttReadAloud"));
    this.opener.title = this.shown ? this.text("ttReadAloudStop") : `${this.text("ttReadAloud")} (Ctrl+${this.t?.kbdShift ?? "Shift"}+U)`;
    this.opener.setAttribute("aria-pressed", String(this.shown));

    this.el.hidden = !this.shown;
    if (!this.shown) this.picker.close();
    this.el.classList.toggle("open", open);
    this.el.classList.toggle("speaking", state === "playing");
    this.el.classList.toggle("asks", this.asksLanguage);
    this.el.classList.toggle("demo", this.demo);
    this.el.setAttribute("aria-label", this.text("ttReadAloud"));
    this.el.setAttribute("aria-busy", String(state === "starting"));

    this.title.textContent = this.title.title = this.deps.title();
    this.now.innerHTML = flagMarkup(language);
    this.now.append(`${VOICE_NAMES[voice]} · ${speedText(speed)}`);
    label(this.back, this.text("ttReadAloudPrev"));
    label(this.forward, this.text("ttReadAloudNext"));
    label(this.play, this.text(reads ? "ttReadAloudPause" : "ttReadAloudPlay"));
    label(this.more, this.text("ttReadAloudOptions"));
    this.more.setAttribute("aria-expanded", String(open));
    this.play.innerHTML = reads ? ICON_PAUSE : ICON_PLAY;
    this.play.disabled = state === "starting";
    for (const b of [this.back, this.forward]) b.disabled = !this.demo && (!active || state === "starting");

    const share = place ? place.page / Math.max(1, place.pages) : 0;
    this.bar.style.width = `${share * 100}%`;
    this.page.textContent = place && !place.unnumbered ? `${place.page} / ${place.pages}` : "";
    this.percent.textContent = place ? `${Math.round(share * 100)} %` : "";

    this.languageLabel.textContent = this.text("infoLanguage");
    this.picker.show(readingChoice(language), this.text("infoLanguage"), state === "starting");
    this.voiceLabel.textContent = this.text("readAloudVoice");
    this.voices.setAttribute("aria-label", this.text("readAloudVoice"));
    this.showVoices(language, voice, state === "starting");
    this.speedLabel.textContent = this.text("ttReadAloudSpeed");
    this.speedField.setAttribute("aria-label", this.text("ttReadAloudSpeed"));
    this.speed.textContent = speedText(speed);
    label(this.slower, this.text("ttReadAloudSlower"));
    label(this.faster, this.text("ttReadAloudFaster"));
    this.slower.disabled = this.speedAt === 0;
    this.faster.disabled = this.speedAt === SPEEDS.length - 1;

    if (appears) this.place.place();
    if (this.shown && state !== this.wasState) this.wake();
    this.wasState = state;
    if (held) this.opener.focus({ preventScroll: true });
  }

  private showVoices(language: ReadingLanguage, chosen: Voice, disabled: boolean): void {
    const names = VOICES[language];
    if (names.some((voice, i) => (this.voices.children[i] as HTMLElement | undefined)?.dataset["voice"] !== voice)) {
      this.voices.replaceChildren(...names.map((voice) => {
        const b = button("read-aloud-voice");
        b.dataset["voice"] = voice;
        b.textContent = VOICE_NAMES[voice];
        b.setAttribute("role", "radio");
        b.addEventListener("click", () => {
          if (this.reading.voice !== voice) this.reading.setVoice(language, voice);
        });
        return b;
      }));
    }
    for (const b of this.voices.querySelectorAll("button")) {
      b.setAttribute("aria-checked", String(b.dataset["voice"] === chosen));
      b.disabled = disabled;
    }
  }
}
