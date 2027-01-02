// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { sentencesIn } from "../dom-sentences";
import { EpubSpeech, type BookPages } from "../epub-speech";

const spoken = (html: string, language = "en") => {
  document.body.innerHTML = `<section>${html}</section>`;
  return sentencesIn(document.querySelector("section")!, language);
};

describe("sentencesIn", () => {
  it("keeps a sentence together across formatting", () => {
    const [first, second] = spoken("<p>She <em>really</em> <b>le<i>ft</i></b>. He stayed.</p>");
    expect(first!.text).toBe("She really left.");
    expect(first!.range.toString()).toBe("She really left.");
    expect(second!.range.toString()).toBe("He stayed.");
    expect([first!.endsParagraph, second!.endsParagraph]).toEqual([false, true]);
  });

  it("finds each spoken word in the page", () => {
    const words = (html: string, language = "en") => spoken(html, language)[0]!.words().map(String);
    expect(words("<p>She <em>re</em>ally\n  <b>le<i>ft</i></b>.</p>")).toEqual(["She", "really", "left."]);
    expect(words("<p>He left [12] the won\u00adder.</p>")).toEqual(["He", "left", "the", "won\u00adder."]);
    expect(words("<p>C H A P T E R 1</p>")).toEqual(["C H A P T E R", "1"]);
  });

  it("cuts at every block", () => {
    expect(spoken("<h1>One</h1><div>Two<p>Three</p>Four</div><ul><li>Five</li><li>Six</li></ul>").map((s) => s.text)).toEqual(["One", "Two", "Three", "Four", "Five", "Six"]);
  });

  it("cuts at a span shown as a block", () => {
    expect(spoken("<h1><span style='display:block'>Chapter 1</span>The river</h1>").map((s) => s.text)).toEqual(["Chapter 1", "The river"]);
  });

  it("joins the lines of the file and drops soft hyphens", () => {
    expect(spoken("<p>A long\n   won\u00adder<br>ful day.</p>").map((s) => s.text)).toEqual(["A long wonder ful day."]);
  });

  it.each([
    ["a note mark", "<p>He left<sup><a href='#n1'>1</a></sup>.</p>"],
    ["a linked note mark", "<p>He left<a href='#n1'><sup>[12]</sup></a>.</p>"],
    ["a marked note reference", "<p>He left<a epub:type='noteref' href='#n'>see note</a>.</p>"],
    ["hidden text", "<p>He left<span aria-hidden='true'>!!</span>.</p>"],
    ["code", "<p>He left.</p><pre>let x = 1;</pre><script>go()</script>"],
  ])("does not read %s", (_, html) => {
    expect(spoken(html).map((s) => s.text)).toEqual(["He left."]);
  });

  it("marks the place of a block of code when it is asked to", () => {
    document.body.innerHTML = "<section><p>Run<pre>go()</pre>Done.<pre> </pre></section>";
    const found = sentencesIn(document.querySelector("section")!, "en", { codeBlocks: true });
    expect(found.map(({ text, code, range }) => [text, code === true, String(range)])).toEqual([["Run", false, "Run"], ["", true, "go()"], ["Done.", false, "Done."]]);
  });

  it("keeps a power as a power", () => {
    expect(spoken("<p>About 10<sup>6</sup> grains on 3 km<sup>2</sup>.</p>").map((s) => s.text)).toEqual(["About 10⁶ grains on 3 km²."]);
  });

  it("reads the number of a chapter apart from its title", () => {
    expect(spoken("<h1>Chapter 1<br>The long<br>night</h1>").map((s) => s.text)).toEqual(["Chapter 1", "The long night"]);
  });

  it("reads a raised ordinal", () => {
    expect(spoken("<p>Le 2<sup>e</sup> jour.</p>", "fr").map((s) => s.text)).toEqual(["Le 2e jour."]);
  });
});

describe("EpubSpeech", () => {
  let speech: EpubSpeech;
  let page: number;
  let turned: number[];

  beforeEach(() => {
    document.body.innerHTML = `
      <section><p data-page="0">One. Two.</p><p data-page="1">Three.</p></section>
      <section><img></section>
      <section><p data-page="3">Four.</p><p data-page="4">Five.</p></section>`;
    page = 0;
    turned = [];
    const pages: BookPages = {
      sectionElements: Array.from(document.querySelectorAll("section")),
      sectionStarts: [0, 2, 3],
      pageCount: 5,
      get currentPosition() { return { section: page < 2 ? 0 : page < 3 ? 1 : 2 }; },
      get firstVisiblePage() { return page; },
      get visiblePages() { return [page]; },
      rangePage: (range) => Number(range.startContainer.parentElement!.closest<HTMLElement>("[data-page]")!.dataset["page"]),
      showPage: (to) => { page = to; turned.push(to); },
    };
    speech = new EpubSpeech(document, pages, "en", () => {});
  });

  it("starts at the page on screen", async () => {
    page = 1;
    expect((await speech.visible())!.text).toBe("Three.");
  });

  it("tells on which page of the book a sentence is", async () => {
    page = 3;
    expect(speech.placeOf((await speech.visible())!)).toEqual({ page: 4, pages: 5 });
  });

  it("goes on to the next text when the page has only a picture", async () => {
    page = 2;
    expect((await speech.visible())!.text).toBe("Four.");
  });

  it("goes through the book both ways", async () => {
    const texts = [];
    let last = null;
    for (let s = await speech.visible(); s; s = await speech.next(s)) { texts.push(s.text); last = s; }
    expect(texts).toEqual(["One.", "Two.", "Three.", "Four.", "Five."]);
    for (let s = last; s; s = await speech.previous(s)) texts.pop();
    expect(texts).toEqual([]);
  });

  it("turns the page with the voice", async () => {
    const one = (await speech.visible())!;
    const two = (await speech.next(one))!;
    speech.show(one, true);
    speech.show(two);
    expect(turned).toEqual([]);
    speech.show((await speech.next(two))!);
    expect(turned).toEqual([1]);
  });

  it("turns the page in the middle of a sentence", async () => {
    document.querySelector("section")!.innerHTML = `<p><span data-page="0">One long</span> <span data-page="1">sentence.</span></p>`;
    const one = (await speech.visible())!;
    speech.show(one, true);
    speech.showWord(one, 0);
    speech.showWord(one, 1);
    expect(turned).toEqual([]);
    speech.showWord(one, 2);
    expect(turned).toEqual([1]);
    page = 4;
    speech.showWord(one, 1);
    expect(turned).toEqual([1]);
  });

  it("leaves the page alone after the reader turned away, until a jump", async () => {
    const one = (await speech.visible())!;
    const two = (await speech.next(one))!;
    speech.show(one, true);
    page = 4;
    speech.show(two);
    expect(turned).toEqual([]);
    speech.show(two, true);
    expect(turned).toEqual([0]);
  });

  it("gives the text of each page of the book", async () => {
    const pages = [];
    for (let n = 1; n <= 6; n++) pages.push(await speech.printedText(n));
    expect(pages).toEqual(["One. Two.", "Three.", "", "Four.", "Five.", ""]);
    expect((await speech.sentencesOn(1)).map((s) => s.endsParagraph)).toEqual([false, true]);
  });

  it("joins the chapters that share a page", async () => {
    document.body.innerHTML = `<section><p data-page="0">One.</p></section><section><p data-page="0">Two.</p></section><section><p data-page="0">Three.</p><p data-page="1">Four.</p></section>`;
    const shared: BookPages = {
      sectionElements: Array.from(document.querySelectorAll("section")), sectionStarts: [0, 0, 0], pageCount: 2,
      currentPosition: null, firstVisiblePage: 0, visiblePages: [0], showPage: () => {},
      rangePage: (range) => Number(range.startContainer.parentElement!.dataset["page"]),
    };
    const book = new EpubSpeech(document, shared, "en", () => {});
    expect([await book.printedText(1), await book.printedText(2)]).toEqual(["One. Two. Three.", "Four."]);
  });

  it("gives a sample from the chapter on screen", async () => {
    page = 3;
    expect((await speech.sample()).trim()).toBe("Four. Five.");
  });
});
