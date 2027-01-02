// @vitest-environment jsdom
import type { PDFDocumentProxy } from "pdfjs-dist";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageBox } from "../pdf-speech";
import { PdfReadAloud } from "../pdf-read-aloud";
import { PdfSpokenView } from "../pdf-spoken-view";

const placed = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
  el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
};
const box = (page: number, y: number, x = 0.1): PageBox => ({ page, x, y, width: 0.5, height: 0.02 });

describe("PdfSpokenView", () => {
  let scroller: HTMLElement;
  let papers: HTMLElement[];
  let view: PdfSpokenView;
  let scrolls: ScrollToOptions[];

  beforeEach(() => {
    document.body.innerHTML = `<div id="s"><div class="page-wrapper" data-page="1"></div><div class="page-wrapper" data-page="2"></div></div>`;
    scroller = document.getElementById("s")!;
    papers = [...document.querySelectorAll<HTMLElement>(".page-wrapper")];
    placed(scroller, 100, 50, 800, 600);
    placed(papers[0]!, 200, -450, 600, 1000);
    placed(papers[1]!, 200, 570, 600, 1000);
    scrolls = [];
    scroller.scrollTo = ((options: ScrollToOptions) => { scrolls.push(options); }) as typeof scroller.scrollTo;
    scroller.scrollTop = 500;
    view = new PdfSpokenView({ currentPage: 1, pageViews: papers.map((wrapper) => ({ wrapper })) }, scroller);
  });

  it("tells what is at the top of the screen", () => {
    expect(view.top()).toEqual({ page: 1, y: 0.5 });
  });

  it("knows whether a line is on screen and clear of the lower edge", () => {
    expect(view.shows(box(1, 0.6))).toBe(true);
    expect(view.shows(box(1, 0.4))).toBe(false);
    expect(view.shows(box(2, 0.05))).toBe(false);
    expect(view.shows(box(9, 0.5))).toBe(false);
  });

  it("brings a line near the top of the screen", () => {
    view.scrollTo(box(2, 0.1));
    expect(scrolls).toEqual([{ top: 500 + 670 - 50 - 120, left: 0, behavior: "smooth" }]);
  });

  it("moves sideways when a zoomed page hides the line", () => {
    placed(papers[0]!, -500, -450, 3000, 5000);
    scroller.scrollLeft = 600;
    view.scrollTo(box(1, 0.3));
    expect(scrolls[0]!.left).toBe(600 - 200 - 100 - 24);
  });

  it("marks the lines in percent of the page and draws them again", () => {
    view.mark([box(1, 0.5), box(2, 0.1)]);
    expect(papers.map((paper) => paper.children.length)).toEqual([1, 1]);
    const { top, height } = (papers[0]!.firstElementChild as HTMLElement).style;
    expect(parseFloat(top) + parseFloat(height) / 2).toBeCloseTo(51);
    expect(parseFloat(height)).toBeGreaterThan(2);
    papers[0]!.replaceChildren();
    view.redraw();
    expect(papers.map((paper) => paper.children.length)).toEqual([1, 1]);
    view.mark([]);
    view.redraw();
    expect(papers.map((paper) => paper.children.length)).toEqual([0, 0]);
  });
});

describe("PdfReadAloud", () => {
  const said: string[] = [];
  let canRead: boolean;
  let canPick: boolean;
  let scroller: HTMLElement;
  let reader: PdfReadAloud;
  let pdf: { document: PDFDocumentProxy | null; currentPage: number; pageViews: { wrapper: HTMLElement }[] };

  const line = (str: string, y: number) => ({ str, width: str.length * 5, transform: [10, 0, 0, 10, 50, 1000 - y] });
  const flush = () => vi.waitFor(() => expect(reader.player.reading.state).toBe("playing"));

  beforeEach(() => {
    document.body.innerHTML = `<div id="s"><div class="page-wrapper" data-page="1"><a href="#x">link</a></div></div>`;
    scroller = document.getElementById("s")!;
    scroller.scrollTo = (() => {}) as typeof scroller.scrollTo;
    const paper = scroller.querySelector<HTMLElement>(".page-wrapper")!;
    placed(scroller, 0, 0, 1000, 1000);
    placed(paper, 0, 0, 1000, 1000);
    said.length = 0;
    canRead = true;
    canPick = true;
    pdf = {
      currentPage: 1,
      pageViews: [{ wrapper: paper }],
      document: {
        numPages: 1,
        getMetadata: () => Promise.resolve({ info: {} }),
        getPage: () => Promise.resolve({
          getViewport: () => ({ width: 1000, height: 1000, transform: [1, 0, 0, -1, 0, 1000] }),
          getTextContent: () => Promise.resolve({ items: [line("One is the first sentence of the page.", 100), line("Two is the second sentence of the page.", 113)] }),
        }),
      } as unknown as PDFDocumentProxy,
    };
    reader = new PdfReadAloud({
      pdf, scroller, place: document.body, notify: () => {}, title: () => "Report", readScan: () => Promise.resolve(null), canRead: () => canRead, canPick: () => canPick,
      host: {
        readAloudAvailable: () => Promise.resolve(true),
        startVoice: () => Promise.resolve(),
        say: ({ text }) => { said.push(text); return Promise.resolve(); },
        cancelSpeech: () => Promise.resolve(),
        stopVoice: () => Promise.resolve(),
      },
      openOutput: () => ({ now: 0, play() {}, silence() {}, pause() {}, resume() {}, close() {} }),
    });
  });

  const click = (target: Element, y: number) => target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 60, clientY: y }));
  const marks = () => scroller.querySelectorAll(".spoken-mark").length;

  afterEach(() => reader.player.stop());

  it("puts its player over the pages", () => {
    expect(document.body.lastElementChild).toBe(reader.player.el);
  });

  it("does not start without a document or during another task", async () => {
    canRead = false;
    await reader.player.toggle();
    canRead = true;
    pdf.document = null;
    await reader.player.toggle();
    expect(reader.player.active).toBe(false);
  });

  it("reads from the sentence that is clicked", async () => {
    await reader.player.toggle();
    await flush();
    expect(marks()).toBe(1);
    said.length = 0;
    click(scroller.querySelector(".page-wrapper")!, 110);
    await vi.waitFor(() => expect(said[0]).toBe("Two is the second sentence of the page."));
  });

  it("leaves a click on a link, on nothing or with a tool alone", async () => {
    await reader.player.toggle();
    await flush();
    await vi.waitFor(() => expect(said).toHaveLength(2));
    click(scroller.querySelector("a")!, 110);
    click(scroller, 110);
    click(scroller.querySelector(".page-wrapper")!, 800);
    canPick = false;
    click(scroller.querySelector(".page-wrapper")!, 110);
    await new Promise((done) => setTimeout(done, 20));
    expect(said).toHaveLength(2);
    reader.redraw();
    expect(marks()).toBe(1);
    reader.player.stop();
    expect(marks()).toBe(0);
  });
});
