import type { Translations } from "./i18n";
import {
  ICON_CHEVRON_UP, ICON_CLOSE, ICON_PAUSE, ICON_PLAY, ICON_READ_ALOUD, ICON_SENTENCE_BACK, ICON_SENTENCE_FORWARD,
} from "./icons";
import { ReadAloud, type SpeechSource } from "./read-aloud";
import { READING_LANGUAGES, type ReadingLanguage } from "./reading-language";
import { appReadingLanguage, nextSpeed, VOICE_NAMES, VOICES } from "./reading-voices";
import type { VoiceHost } from "./speaker";
import type { AudioOutput } from "./voice-player";

export interface ReadAloudDeps {
  host: VoiceHost;
  notify(text: string, isError?: boolean): void;
  source(): SpeechSource | null;
  openOutput?: () => AudioOutput;
}

const EN = {
  ttReadAloud: "Read aloud",
  ttReadAloudPrev: "Previous sentence",
  ttReadAloudNext: "Next sentence",
  ttReadAloudPlay: "Play (Space)",
  ttReadAloudPause: "Pause (Space)",
  ttReadAloudSpeed: "Reading speed",
  readAloudVoice: "Voice",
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

function separator(): HTMLElement {
  const s = document.createElement("span");
  s.className = "read-aloud-sep";
  return s;
}

function languageNames(): Map<ReadingLanguage, string> {
  const locale = document.documentElement.lang || "en";
  const names = new Intl.DisplayNames([locale], { type: "language" });
  return new Map(READING_LANGUAGES.map((code): [ReadingLanguage, string] => [code, names.of(code) ?? code])
    .sort(([, a], [, b]) => a.localeCompare(b, locale)));
}

function spokenLanguages(): string {
  return new Intl.ListFormat(document.documentElement.lang || "en", { type: "conjunction" }).format(languageNames().values());
}

export class ReadAloudBar {
  readonly toggleButton = button("icon-btn", ICON_READ_ALOUD);
  readonly el = document.createElement("div");
  readonly reading: ReadAloud;
  private readonly back = button("icon-btn", ICON_SENTENCE_BACK);
  private readonly play = button("read-aloud-play", ICON_PAUSE);
  private readonly forward = button("icon-btn", ICON_SENTENCE_FORWARD);
  private readonly speed = button("read-aloud-text read-aloud-speed");
  private readonly voice = button("read-aloud-text");
  private readonly close = button("icon-btn", ICON_CLOSE);
  private readonly menu = document.createElement("div");
  private t: Translations | null = null;

  constructor(private readonly deps: ReadAloudDeps) {
    this.reading = new ReadAloud(
      deps.host,
      { changed: () => this.render(), failed: () => deps.notify(this.text("msgReadAloudFailed"), true) },
      appReadingLanguage,
      deps.openOutput,
    );
    this.toggleButton.hidden = true;
    this.el.className = "read-aloud-bar";
    this.el.setAttribute("role", "toolbar");
    this.el.hidden = true;
    this.menu.className = "read-aloud-menu";
    this.menu.setAttribute("role", "menu");
    this.menu.hidden = true;
    this.voice.setAttribute("aria-haspopup", "menu");
    this.el.append(this.back, this.play, this.forward, separator(), this.speed, this.voice, separator(), this.close, this.menu);

    this.toggleButton.addEventListener("click", () => void this.toggle());
    this.back.addEventListener("click", () => void this.reading.step(-1));
    this.play.addEventListener("click", () => this.reading.toggle());
    this.forward.addEventListener("click", () => void this.reading.step(1));
    this.speed.addEventListener("click", () => this.reading.setSpeed(nextSpeed(this.reading.speed)));
    this.voice.addEventListener("click", (e) => this.openMenu(this.menu.hidden === true, e.detail === 0));
    this.close.addEventListener("click", () => this.stop());
    this.menu.addEventListener("keydown", (e) => this.onMenuKey(e));
    this.el.addEventListener("mousedown", (e) => e.preventDefault());
    document.addEventListener("mousedown", (e) => {
      if (!this.menu.contains(e.target as Node) && !this.voice.contains(e.target as Node)) this.openMenu(false);
    }, true);
    window.addEventListener("blur", () => this.openMenu(false));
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
    this.openMenu(false);
    this.reading.stop();
  }

  handleKey(e: KeyboardEvent): boolean {
    if (!this.active || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === "Escape") {
      if (this.menu.hidden) this.stop();
      else this.openMenu(false);
      return true;
    }
    if (e.key !== " " || e.shiftKey || this.el.contains(document.activeElement)) return false;
    this.reading.toggle();
    return true;
  }

  applyTranslations(t: Translations | null): void {
    this.t = t;
    this.render();
  }

  private text(key: keyof typeof EN): string {
    return this.t?.[key] ?? EN[key];
  }

  private render(): void {
    const { state, speed, voice, active } = this.reading;
    const reads = state !== "paused";
    this.el.hidden = !active;
    this.el.setAttribute("aria-label", this.text("ttReadAloud"));
    this.el.setAttribute("aria-busy", String(state === "starting"));
    this.toggleButton.classList.toggle("active", active);
    this.toggleButton.setAttribute("aria-pressed", String(active));
    label(this.toggleButton, this.text("ttReadAloud"));
    this.toggleButton.title += ` (Ctrl+${this.t?.kbdShift ?? "Shift"}+U)`;
    label(this.back, this.text("ttReadAloudPrev"));
    label(this.forward, this.text("ttReadAloudNext"));
    label(this.close, this.text("ttReadAloudStop"));
    label(this.play, this.text(reads ? "ttReadAloudPause" : "ttReadAloudPlay"));
    this.play.innerHTML = reads ? ICON_PAUSE : ICON_PLAY;
    for (const b of [this.back, this.play, this.forward, this.voice]) b.disabled = state === "starting";
    this.speed.textContent = `${speed}×`;
    this.speed.title = this.text("ttReadAloudSpeed");
    this.speed.setAttribute("aria-label", `${this.text("ttReadAloudSpeed")} ${speed}×`);
    this.voice.innerHTML = `<span>${VOICE_NAMES[voice]}</span>${ICON_CHEVRON_UP}`;
    this.voice.title = this.text("readAloudVoice");
    if (!active) this.openMenu(false);
    else if (!this.menu.hidden) this.fillMenu();
  }

  private openMenu(open: boolean, focus = false): void {
    if (open) this.fillMenu();
    const hadFocus = this.menu.contains(document.activeElement);
    this.menu.hidden = !open;
    this.voice.setAttribute("aria-expanded", String(open));
    const chosen = this.menu.querySelector<HTMLButtonElement>(".menu-entry.marked");
    if (open) chosen?.scrollIntoView?.({ block: "nearest" });
    if (open && focus) (chosen ?? this.entries()[0])?.focus();
    else if (!open && hadFocus && this.active) this.voice.focus();
  }

  private fillMenu(): void {
    const { voice: current } = this.reading;
    const capital = (name: string) => name.charAt(0).toLocaleUpperCase() + name.slice(1);
    this.menu.replaceChildren(
      this.title(this.text("readAloudVoice")),
      ...[...languageNames()].flatMap(([language, name]) => VOICES[language].map((voice) =>
        this.entry(`${capital(name)} · ${VOICE_NAMES[voice]}`, voice === current, () => this.reading.setVoice(language, voice)))),
    );
  }

  private title(text: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "read-aloud-menu-title";
    el.textContent = text;
    return el;
  }

  private entry(text: string, chosen: boolean, choose: () => void): HTMLButtonElement {
    const b = button(`menu-entry menu-check${chosen ? " marked" : ""}`);
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", String(chosen));
    b.textContent = text;
    b.addEventListener("click", () => {
      this.openMenu(false);
      if (!chosen) choose();
    });
    return b;
  }

  private entries(): HTMLButtonElement[] {
    return Array.from(this.menu.querySelectorAll<HTMLButtonElement>(".menu-entry"));
  }

  private onMenuKey(e: KeyboardEvent): void {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const entries = this.entries();
    const at = entries.indexOf(document.activeElement as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1);
    entries[(at + entries.length) % entries.length]?.focus();
    e.preventDefault();
    e.stopPropagation();
  }
}
