// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import type { SpokenDocument } from "../audio-export";
import type { SpokenReaderDeps } from "../books";
import { EpubReader } from "../epub-reader";
import { CSS_UNITS } from "../models";
import { PdfOnScreen, type PdfOnScreenDeps } from "../pdf-on-screen";
import type { ReadAloudPlayer } from "../read-aloud-player";
import { runOnScreen, type PageLayout, type ScreenCommand, type ScreenDocument, type ScreenWindow } from "../screen-document";
import { WebPageReader } from "../web-page-reader";

let reached: unknown[][];
let infoOpen: boolean;

const note = (...call: unknown[]) => { reached.push(call); };
const noted = async (...call: unknown[]) => { reached.push(call); };
const voice = { toggle: () => noted("voice"), handleKey: (e: KeyboardEvent) => { note("key", e.key); return true; } } as unknown as ReadAloudPlayer;

const shownWindow: ScreenWindow = {
  toolbar: {
    updateLayout: (columns, mode, even) => note("layout", columns, mode, even),
    setInfoOpen: (open) => note("info button", open),
  },
  info: {
    get isOpen() { return infoOpen; },
    close: () => { infoOpen = false; },
    show: async (_doc, name, _t, language, fonts) => { infoOpen = true; note("pdf info", name, language, await fonts?.()); },
    showRows: (title, rows) => { infoOpen = true; note("rows", title, rows); },
  },
  language: () => "en",
};

const speech = {} as SpokenDocument;

function fakePdf(loaded = true): PdfOnScreen {
  const pages = {
    document: (loaded ? {} : null) as PdfOnScreenDeps["viewer"]["document"],
    columnCount: 1,
    scrollMode: "vertical" as PageLayout["scroll"],
    evenSpread: false,
    setColumns(n: number | null, even = false): void { pages.columnCount = n ?? 3; pages.evenSpread = even; note("columns", n, even); },
    setScrollMode(mode: PageLayout["scroll"]): void { pages.scrollMode = mode; note("scroll", mode); },
  };
  return new PdfOnScreen({
    viewer: pages,
    zoom: {
      step: (dir) => noted("step", dir),
      set: (scale) => noted("set", scale),
      wheelBy: (px, anchor) => note("wheel", px, anchor),
      toggleFit: (mode) => noted("fit", mode),
      actualSize: () => noted("actual size"),
    },
    search: { search: (query) => noted("search", query), step: (dir) => note("match", dir) },
    readAloud: voice,
    center: () => ({ x: 4, y: 2 }),
    defaultZoom: () => noted("default zoom"),
    name: () => "plan.pdf",
    fonts: async () => ["Inter"],
    spoken: () => speech,
  });
}

function fakePage(): ScreenDocument {
  return {
    layout: { columns: 1, scroll: "vertical", even: false },
    readAloud: voice,
    zoomStep: (dir) => note("step", dir),
    fitPage: () => note("fit page"),
    zoomWheel: (px) => note("wheel", px),
    setZoom: (scale) => note("set", scale),
    search: (query) => note("search", query),
    searchStep: (dir) => note("match", dir),
    handleKey: () => false,
    spoken: () => null,
  };
}

function fakeBook(): ScreenDocument {
  let layout: PageLayout = { columns: 1, scroll: "vertical", even: false };
  return {
    ...fakePage(),
    get layout() { return layout; },
    setColumns: (n, even) => { layout = { columns: n ?? 1, scroll: "vertical", even }; note("columns", n, even); },
    describe: (panel, t) => panel.showRows(t.infoTitle ?? "", [["Title", "Candide"]]),
    spoken: () => speech,
  };
}

async function send(doc: ScreenDocument, e: ScreenCommand): Promise<unknown[][]> {
  reached = [];
  await runOnScreen(e, doc, shownWindow);
  return reached;
}

beforeEach(() => {
  reached = [];
  infoOpen = false;
  localStorage.clear();
});

describe("commands for a PDF", () => {
  it("zooms the pages, and keeps the middle of the window in place", async () => {
    const pdf = fakePdf();
    expect(await send(pdf, { type: "zoom-in" })).toEqual([["step", 1]]);
    expect(await send(pdf, { type: "zoom-out" })).toEqual([["step", -1]]);
    expect(await send(pdf, { type: "zoom-reset" })).toEqual([["default zoom"]]);
    expect(await send(pdf, { type: "zoom-wheel", px: -40 })).toEqual([["wheel", -40, { x: 4, y: 2 }]]);
    expect(await send(pdf, { type: "zoom-set", scale: 1.5 * CSS_UNITS })).toEqual([["set", expect.closeTo(1.5 * CSS_UNITS, 9)]]);
    expect(await send(pdf, { type: "zoom-real" })).toEqual([["actual size"]]);
    expect(await send(pdf, { type: "fit-width" })).toEqual([["fit", "fit-width"]]);
    expect(await send(pdf, { type: "fit-height" })).toEqual([["fit", "fit-height"]]);
  });

  it("lays out the pages, and scrolls down again when it shows columns", async () => {
    const pdf = fakePdf();
    expect(await send(pdf, { type: "scroll-mode", mode: "horizontal" })).toEqual([["scroll", "horizontal"], ["layout", 1, "horizontal", false]]);
    expect(await send(pdf, { type: "columns", n: null })).toEqual([["columns", null, false], ["layout", 3, "horizontal", false]]);
    expect(await send(pdf, { type: "columns", n: 2, even: true })).toEqual([["columns", 2, true], ["scroll", "vertical"], ["layout", 2, "vertical", true]]);
  });

  it("shows its information, and hides it again", async () => {
    const pdf = fakePdf();
    const shown = await send(pdf, { type: "info" });
    expect(shown).toHaveLength(2);
    expect(shown).toContainEqual(["pdf info", "plan.pdf", "en", ["Inter"]]);
    expect(shown).toContainEqual(["info button", true]);
    expect(await send(pdf, { type: "info" })).toEqual([["info button", false]]);
    expect(infoOpen).toBe(false);
  });

  it("has no information without a document", async () => {
    expect(await send(fakePdf(false), { type: "info" })).toEqual([["info button", false]]);
  });

  it("searches, reads aloud and takes the keys of the voice", async () => {
    const pdf = fakePdf();
    expect(await send(pdf, { type: "read-aloud" })).toEqual([["voice"]]);
    reached = [];
    pdf.search("tea");
    pdf.searchStep(-1);
    expect(pdf.handleKey(new KeyboardEvent("keydown", { key: " " }))).toBe(true);
    expect(reached).toEqual([["search", "tea"], ["match", -1], ["key", " "]]);
    expect(pdf.spoken()).toBe(speech);
  });
});

describe.each([["book", fakeBook], ["page", fakePage]] as const)("commands for a %s", (_, open) => {
  it("zooms, where 1 is the real size", async () => {
    const doc = open();
    expect(await send(doc, { type: "zoom-in" })).toEqual([["step", 1]]);
    expect(await send(doc, { type: "zoom-out" })).toEqual([["step", -1]]);
    expect(await send(doc, { type: "zoom-reset" })).toEqual([["fit page"]]);
    expect(await send(doc, { type: "zoom-wheel", px: 30 })).toEqual([["wheel", 30]]);
    expect(await send(doc, { type: "zoom-set", scale: 2 * CSS_UNITS })).toEqual([["set", 2]]);
    expect(await send(doc, { type: "read-aloud" })).toEqual([["voice"]]);
  });

  it.each([
    { type: "zoom-real" }, { type: "fit-width" }, { type: "fit-height" }, { type: "scroll-mode", mode: "horizontal" },
  ] as ScreenCommand[])("does nothing for $type", async (e) => {
    expect(await send(open(), e)).toEqual([]);
  });
});

describe("what only a book does", () => {
  it("shows two pages side by side", async () => {
    expect(await send(fakeBook(), { type: "columns", n: 2, even: true })).toEqual([["columns", 2, true], ["layout", 2, "vertical", true]]);
    expect(await send(fakePage(), { type: "columns", n: 2, even: true })).toEqual([]);
  });

  it("shows its information", async () => {
    expect(await send(fakeBook(), { type: "info" })).toEqual([["rows", "Document info", [["Title", "Candide"]]], ["info button", true]]);
    infoOpen = false;
    expect(await send(fakePage(), { type: "info" })).toEqual([["info button", false]]);
  });
});

describe("the two readers", () => {
  let changes: number;
  const deps = (): SpokenReaderDeps => ({
    openUrl: () => {},
    titleChanged: () => {},
    closeRequested: () => {},
    toolsChanged: () => { changes++; },
    zoomChanged: () => {},
    forwardKey: () => {},
    search: {} as SpokenReaderDeps["search"],
    notify: () => {},
    voiceHost: { readAloudAvailable: async () => false, startVoice: async () => {}, say: async () => {}, cancelSpeech: async () => {}, stopVoice: async () => {} },
  });

  beforeEach(() => { changes = 0; });

  it("say what a book can do", () => {
    localStorage.setItem("ezreader.epub.spread", "2-even");
    const book = new EpubReader(document.createElement("div"), deps());
    expect([...book.can].sort()).toEqual(["brightness", "export-menu", "info", "pages", "panel", "read-aloud", "search", "zoom"]);
    expect(book.layout).toEqual({ columns: 2, scroll: "vertical", even: true });
    expect([book.audioPages, book.spoken()]).toEqual([null, null]);
    book.allowExport("audio");
    expect(book.can.has("export")).toBe(false);
    book.allowExport("pdf");
    expect([book.can.has("export"), changes]).toEqual([true, 2]);
  });

  it("say what a page can do", () => {
    const page = new WebPageReader(document.createElement("div"), deps());
    expect([...page.can].sort()).toEqual(["panel", "search", "zoom"]);
    expect([page.audioPages, page.spoken()]).toEqual([null, null]);
    page.allowExport("audio");
    expect(page.can.has("export")).toBe(false);
    page.allowExport("pdf");
    expect(page.can.has("export")).toBe(true);
  });
});
