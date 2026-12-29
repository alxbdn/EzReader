import type { Translations } from "./i18n";
import {
  ICON_CHEVRON_DOWN, ICON_CHEVRON_LEFT, ICON_CHEVRON_RIGHT, ICON_CLOSE, ICON_PANEL_RIGHT, ICON_PAUSE, ICON_PLAY, ICON_READ_ALOUD,
} from "./icons";
import { ReadAloud, type SpeechSource } from "./read-aloud";
import { READING_LANGUAGES, type ReadingLanguage } from "./reading-language";
import { appReadingLanguage, savedVoice, SPEEDS, type Voice, VOICE_NAMES, VOICES } from "./reading-voices";
import type { VoiceHost } from "./speaker";
import type { AudioOutput } from "./voice-player";

export interface ReadAloudDeps {
  host: VoiceHost;
  notify(text: string, isError?: boolean): void;
  source(): SpeechSource | null;
  openOutput?: () => AudioOutput;
}

const COLLAPSED_KEY = "ezreader.readAloud.collapsed";

const EN = {
  ttReadAloud: "Read aloud",
  ttReadAloudPrev: "Previous sentence",
  ttReadAloudNext: "Next sentence",
  ttReadAloudPlay: "Play (Space)",
  ttReadAloudPause: "Pause (Space)",
  ttReadAloudSpeed: "Reading speed",
  readAloudVoice: "Voice",
  infoLanguage: "Language",
  ttStudioHide: "Hide the panel",
  ttStudioShow: "Show the panel",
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

const locale = (): string => document.documentElement.lang || "en";
const capital = (name: string): string => name.charAt(0).toLocaleUpperCase() + name.slice(1);
const speedText = (speed: number): string => `${new Intl.NumberFormat(locale()).format(speed)}×`;

function languageNames(): Map<ReadingLanguage, string> {
  const names = new Intl.DisplayNames([locale()], { type: "language" });
  return new Map(READING_LANGUAGES.map((code): [ReadingLanguage, string] => [code, names.of(code) ?? code])
    .sort(([, a], [, b]) => a.localeCompare(b, locale())));
}

function spokenLanguages(): string {
  return new Intl.ListFormat(locale(), { type: "conjunction" }).format(languageNames().values());
}

export class ReadAloudPanel {
  readonly toggleButton = button("icon-btn", ICON_READ_ALOUD);
  readonly el = document.createElement("aside");
  readonly reading: ReadAloud;
  private readonly title = document.createElement("span");
  private readonly collapse = button("icon-btn studio-collapse", ICON_PANEL_RIGHT);
  private readonly expand = button("icon-btn studio-expand", ICON_PANEL_RIGHT);
  private readonly close = button("icon-btn", ICON_CLOSE);
  private readonly back = button("read-aloud-step", ICON_CHEVRON_LEFT);
  private readonly play = button("read-aloud-play", ICON_PAUSE);
  private readonly forward = button("read-aloud-step", ICON_CHEVRON_RIGHT);
  private readonly smallPlay = button("read-aloud-play read-aloud-play-small", ICON_PAUSE);
  private readonly languageLabel = document.createElement("span");
  private readonly language = document.createElement("select");
  private readonly voiceLabel = document.createElement("span");
  private readonly voices = div("read-aloud-voices");
  private readonly speedLabel = document.createElement("span");
  private readonly speedValue = document.createElement("span");
  private readonly speed = document.createElement("input");
  private t: Translations | null = null;
  private collapsed = false;

  constructor(private readonly deps: ReadAloudDeps) {
    this.reading = new ReadAloud(
      deps.host,
      { changed: () => this.render(), failed: () => deps.notify(this.text("msgReadAloudFailed"), true) },
      appReadingLanguage,
      deps.openOutput,
    );
    try { this.collapsed = localStorage.getItem(COLLAPSED_KEY) === "1"; } catch {}
    this.build();

    this.toggleButton.addEventListener("click", () => void this.toggle());
    this.back.addEventListener("click", () => void this.reading.step(-1));
    this.forward.addEventListener("click", () => void this.reading.step(1));
    for (const b of [this.play, this.smallPlay]) b.addEventListener("click", () => this.reading.toggle());
    this.close.addEventListener("click", () => this.stop());
    this.collapse.addEventListener("click", () => this.setCollapsed(true));
    this.expand.addEventListener("click", () => this.setCollapsed(false));
    this.language.addEventListener("change", () => {
      const language = this.language.value as ReadingLanguage;
      this.reading.setVoice(language, savedVoice(language));
    });
    this.speed.addEventListener("input", () => this.reading.setSpeed(SPEEDS[Number(this.speed.value)] ?? 1));
    this.el.addEventListener("mousedown", (e) => {
      if ((e.target as Element).closest("button")) e.preventDefault();
    });
    this.el.addEventListener("keydown", (e) => {
      if (/^(?:Arrow|Page|Home$|End$)/.test(e.key)) e.stopPropagation();
    });
    this.render();
  }

  get active(): boolean { return this.reading.active; }

  async detect(): Promise<boolean> {
    const available = await this.deps.host.readAloudAvailable().catch(() => false);
    this.toggleButton.hidden = !available;
    return available;
  }

  async toggle(): Promise<void> {
    if (this.active) {
      this.stop();
      return;
    }
    const source = this.deps.source();
    if (!source) return;
    const outcome = await this.reading.start(source);
    if (outcome === "no-text") this.deps.notify(this.text("msgReadAloudNoText"));
    else if (outcome === "unsupported-language") this.deps.notify(this.text("msgReadAloudLanguage").replace("{languages}", spokenLanguages()));
    else if (outcome === "failed") this.deps.notify(this.text("msgReadAloudFailed"), true);
  }

  stop(): void {
    this.reading.stop();
  }

  handleKey(e: KeyboardEvent): boolean {
    if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === "Escape") {
      this.stop();
      return true;
    }
    if (e.key !== " " || e.shiftKey || this.el.contains(document.activeElement)) return false;
    this.reading.toggle();
    return true;
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.fillLanguages();
    this.render();
  }

  private build(): void {
    this.toggleButton.hidden = true;
    this.el.className = "studio-panel read-aloud-panel opening";
    this.title.className = "studio-title";
    this.voices.setAttribute("role", "radiogroup");
    this.speed.type = "range";
    this.speed.min = "0";
    this.speed.max = String(SPEEDS.length - 1);
    this.speedValue.className = "read-aloud-speed";
    const select = div("read-aloud-select", this.language);
    select.insertAdjacentHTML("beforeend", ICON_CHEVRON_DOWN);
    this.el.append(
      div("studio-head", this.title, this.collapse, this.close),
      div("read-aloud-body",
        div("read-aloud-capsule", this.back, this.play, this.forward),
        div("read-aloud-field", div("read-aloud-label", this.languageLabel), select),
        div("read-aloud-field", div("read-aloud-label", this.voiceLabel), this.voices),
        div("read-aloud-field", div("read-aloud-label", this.speedLabel, this.speedValue), this.speed),
      ),
      this.expand,
      this.smallPlay,
    );
    this.fillLanguages();
  }

  private setCollapsed(collapsed: boolean): void {
    this.collapsed = collapsed;
    try { localStorage.setItem(COLLAPSED_KEY, collapsed ? "1" : "0"); } catch {}
    this.render();
    (collapsed ? this.expand : this.collapse).focus({ preventScroll: true });
  }

  private text(key: keyof typeof EN): string {
    return this.t?.[key] ?? EN[key];
  }

  private render(): void {
    const { state, speed, language, voice, active } = this.reading;
    const reads = state !== "paused";
    this.el.hidden = !active;
    this.el.classList.toggle("collapsed", this.collapsed);
    this.el.setAttribute("aria-label", this.text("ttReadAloud"));
    this.el.setAttribute("aria-busy", String(state === "starting"));
    this.title.textContent = this.text("ttReadAloud");
    this.toggleButton.classList.toggle("active", active);
    this.toggleButton.setAttribute("aria-pressed", String(active));
    label(this.toggleButton, this.text("ttReadAloud"));
    this.toggleButton.title += ` (Ctrl+${this.t?.kbdShift ?? "Shift"}+U)`;
    label(this.collapse, this.text("ttStudioHide"));
    label(this.expand, this.text("ttStudioShow"));
    label(this.close, this.text("ttReadAloudStop"));
    label(this.back, this.text("ttReadAloudPrev"));
    label(this.forward, this.text("ttReadAloudNext"));
    for (const b of [this.play, this.smallPlay]) {
      label(b, this.text(reads ? "ttReadAloudPause" : "ttReadAloudPlay"));
      b.innerHTML = reads ? ICON_PAUSE : ICON_PLAY;
    }
    for (const b of [this.back, this.play, this.forward, this.smallPlay, this.language]) b.disabled = state === "starting";
    this.languageLabel.textContent = this.text("infoLanguage");
    this.language.setAttribute("aria-label", this.text("infoLanguage"));
    this.language.value = language;
    this.voiceLabel.textContent = this.text("readAloudVoice");
    this.voices.setAttribute("aria-label", this.text("readAloudVoice"));
    this.showVoices(language, voice, state === "starting");
    this.speedLabel.textContent = this.text("ttReadAloudSpeed");
    this.speedValue.textContent = speedText(speed);
    const at = Math.max(0, SPEEDS.findIndex((one) => one === speed));
    this.speed.value = String(at);
    this.speed.setAttribute("aria-label", this.text("ttReadAloudSpeed"));
    this.speed.setAttribute("aria-valuetext", speedText(speed));
    this.speed.style.setProperty("--filled", `${(at / (SPEEDS.length - 1)) * 100}%`);
  }

  private fillLanguages(): void {
    this.language.replaceChildren(...[...languageNames()].map(([code, name]) => new Option(capital(name), code)));
    this.language.value = this.reading.language;
  }

  private showVoices(language: ReadingLanguage, chosen: Voice, disabled: boolean): void {
    const names = VOICES[language];
    if (names.some((voice, i) => (this.voices.children[i] as HTMLElement | undefined)?.dataset["voice"] !== voice)) {
      this.voices.replaceChildren(...names.map((voice) => {
        const b = button("menu-entry menu-check read-aloud-voice");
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
      const marked = b.dataset["voice"] === chosen;
      b.classList.toggle("marked", marked);
      b.setAttribute("aria-checked", String(marked));
      b.disabled = disabled;
    }
  }
}
