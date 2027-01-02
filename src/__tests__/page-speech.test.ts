// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { Sentence } from "../read-aloud";
import { PageSpeech } from "../page-speech";

const SCREEN = 600;
const PAGE = `
  <h1 data-y="0">Notes</h1>
  <p data-y="100">The first line is here. It is short.</p>
  <div class="ez-code"><pre data-y="200"><code>let x = 1;\n</code></pre><button>Copy</button></div>
  <pre> </pre>
  <p data-y="900">The last line is here.</p>`;

describe("PageSpeech", () => {
  let scroll: number;
  let scrolls: number;
  let speech: PageSpeech;

  const all = async () => {
    const found: Sentence[] = [];
    for (let s = await speech.visible(); s; s = await speech.next(s)) found.push(s);
    return found;
  };

  beforeEach(() => {
    document.body.innerHTML = PAGE;
    scroll = 0;
    scrolls = 0;
    Range.prototype.getBoundingClientRect = function (this: Range) {
      const at = this.startContainer instanceof Element ? this.startContainer : this.startContainer.parentElement!;
      return new DOMRect(0, Number(at.closest<HTMLElement>("[data-y]")!.dataset["y"]) - scroll, 100, 20);
    };
    const view = { innerHeight: SCREEN, scrollBy: ({ top }: ScrollToOptions) => { scroll += top!; } } as unknown as Window;
    speech = new PageSpeech(document, view, () => { scrolls++; });
  });

  it("stops at each block of code, without its text", async () => {
    expect((await all()).map(({ text, code }) => (code ? "[code]" : text))).toEqual(["Notes", "The first line is here.", "It is short.", "[code]", "The last line is here."]);
    expect(await speech.sample()).not.toContain("let x");
  });

  it("starts at the text on screen and goes back", async () => {
    scroll = 150;
    const first = (await speech.visible())!;
    expect(first.code).toBe(true);
    expect((await speech.previous(first))!.text).toBe("It is short.");
  });

  it("tells how far the reading is", async () => {
    const sentences = await all();
    expect(speech.placeOf(sentences[4]!)).toEqual({ page: 5, pages: 5, unnumbered: true });
  });

  it("scrolls with the voice, until the reader scrolls away", async () => {
    const sentences = await all();
    speech.show(sentences[3]!, true);
    expect(scrolls).toBe(0);
    speech.show(sentences[4]!);
    expect([scrolls, scroll]).toEqual([1, 900 - SCREEN * 0.2]);
    scroll = 0;
    speech.show(sentences[1]!);
    speech.show(sentences[4]!, true);
    expect(scrolls).toBe(2);
    scroll = 0;
    speech.show(sentences[0]!);
    expect(scrolls).toBe(2);
  });
});
