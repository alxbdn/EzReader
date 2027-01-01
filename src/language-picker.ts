import { flagFor, flagMarkup } from "./flags";
import { ICON_CHECK, ICON_CHEVRON_DOWN } from "./icons";

const GAP = 6;

export interface LanguageChoice<Code extends string> {
  code: Code;
  name: string;
}

export interface LanguageChoices<Code extends string> {
  first: LanguageChoice<Code> | null;
  others: LanguageChoice<Code>[];
}

const flagCode = (code: string): string => code.toLowerCase().split(/[-_]/)[0]!;

function named(text: string): HTMLElement {
  const name = document.createElement("span");
  name.className = "lang-menu-name";
  name.textContent = text;
  return name;
}

function separator(): HTMLElement {
  const line = document.createElement("div");
  line.className = "lang-menu-sep";
  line.setAttribute("role", "separator");
  return line;
}

export class LanguagePicker<Code extends string> {
  readonly el = document.createElement("div");
  private readonly button = document.createElement("button");
  private readonly menu = document.createElement("div");
  private shown: LanguageChoice<Code> | null = null;

  constructor(
    private readonly room: () => HTMLElement,
    private readonly choices: () => LanguageChoices<Code>,
    private readonly picked: (code: Code) => void,
  ) {
    this.el.className = "lang-select";
    this.button.type = "button";
    this.button.className = "lang-select-button";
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

  show(choice: LanguageChoice<Code> | null, label: string, disabled: boolean): void {
    const name = choice?.name ?? "–";
    this.button.disabled = disabled;
    this.button.setAttribute("aria-label", `${label}: ${name}`);
    if (this.button.firstChild && choice?.code === this.shown?.code && name === this.shown?.name) return;
    this.shown = choice;
    const flag = choice ? flagCode(choice.code) : "";
    this.button.innerHTML = `${flagFor(flag) ? flagMarkup(flag) : ""}${ICON_CHEVRON_DOWN}`;
    this.button.lastElementChild!.before(named(name));
  }

  close(): void {
    this.menu.hidden = true;
    this.button.setAttribute("aria-expanded", "false");
  }

  cancel(): void {
    this.close();
    this.button.focus({ preventScroll: true });
  }

  private open(fromKeyboard: boolean): void {
    const { first, others } = this.choices();
    this.menu.replaceChildren(...first ? [this.item(first), separator()] : [], ...others.map((choice) => this.item(choice)));
    this.menu.hidden = false;
    this.button.setAttribute("aria-expanded", "true");
    const [room, button] = [this.room().getBoundingClientRect(), this.button.getBoundingClientRect()];
    const [above, below] = [button.top - room.top, room.bottom - button.bottom];
    const upwards = below < this.menu.scrollHeight + GAP && above > below;
    this.menu.classList.toggle("below", !upwards);
    this.menu.style.maxHeight = `${Math.max(96, (upwards ? above : below) - 2 * GAP)}px`;
    if (fromKeyboard) this.menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }

  private item({ code, name }: LanguageChoice<Code>): HTMLElement {
    const chosen = code === this.shown?.code;
    const item = document.createElement("button");
    item.type = "button";
    item.className = "lang-menu-item";
    item.dataset["lang"] = code;
    item.setAttribute("role", "menuitemradio");
    item.setAttribute("aria-checked", String(chosen));
    item.innerHTML = flagMarkup(flagCode(code)) + (chosen ? `<span class="lang-menu-tick">${ICON_CHECK}</span>` : "");
    item.firstElementChild!.after(named(name));
    item.addEventListener("click", (e) => {
      if (e.detail === 0) this.cancel();
      else this.close();
      if (!chosen) this.picked(code);
    });
    return item;
  }

  private onKey(e: KeyboardEvent): void {
    const items = [...this.menu.querySelectorAll<HTMLElement>(".lang-menu-item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: Math.min(items.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: items.length - 1 }[e.key];
    if (e.key === "Escape") this.cancel();
    else if (e.key === "Tab") {
      this.close();
      return;
    } else if (to === undefined) return;
    else items[to]?.focus();
    e.preventDefault();
    e.stopPropagation();
  }
}
