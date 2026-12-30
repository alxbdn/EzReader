import { brightnessIcon } from "./icons";

export function brightnessLevel(v: number): 1 | 2 | 3 {
  return v >= 85 ? 3 : v >= 60 ? 2 : 1;
}

export const MIN_BRIGHTNESS = 40;

interface Slider {
  range: HTMLInputElement;
  label: HTMLElement;
}

export class BrightnessButton {
  readonly el: HTMLElement;
  readonly button: HTMLButtonElement;
  private readonly pop: HTMLElement;
  private readonly range: HTMLInputElement;
  private readonly sliders: Slider[] = [];
  private readonly barIcons: HTMLElement[] = [];
  private readonly barNames: HTMLElement[] = [];
  private title = "Page brightness";
  private inputHandlers: ((v: number) => void)[] = [];
  private commitHandlers: ((v: number) => void)[] = [];

  constructor(value = 100) {
    this.el = document.createElement("div");
    this.el.className = "brightness-wrap";

    this.button = document.createElement("button");
    this.button.className = "icon-btn";
    this.button.innerHTML = brightnessIcon(3);
    this.button.title = "Page brightness";
    this.button.setAttribute("aria-haspopup", "true");
    this.button.setAttribute("aria-expanded", "false");

    this.pop = document.createElement("div");
    this.pop.className = "brightness-pop";
    this.range = this.addSlider(this.pop);
    this.el.append(this.button, this.pop);

    this.button.addEventListener("click", (e) => this.toggle(e.detail === 0));
    document.addEventListener("mousedown", (e) => {
      if (this.isOpen && !this.el.contains(e.target as Node)) this.close();
    }, true);
    document.addEventListener("keydown", (e) => {
      if (this.isOpen && e.key === "Escape") { this.close(); this.button.focus(); }
    });

    this.value = value;
  }

  get value(): number {
    return Number(this.range.value);
  }

  set value(v: number) {
    this.range.value = String(Number.isFinite(v) ? Math.min(100, Math.max(MIN_BRIGHTNESS, v)) : 100);
    this.show(this.value);
  }

  get isOpen(): boolean {
    return this.pop.classList.contains("open");
  }

  setTitle(title: string): void {
    this.title = title;
    this.button.title = title;
    for (const { range } of this.sliders) range.setAttribute("aria-label", title);
    for (const name of this.barNames) name.textContent = title;
  }

  createBar(): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "brightness-bar";
    const icon = document.createElement("span");
    icon.className = "brightness-bar-icon";
    this.barIcons.push(icon);
    const track = document.createElement("div");
    track.className = "brightness-bar-track";
    track.append(icon);
    const name = document.createElement("span");
    this.barNames.push(name);
    const caption = document.createElement("div");
    caption.className = "brightness-bar-caption";
    caption.append(name);
    this.addSlider(track, caption);
    bar.append(track, caption);
    this.setTitle(this.title);
    this.show(this.value);
    return bar;
  }

  onInput(h: (v: number) => void): void { this.inputHandlers.push(h); }
  onCommit(h: (v: number) => void): void { this.commitHandlers.push(h); }

  toggle(focusSlider = true): void {
    if (this.isOpen) this.close(); else this.open(focusSlider);
  }

  open(focusSlider = true): void {
    this.pop.classList.add("open");
    this.button.setAttribute("aria-expanded", "true");
    if (focusSlider) this.range.focus();
  }

  close(): void {
    this.pop.classList.remove("open");
    this.button.setAttribute("aria-expanded", "false");
  }

  private addSlider(host: HTMLElement, labelHost = host): HTMLInputElement {
    const range = document.createElement("input");
    range.type = "range";
    range.className = "settings-range";
    range.min = String(MIN_BRIGHTNESS);
    range.max = "100";
    range.step = "1";
    const label = document.createElement("span");
    label.className = "brightness-val";
    host.append(range);
    labelHost.append(label);
    this.sliders.push({ range, label });
    range.addEventListener("input", () => {
      this.show(Number(range.value));
      this.inputHandlers.forEach((h) => h(this.value));
    });
    range.addEventListener("change", () => this.commitHandlers.forEach((h) => h(this.value)));
    label.addEventListener("dblclick", () => {
      this.value = 100;
      this.inputHandlers.forEach((h) => h(100));
      this.commitHandlers.forEach((h) => h(100));
    });
    return range;
  }

  private show(v: number): void {
    for (const { range, label } of this.sliders) {
      if (range.value !== String(v)) range.value = String(v);
      label.textContent = `${v} %`;
    }
    const level = brightnessLevel(v);
    for (const host of [this.button, ...this.barIcons]) {
      if (host.dataset["level"] === String(level)) continue;
      host.dataset["level"] = String(level);
      host.innerHTML = brightnessIcon(level);
    }
  }
}
