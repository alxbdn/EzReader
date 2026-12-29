import { flagMarkup } from "./flags";
import { ICON_CHECK, ICON_CHEVRON_DOWN } from "./icons";
import { READING_LANGUAGES, readingLanguage, type ReadingLanguage } from "./reading-language";

const GAP = 6;
const nativeName = (code: ReadingLanguage): string => {
  const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase() + name.slice(1);
};

function separator(): HTMLElement {
  const line = document.createElement("div");
  line.className = "lang-menu-sep";
  line.setAttribute("role", "separator");
  return line;
}

export class ReadingLanguagePicker {
  readonly el = document.createElement("div");
  private readonly button = document.createElement("button");
  private readonly menu = document.createElement("div");
  private language: ReadingLanguage | null = null;

  constructor(private readonly room: () => HTMLElement, private readonly picked: (language: ReadingLanguage) => void) {
    this.el.className = "read-aloud-language";
    this.button.type = "button";
    this.button.className = "read-aloud-field-button";
    this.button.setAttribute("aria-haspopup", "menu");
    this.menu.className = "lang-menu";
    this.menu.setAttribute("role", "menu");
    this.el.append(this.button, this.menu);
    this.close();
    this.button.addEventListener("click", (e) => this.isOpen ? this.close() : this.open(e.detail === 0));
    this.menu.addEventListener("keydown", (e) => this.onKey(e));
    document.addEventListener("pointerdown", (e) => { if (!this.el.contains(e.target as Node)) this.close(); });
    window.addEventListener("blur", () => this.close());
  }

  get isOpen(): boolean { return !this.menu.hidden; }

  show(language: ReadingLanguage, label: string, disabled: boolean): void {
    this.button.disabled = disabled;
    this.button.setAttribute("aria-label", `${label}: ${nativeName(language)}`);
    if (language === this.language) return;
    this.language = language;
    this.button.innerHTML = `${flagMarkup(language)}<span class="lang-menu-name">${nativeName(language)}</span>${ICON_CHEVRON_DOWN}`;
  }

  close(): void {
    this.menu.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
  }

  private open(fromKeyboard: boolean): void {
    const own = readingLanguage(document.documentElement.lang);
    const others = READING_LANGUAGES.filter((code) => code !== own).sort((a, b) => nativeName(a).localeCompare(nativeName(b)));
    this.menu.replaceChildren(...own ? [this.item(own), separator()] : [], ...others.map((code) => this.item(code)));
    this.menu.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    const [room, button] = [this.room().getBoundingClientRect(), this.button.getBoundingClientRect()];
    const [above, below] = [button.top - room.top, room.bottom - button.bottom];
    const upwards = below < this.menu.scrollHeight + GAP && above > below;
    this.menu.classList.toggle("below", !upwards);
    this.menu.style.maxHeight = `${Math.max(96, (upwards ? above : below) - 2 * GAP)}px`;
    if (fromKeyboard) this.menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  private item(code: ReadingLanguage): HTMLElement {
    const item = document.createElement("button");
    item.type = "button";
    item.className = "lang-menu-item";
    item.dataset["lang"] = code;
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(code === this.language));
    item.innerHTML = `${flagMarkup(code)}<span class="lang-menu-name">${nativeName(code)}</span>`
      + (code === this.language ? `<span class="lang-menu-tick">${ICON_CHECK}</span>` : "");
    item.addEventListener("click", (e) => {
      this.close();
      if (e.detail === 0) this.button.focus({ preventScroll: true });
      if (code !== this.language) this.picked(code);
    });
    return item;
  }

  private onKey(e: KeyboardEvent): void {
    const items = [...this.menu.querySelectorAll<HTMLElement>(".lang-menu-item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: Math.min(items.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: items.length - 1 }[e.key];
    if (e.key === "Escape") {
      this.close();
      this.button.focus({ preventScroll: true });
    } else if (e.key === "Tab") {
      this.close();
      return;
    } else if (to === undefined) return;
    else items[to]?.focus();
    e.preventDefault();
    e.stopPropagation();
  }
}
