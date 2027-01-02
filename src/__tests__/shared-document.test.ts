import { beforeEach, describe, expect, it } from "vitest";
import type { BookReader } from "../books";
import { DocWorkspace, type ShownDocument } from "../doc-workspace";
import type { Book } from "../epub-book";
import { SharedDocument, type ParkedTab } from "../shared-document";

type Pdf = { file: string; dirty: boolean };

class FakeReader {
  file = "";
  isOpen = false;
  place: { left: number; top: number } | null = { left: 0, top: 0 };
  constructor(readonly kind: "book" | "page") {}
  get title() { return this.file; }
  async open(file: string, _book: Book, place: { left: number; top: number } | null = null) {
    this.file = file;
    this.isOpen = true;
    this.place = place ?? { left: 0, top: 0 };
  }
  close() { this.isOpen = false; }
}

describe("one window for every kind of document", () => {
  let pdf: Pdf | null;
  let onScreen: string | null;
  let asked: string[];
  let failures: string[];
  let missing: Set<string>;
  let busy: boolean;
  let pages: FakeReader;
  let scroll: FakeReader;
  let shown: SharedDocument<Pdf>;
  let docs: DocWorkspace<ParkedTab<Pdf>>;

  const book = (file: string) => ({ scrolls: file.endsWith(".md") }) as unknown as Book;
  const openPdf = (file: string, dirty = false) => docs.openFile(async () => { pdf = { file, dirty }; onScreen = file; docs.sync(); }, file);
  const read = (file: string) => docs.openFile(async () => { await shown.openReading(file, book(file)); docs.sync(); }, file, "page");
  const titles = () => docs.files.map((tab) => tab.title);
  const tabOf = (file: string) => docs.files.find((tab) => tab.title === file)!.id;

  beforeEach(() => {
    pdf = onScreen = null;
    asked = [];
    failures = [];
    missing = new Set();
    busy = false;
    pages = new FakeReader("book");
    scroll = new FakeReader("page");
    const source: ShownDocument<Pdf> = {
      isOpen: () => pdf !== null,
      title: () => pdf?.file ?? null,
      kind: () => "pdf",
      isDirty: () => pdf?.dirty ?? false,
      canLeave: () => true,
      canOpen: () => true,
      fileOf: (parked) => (parked ?? pdf)?.file ?? null,
      park: () => pdf && { ...pdf },
      show: async (parked) => { pdf = parked; onScreen = parked.file; return true; },
      clear: () => { pdf = null; },
      close: async () => { pdf = null; onScreen = null; },
      drop: () => {},
      settleUnsaved: async () => { asked.push(pdf!.file); return true; },
    };
    shown = new SharedDocument<Pdf>(source, {
      current: () => [pages, scroll].find((reader) => reader.isOpen) as unknown as BookReader | undefined,
      readerFor: (b) => (b.scrolls ? scroll : pages) as unknown as BookReader,
      load: async (file) => { if (missing.has(file)) throw new Error("gone"); return book(file); },
      failed: (file) => { failures.push(file); },
      canLeave: () => !busy,
    });
    docs = new DocWorkspace(shown, { render: () => {}, dirtyChanged: () => {} }, (a, b) => a === b);
  });

  it("lists a PDF, a book and a page together and shows one at a time", async () => {
    await openPdf("plan.pdf");
    await read("novel.epub");
    expect([onScreen, pages.isOpen, scroll.isOpen]).toEqual([null, true, false]);
    await read("notes.md");
    expect([onScreen, pages.isOpen, scroll.isOpen]).toEqual([null, false, true]);
    expect(titles()).toEqual(["plan.pdf", "novel.epub", "notes.md"]);
    expect(docs.files.map((tab) => tab.kind)).toEqual(["pdf", "book", "page"]);
    await docs.switchTo(tabOf("plan.pdf"));
    expect([onScreen, pages.isOpen, scroll.isOpen]).toEqual(["plan.pdf", false, false]);
    expect(docs.showing("notes.md")?.title).toBe("notes.md");
  });

  it("keeps the unsaved changes of a PDF while a book is on the screen", async () => {
    await openPdf("plan.pdf", true);
    await read("novel.epub");
    expect(docs.anyDirty).toBe(true);
    expect(docs.active?.dirty).toBe(false);
    expect(await docs.settleAll()).toBe(true);
    expect(asked).toEqual(["plan.pdf"]);
  });

  it("comes back to the same place of a page", async () => {
    await read("notes.md");
    scroll.place = { left: 0, top: 640 };
    await openPdf("plan.pdf");
    await docs.switchTo(tabOf("notes.md"));
    expect(scroll.isOpen).toBe(true);
    expect(scroll.place).toEqual({ left: 0, top: 640 });
  });

  it("closes a page and shows the PDF behind it", async () => {
    await openPdf("plan.pdf");
    await read("notes.md");
    await docs.close(tabOf("notes.md"));
    expect([onScreen, scroll.isOpen, asked]).toEqual(["plan.pdf", false, []]);
    await docs.close(tabOf("plan.pdf"));
    expect(shown.isOpen()).toBe(false);
  });

  it("drops the tab of a page whose file is gone", async () => {
    await read("notes.md");
    await openPdf("plan.pdf");
    missing.add("notes.md");
    await docs.switchTo(tabOf("notes.md"));
    expect(failures).toEqual(["notes.md"]);
    expect(titles()).toEqual(["plan.pdf"]);
    expect(onScreen).toBe("plan.pdf");
  });

  it("stays on a book while its text is still needed", async () => {
    await openPdf("plan.pdf");
    await read("novel.epub");
    busy = true;
    await docs.switchTo(tabOf("plan.pdf"));
    await docs.close(tabOf("novel.epub"));
    expect(pages.isOpen).toBe(true);
    expect(titles()).toEqual(["plan.pdf", "novel.epub"]);
  });
});
