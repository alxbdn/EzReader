import { choiceDialog } from "./confirm-dialog";
import { fileNameOf } from "./file-paths";
import { getTranslations } from "./i18n";
import type { OpeningMode } from "./settings";

export interface OpeningChoiceDeps {
  language(): string;
  chosen(): OpeningMode | null;
  remember(mode: OpeningMode): void;
  hasChoice(path: string): boolean;
}

const page = (x: number, y: number) =>
  `<rect class="oc-page" x="${x}" y="${y}" width="46" height="100" rx="2"/>`
  + `<path class="oc-text" d="M${x + 7} ${y + 9}h32M${x + 7} ${y + 15}h32M${x + 7} ${y + 21}h32M${x + 7} ${y + 27}h19"/>`;

const tab = (x: number, y: number, width: number, active: boolean) =>
  (active ? `<rect class="oc-tab" x="${x}" y="${y}" width="${width}" height="13" rx="3"/><path class="oc-mark" d="M${x - 4} ${y + 3}v7"/>` : "")
  + `<path class="${active ? "oc-name-active" : "oc-name"}" d="M${x + 5} ${y + 6.5}h${width - 10}"/>`;

const windowOf = (id: string, x: number, y: number, width: number, height: number, side: number, tabs: string, pageX: number) =>
  `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="5"/></clipPath>`
  + `<g clip-path="url(#${id})"><rect class="oc-side" x="${x}" y="${y}" width="${width}" height="${height}"/>`
  + `<rect class="oc-view" x="${x + side}" y="${y}" width="${width - side}" height="${height}"/>`
  + `<path class="oc-edge" d="M${x + side} ${y}v${height}"/>${page(pageX, y + 10)}${tabs}</g>`
  + `<rect class="oc-frame" x="${x}" y="${y}" width="${width}" height="${height}" rx="5"/>`;

const picture = (body: string) => `<svg class="choice-picture" viewBox="0 0 192 118" aria-hidden="true">${body}</svg>`;

export const TABS_PICTURE = picture(
  windowOf("oc-tabs", 18, 14, 156, 90, 46, tab(23, 21, 36, false) + tab(23, 38, 36, true), 96),
);

export const WINDOWS_PICTURE = picture(
  windowOf("oc-back", 12, 12, 128, 76, 38, tab(17, 19, 28, true), 72)
  + windowOf("oc-front", 52, 30, 128, 76, 38, tab(57, 37, 28, true), 112),
);

export class OpeningChoice {
  private asking: Promise<OpeningMode> | null = null;

  constructor(private readonly d: OpeningChoiceDeps) {}

  async modeFor(paths: readonly string[]): Promise<OpeningMode> {
    const chosen = this.d.chosen();
    if (chosen) return chosen;
    if (this.asking) return this.asking;
    const path = paths.find((p) => this.d.hasChoice(p));
    if (!path) return "tabs";
    this.asking = this.ask(fileNameOf(path));
    try { return await this.asking; } finally { this.asking = null; }
  }

  private async ask(name: string): Promise<OpeningMode> {
    const t = getTranslations(this.d.language());
    const [before, after = ""] = (t.openingText ?? "A document is already open. Choose where to open {name} and the next ones.").split("{name}");
    const strong = document.createElement("b");
    strong.textContent = name;
    const text = document.createDocumentFragment();
    text.append(before, strong, after);
    const answer = await choiceDialog<OpeningMode | null>({
      title: t.openingTitle ?? "Where should your documents open?",
      text,
      choices: [
        { label: t.openingTab ?? "In a tab", hint: t.openingTabHint ?? "Everything in the same window", picture: TABS_PICTURE, value: "tabs" },
        { label: t.openingWindow ?? "In a new window", hint: t.openingWindowHint ?? "One window per document", picture: WINDOWS_PICTURE, value: "windows" },
      ],
      note: t.openingNote ?? "You can change this later in Settings.",
      focus: 0,
      cancel: null,
    });
    if (answer) this.d.remember(answer);
    return answer ?? "tabs";
  }
}
