import type { Key } from "./modal";
import { getTranslations } from "./i18n";

export class AudioCard {
  private readonly el = document.createElement("div");
  private readonly percent = document.createElement("span");
  private readonly fill = document.createElement("div");
  private readonly bar = document.createElement("div");
  private readonly status = document.createElement("span");
  private readonly language: () => string;

  constructor(name: string, language: () => string, onStop: () => void) {
    this.language = language;
    this.el.className = "audio-card";
    this.el.setAttribute("role", "group");
    this.el.setAttribute("aria-label", name);
    const title = document.createElement("span");
    title.className = "audio-card-name";
    title.textContent = name;
    title.title = name;
    this.percent.className = "audio-card-percent";
    this.bar.className = "ez-bar";
    this.bar.setAttribute("role", "progressbar");
    this.bar.setAttribute("aria-label", name);
    this.fill.className = "ez-bar-fill";
    this.bar.append(this.fill);
    const stop = document.createElement("button");
    stop.type = "button";
    stop.className = "btn btn-sm";
    stop.textContent = this.text("expAudioStop", "Stop");
    stop.addEventListener("click", onStop);
    const top = document.createElement("div");
    top.className = "audio-card-row";
    top.append(title, this.percent);
    const bottom = document.createElement("div");
    bottom.className = "audio-card-row";
    bottom.append(this.status, stop);
    this.el.append(top, this.bar, bottom);
    this.reading(0);
    document.body.append(this.el);
  }

  reading(share: number): void {
    this.status.textContent = this.text("ocrReading", "Reading the text…");
    this.show(share, "");
  }

  making(share: number, timeLeft: string): void {
    this.status.textContent = this.text("expAudioLeft", "About {time} left").replace("{time}", timeLeft);
    const percent = Math.floor(share * 100);
    this.show(share, new Intl.NumberFormat(this.language(), { style: "percent" }).format(percent / 100));
  }

  remove(): void {
    this.el.remove();
  }

  private show(share: number, percent: string): void {
    this.percent.textContent = percent;
    this.fill.style.width = `${share * 100}%`;
    this.bar.setAttribute("aria-valuenow", String(Math.floor(share * 100)));
  }

  private text(key: Key, fallback: string): string {
    const text = getTranslations(this.language())[key];
    return typeof text === "string" ? text : fallback;
  }
}
