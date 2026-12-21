// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  A4, PaginatedBook, decodePosition, encodePosition, fitScale, parseSpread, parseZoom, stepZoom,
} from "../epub-pages";
import type { BookInfo, Chapter, TocEntry } from "../epub-book";

function testDoc(): Document {
  document.body.replaceChildren();
  const frame = document.createElement("iframe");
  document.body.append(frame);
  frame.contentWindow!.scrollTo = () => {};
  return frame.contentDocument!;
}

function makeChapter(path: string, html: string, picture = false): Chapter {
  const body = new DOMParser().parseFromString(`<body>${html}</body>`, "text/html").body;
  return { path, language: "en", bodyClass: "", styles: [], body, picture };
}

function makeInfo(spine: string[], toc: TocEntry[] = []): BookInfo {
  return { title: "Book", author: "Author", language: "en", spine, toc };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

function setRects(el: Element, rects: DOMRect[]): void {
  const list = Object.assign([...rects], { item: (i: number) => rects[i] ?? null }) as unknown as DOMRectList;
  el.getClientRects = () => list;
  el.getBoundingClientRect = () => rects[0] ?? rect(0, 0, 0, 0);
}

function setSlot(el: Element, slot: number, top = 76, width = 642, height = 40): void {
  setRects(el, [rect(slot * A4.width + 76, top, width, height)]);
}

const filler = (n: number) => `<p>${Array.from({ length: n }, () => "word").join(" ")}</p>`;

describe("PaginatedBook viewport and zoom helpers", () => {
  it("lays out a real A4 sheet and fits one page or a spread", () => {
    expect((A4.width / 96) * 25.4).toBeCloseTo(210, 0);
    expect((A4.height / 96) * 25.4).toBeCloseTo(297, 0);
    expect(fitScale({ width: 2000, height: 1123 + 48 }, 1)).toBeCloseTo(1);
    expect(fitScale({ width: 794 + 48, height: 3000 }, 2)).toBeCloseTo(0.5);
  });

  it("steps through zoom levels and parses stored settings", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(0.62, -1)).toBe(0.5);
    expect(stepZoom(0.62, 1)).toBe(0.67);
    expect(parseZoom("1.25")).toBe(1.25);
    expect(parseZoom("fit")).toBe("fit");
    expect(parseZoom("9")).toBe("fit");
    expect(parseZoom(null)).toBe("fit");
    expect(parseSpread("2-even")).toBe("2-even");
    expect(parseSpread("junk")).toBe("1");
    expect(decodePosition(encodePosition({ section: 2, fraction: 0.25 }))).toEqual({ section: 2, fraction: 0.25 });
    expect(decodePosition("garbage")).toBeNull();
  });
});

describe("PaginatedBook chapter breaks and contents completion", () => {
  it("completes flat contents for long chapters and builds contents when missing", () => {
    const doc = testDoc();
    const book = new PaginatedBook();
    const chapters = [
      makeChapter("t", "<h1>Title</h1><h2>Author</h2>"),
      makeChapter("c1", `<h2>Chapter one: a result</h2><h3>1</h3>${filler(900)}<h3 id="two">2</h3>${filler(900)}`),
    ];
    const toc: TocEntry[] = [
      { label: "CHAPTER ONE: A RESULT", path: "c1", fragment: "", depth: 0 },
      { label: "Title", path: "t", fragment: "", depth: 0 },
    ];
    book.mount(doc, makeInfo(["t", "c1"], toc), chapters, { spread: "1", clean: false });
    expect(book.toc.map((e) => [e.label, e.depth])).toEqual([
      ["Title", 0],
      ["CHAPTER ONE: A RESULT", 0],
      ["1", 1],
      ["2", 1],
    ]);
    expect(book.toc[3]!.fragment).toBe("two");
    expect(book.toc[2]!.fragment).toMatch(/^ez-toc-/);

    const noToc = new PaginatedBook();
    const doc2 = testDoc();
    noToc.mount(
      doc2,
      makeInfo(["a", "b"]),
      [makeChapter("a", "<h1>Book</h1><h2>First</h2><p>text</p>"), makeChapter("b", "<h2>Second</h2><h3>*</h3>")],
      { spread: "1", clean: true },
    );
    expect(noToc.toc.map((e) => [e.label, e.path, e.depth])).toEqual([
      ["Book", "a", 0],
      ["First", "a", 1],
      ["Second", "b", 1],
    ]);
  });

  it("breaks pages only at main chapters, lead pictures, or standalone pictures", () => {
    const doc = testDoc();
    const book = new PaginatedBook();
    const chapters = [
      makeChapter("a", `<a id="pg1"></a><div class="wrap"><h1>One</h1><p>Text</p></div>`),
      makeChapter("b", `<h2>Sub</h2><p>More</p>`),
      makeChapter("c", `<p class="photo"><img src="x.jpg"/></p><h2>Recipe</h2><p>Mix</p>`),
      makeChapter("d", `<h1>Two</h1><p>End</p>`),
    ];
    const toc: TocEntry[] = [
      { label: "One", path: "a", fragment: "", depth: 0 },
      { label: "Sub", path: "b", fragment: "", depth: 1 },
      { label: "Two", path: "d", fragment: "", depth: 0 },
    ];
    book.mount(doc, makeInfo(["a", "b", "c", "d"], toc), chapters, { spread: "1", clean: false });
    const sections = Array.from(doc.querySelectorAll<HTMLElement>(".ez-section"));
    expect(sections.map((s) => s.classList.contains("ez-break"))).toEqual([false, false, true, true]);
    expect(sections[0]!.classList.contains("ez-chapter")).toBe(true);
    expect(Array.from(sections[0]!.querySelectorAll(".ez-top")).map((e) => e.localName)).toEqual(["div", "h1"]);
    expect(sections[2]!.querySelector(".photo")!.classList.contains("ez-leadpic")).toBe(true);
  });
});

describe("PaginatedBook DOM layout passes", () => {
  it("arranges consecutive narrow tables into 3-up or 2-up rows and floats standalone narrow tables", () => {
    const doc = testDoc();
    const book = new PaginatedBook();
    const chapters = [
      makeChapter(
        "c0",
        `<div id="r3"><table id="t1"></table><table id="t2"></table><table id="t3"></table></div>
         <div id="r2s"><table id="s1"></table><table id="s2"></table></div>
         <div id="wrap"><figure id="fig"><table id="narrow"><tr><td>1</td></tr></table></figure><p id="after">${"ingredient text ".repeat(10)}</p></div>
         <div id="wide-wrap"><table id="wide"><tr><td>1</td></tr></table><p>${"ingredient text ".repeat(10)}</p></div>`,
      ),
    ];
    book.populate(doc, makeInfo(["c0"]), chapters, { spread: "1", clean: false });

    const r3Row = doc.querySelector<HTMLElement>("#r3 .ez-row")!;
    setRects(r3Row, [rect(76, 76, 600, 100)]);
    for (const t of Array.from(r3Row.children)) setRects(t, [rect(76, 76, 180, 100)]);

    const r2Row = doc.querySelector<HTMLElement>("#r2s .ez-row")!;
    setRects(r2Row, [rect(76, 200, 600, 100)]);
    for (const t of Array.from(r2Row.children)) setRects(t, [rect(76, 200, 318, 100)]);

    const wrap = doc.querySelector<HTMLElement>("#wrap")!;
    const narrow = doc.querySelector<HTMLElement>("#narrow")!;
    setRects(wrap, [rect(76, 320, 600, 200)]);
    setRects(narrow, [rect(76, 320, 200, 150)]);

    const wideWrap = doc.querySelector<HTMLElement>("#wide-wrap")!;
    const wide = doc.querySelector<HTMLElement>("#wide")!;
    setRects(wideWrap, [rect(76, 540, 600, 200)]);
    setRects(wide, [rect(76, 540, 420, 150)]);

    book.relayout("1");

    expect(r3Row.classList.contains("ez-row-on")).toBe(true);
    expect(r3Row.dataset["perRow"]).toBe("3");
    expect(r2Row.dataset["perRow"]).toBe("2");
    expect((r2Row.firstElementChild as HTMLElement).classList.contains("ez-shrunk")).toBe(true);
    expect((r2Row.firstElementChild as HTMLElement).style.getPropertyValue("--ez-cell")).toBe("0.92");

    const fig = doc.querySelector<HTMLElement>("#fig")!;
    expect(fig.classList.contains("ez-float")).toBe(true);
    expect(fig.classList.contains("ez-float-wrap")).toBe(true);
    expect(wide.classList.contains("ez-float")).toBe(false);
  });

  it("pads tight left-bordered blocks, pushes low headings, and shrinks slightly long picture recipes", () => {
    const doc = testDoc();
    const book = new PaginatedBook();
    const chapters = [
      makeChapter(
        "c0",
        `<blockquote id="bar" style="display:block;border-left:4px solid #222;padding-left:0px"><p id="bar-p" style="display:block">Quoted</p></blockquote>
         <h2 id="low">Low heading</h2><p id="low-body">Spilled paragraph</p>`,
      ),
      makeChapter(
        "c1",
        `<p id="pic-wrap"><img src="dish.jpg"/></p><h2 id="dish">Dish</h2><p id="steps">Cook well.</p>`,
      ),
    ];
    book.populate(doc, makeInfo(["c0", "c1"]), chapters, { spread: "2-odd", clean: false });

    const bar = doc.querySelector<HTMLElement>("#bar")!;
    const barP = doc.querySelector<HTMLElement>("#bar-p")!;
    setRects(bar, [rect(76, 100, 500, 50)]);
    setRects(barP, [rect(80, 100, 496, 50)]);

    const low = doc.querySelector<HTMLElement>("#low")!;
    const lowBody = doc.querySelector<HTMLElement>("#low-body")!;
    setSlot(low, 0, 76 + 850, 500, 30);
    setSlot(lowBody, 1, 76, 500, 80);

    const sections = Array.from(doc.querySelectorAll<HTMLElement>(".ez-section"));
    setSlot(sections[0]!, 0);
    setSlot(sections[1]!, 1);
    const pic = doc.querySelector<HTMLElement>("#pic-wrap")!;
    const dish = doc.querySelector<HTMLElement>("#dish")!;
    const steps = doc.querySelector<HTMLElement>("#steps")!;
    setSlot(pic, 1, 76, 500, 900);
    setSlot(dish, 2, 76, 500, 40);
    let fitted = false;
    steps.getClientRects = () => {
      const r = fitted ? rect(2 * A4.width + 76, 800, 500, 60) : rect(3 * A4.width + 76, 120, 500, 60);
      fitted = steps.classList.contains("ez-fit");
      return Object.assign([r], { item: (i: number) => (i === 0 ? r : null) }) as unknown as DOMRectList;
    };
    steps.getBoundingClientRect = () => steps.getClientRects()[0]!;
    setSlot(doc.querySelector(".ez-last")!, 3);

    book.relayout("2-odd");

    expect(bar.classList.contains("ez-bar-pad")).toBe(true);
    expect(parseInt(bar.style.getPropertyValue("--ez-bar-pad"), 10)).toBeGreaterThanOrEqual(12);
    expect(low.classList.contains("ez-push")).toBe(true);
    expect(steps.classList.contains("ez-fit")).toBe(true);
    expect(Number(steps.style.getPropertyValue("--ez-fit"))).toBeGreaterThanOrEqual(0.8);
    expect(sections[1]!.previousElementSibling?.classList.contains("ez-pad")).toBe(true);
  });
});

describe("PaginatedBook navigation, spreads, bookmarks, and search", () => {
  it("navigates across spreads, keeps reading position, manages bookmarks, and searches text", () => {
    const doc = testDoc();
    const book = new PaginatedBook();
    const chapters = [
      makeChapter("c0", `<h1>One</h1><p id="p1">First needle here.</p>`),
      makeChapter("c1", `<h1>Two</h1><p id="later">Second needle here.</p><p id="end">Third needle here.</p>`),
    ];
    const toc: TocEntry[] = [
      { label: "One", path: "c0", fragment: "", depth: 0 },
      { label: "Two", path: "c1", fragment: "", depth: 0 },
      { label: "Later", path: "c1", fragment: "later", depth: 1 },
    ];
    book.populate(doc, makeInfo(["c0", "c1"], toc), chapters, { spread: "1", clean: false });

    const sections = Array.from(doc.querySelectorAll<HTMLElement>(".ez-section"));
    setSlot(sections[0]!, 0);
    setSlot(sections[1]!, 2);
    setSlot(doc.querySelector("#later")!, 3);
    setSlot(doc.querySelector(".ez-last")!, 5);

    book.relayout("1");
    expect(book.pageCount).toBe(6);
    expect(book.pagesLabel).toBe("1 / 6");
    expect(book.canTurnPrev).toBe(false);
    expect(book.canTurnNext).toBe(true);

    book.turn(1);
    expect(book.pagesLabel).toBe("2 / 6");
    expect(book.goTo("c1", "later")).toBe(true);
    expect(book.pagesLabel).toBe("4 / 6");
    expect(book.activeTocIndex).toBe(2);

    const toggled = book.toggleMark();
    expect(toggled).toEqual({ added: true, page: 3 });
    expect(book.isCurrentPageMarked).toBe(true);
    expect(book.ribbonOffsets(1)).toHaveLength(1);
    expect(book.encodedMarks).toEqual(["1:0.3333"]);

    setSlot(sections[0]!, 1);
    setSlot(sections[1]!, 3);
    setSlot(doc.querySelector("#later")!, 4);
    setSlot(doc.querySelector(".ez-last")!, 6);
    book.relayout("2-even");
    expect(book.visiblePages).toEqual([3, 4]);
    expect(book.pagesLabel).toBe("4–5 / 6");

    book.toggleMark();
    expect(book.markedPages.size).toBe(0);

    book.relayout("1");
    setSlot(sections[0]!, 0);
    setSlot(sections[1]!, 2);
    setSlot(doc.querySelector("#later")!, 3);
    setSlot(doc.querySelector(".ez-last")!, 5);
    book.relayout("1", { section: 0, fraction: 0 });

    const hit1 = book.search("needle");
    expect(hit1).toEqual({ index: 0, total: 3 });
    const hit2 = book.stepMatch(1);
    expect(hit2).toEqual({ index: 1, total: 3 });
    expect(book.search("absent")).toEqual({ index: -1, total: 0 });
  });
});
