import type { AudioSource, Survey } from "./audio-export";
import { ICON_PLAY, ICON_STOP } from "./icons";
import type { LanguagePicker } from "./language-picker";
import type { ReadingState } from "./read-aloud";
import type { ReadingLanguage } from "./reading-language";
import { readingChoice, readingLanguagePicker } from "./reading-language-picker";
import {
  appReadingLanguage, savedVoice, saveVoice, SPEEDS, speedText, type Voice, type VoiceChoice, VOICE_NAMES, VOICES,
} from "./reading-voices";

const SURVEY_DELAY = 250;

export interface AudioFields {
  language: HTMLElement;
  languageLabel: HTMLElement;
  voices: HTMLElement;
  speed: HTMLInputElement;
  speedValue: HTMLElement;
  listen: HTMLButtonElement;
}

export class AudioOptions {
  letters: number | null = null;
  state: ReadingState = "stopped";
  private source: AudioSource | null = null;
  private language: ReadingLanguage | null = null;
  private voice: Voice | null = null;
  private speed = 1;
  private picked = false;
  private pages: number[] = [];
  private asked = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  readonly picker: LanguagePicker<ReadingLanguage>;

  constructor(private readonly fields: AudioFields, private readonly changed: () => void) {
    const { language, speed, listen } = fields;
    speed.type = "range";
    speed.min = "0";
    speed.max = String(SPEEDS.length - 1);
    this.picker = readingLanguagePicker(() => language.closest<HTMLElement>(".modal-box")!, (picked) => {
      this.picked = true;
      this.speak(picked);
      this.replay();
    });
    language.append(this.picker.el);
    speed.addEventListener("input", () => {
      this.speed = SPEEDS[Number(speed.value)] ?? 1;
      this.changed();
    });
    speed.addEventListener("change", () => this.replay());
    listen.addEventListener("click", () => this.state === "stopped" ? this.listen() : this.source?.silence());
  }

  get available(): boolean { return this.source !== null; }
  get busy(): boolean { return this.source?.busy ?? false; }

  get choice(): VoiceChoice | null {
    return this.language && this.voice && { language: this.language, voice: this.voice, speed: this.speed };
  }

  open(source: AudioSource | null): void {
    this.source = source;
    this.pages = [];
    this.letters = null;
    this.picked = false;
    this.speed = 1;
    this.speak(appReadingLanguage());
  }

  close(): void {
    this.picker.close();
    clearTimeout(this.timer);
    this.asked++;
    this.source?.silence();
  }

  look(pages: number[]): void {
    if (!this.source || pages.join() === this.pages.join()) return;
    const first = this.pages.length === 0;
    this.pages = pages;
    this.letters = null;
    this.source.silence();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.survey(), first ? 0 : SURVEY_DELAY);
  }

  render(): void {
    const { languageLabel, voices, speed, speedValue, listen } = this.fields;
    this.picker.show(this.language && readingChoice(this.language), languageLabel.textContent ?? "", false);
    const names = this.language ? VOICES[this.language] : [];
    if (names.join() !== voices.dataset["names"]) {
      voices.dataset["names"] = names.join();
      voices.replaceChildren(...names.map((voice) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "mode-btn";
        b.value = voice;
        b.textContent = VOICE_NAMES[voice];
        b.setAttribute("role", "radio");
        b.addEventListener("click", () => this.pick(voice));
        return b;
      }));
    }
    for (const b of voices.querySelectorAll("button")) {
      b.classList.toggle("active", b.value === this.voice);
      b.setAttribute("aria-checked", String(b.value === this.voice));
    }
    const at = SPEEDS.findIndex((one) => one === this.speed);
    speed.value = String(at);
    speed.setAttribute("aria-valuetext", speedText(this.speed));
    speedValue.textContent = speedText(this.speed);
    listen.firstElementChild!.innerHTML = this.state === "stopped" ? ICON_PLAY : ICON_STOP;
    listen.setAttribute("aria-busy", String(this.state === "starting"));
    listen.disabled = !this.choice;
  }

  private pick(voice: Voice): void {
    if (!this.language || voice === this.voice) return;
    this.voice = voice;
    saveVoice(this.language, voice);
    this.changed();
    this.replay();
  }

  private speak(language: ReadingLanguage | null): void {
    this.language = language;
    this.voice = language && savedVoice(language);
    this.changed();
  }

  private listen(): void {
    if (!this.choice) return;
    void this.source?.listen(this.pages, this.choice, (state) => {
      this.state = state;
      this.changed();
    });
  }

  private replay(): void {
    if (this.state !== "stopped") this.listen();
  }

  private async survey(): Promise<void> {
    const asked = ++this.asked;
    const found: Survey | null = await this.source!.survey(this.pages).catch(() => null);
    if (asked !== this.asked || !found) return;
    this.letters = found.letters;
    if (!this.picked) this.speak(found.language === "other" ? null : found.language ?? appReadingLanguage());
    else this.changed();
  }
}
