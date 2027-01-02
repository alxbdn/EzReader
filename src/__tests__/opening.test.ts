import { beforeEach, describe, expect, it } from "vitest";
import type { BookReader } from "../books";
import { DocWorkspace, type ShownDocument } from "../doc-workspace";
import type { Book } from "../epub-book";
import { fileNameOf } from "../file-paths";
import { Opening } from "../opening";
import type { RecoveredDocument } from "../recovery";
import type { OpeningMode } from "../settings";
import { SharedDocument, type ParkedTab } from "../shared-document";

type Pdf = { file: string; dirty: boolean; unsaved: boolean };

const PROJECT = { path: "/work/Project", name: "Project" };
const TREE: Record<string, string[]> = { [PROJECT.path]: ["Guide.pdf", "slow.md", "notes.md"], "/work/Docs": ["README.md"] };

class FakeReader {
  file = "";
  isOpen = false;
  place = { left: 0, top: 0 };
  constructor(readonly kind: "book" | "page") {}
  get title() { return fileNameOf(this.file); }
  async open(file: string) { this.file = file; this.isOpen = true; }
  close() { this.isOpen = false; }
}

describe("Opening", () => {
  let pdf: Pdf | null;
  let pdfLoaded: boolean;
  let inserts: boolean;
  let mode: OpeningMode;
  let asked: string[][];
  let inserted: { gap: number; paths: string[] }[];
  let pictures: string[][];
  let placed: string[];
  let windows: string[];
  let notices: string[];
  let failures: string[];
  let identified: string[];
  let waiting: Map<string, Promise<void>>;
  let heads: Record<string, string>;
  let pages: FakeReader;
  let scroll: FakeReader;
  let docs: DocWorkspace<ParkedTab<Pdf>>;
  let opening: Opening<Pdf>;

  const show = (file: string, dirty = false, unsaved = false) => { pdf = { file, dirty, unsaved }; docs.sync(); };
  const titles = () => docs.files.map((tab) => tab.title);
  const kinds = () => docs.files.map((tab) => tab.kind);
  const book = (file: string) => ({ scrolls: file.endsWith(".md") }) as unknown as Book;
  const placePicture = async (path: string) => { placed.push(path); };
  const pick = (...paths: string[]) => opening.open(paths, { from: "picked" });
  const drop = (paths: string[], spot: { gap?: number; page?: boolean } = {}) =>
    opening.open(paths, { from: "dropped", gap: spot.gap ?? null, placePicture: spot.page ? placePicture : null });
  const choose = (path: string) => opening.open([path], { from: "workspace", folder: docs.place! });
  const hold = (path: string) => {
    let release = () => {};
    waiting.set(path, new Promise<void>((done) => { release = done; }));
    return release;
  };

  beforeEach(() => {
    pdf = null;
    pdfLoaded = false;
    inserts = true;
    mode = "tabs";
    asked = [];
    inserted = [];
    pictures = [];
    placed = [];
    windows = [];
    notices = [];
    failures = [];
    identified = [];
    waiting = new Map();
    heads = {};
    pages = new FakeReader("book");
    scroll = new FakeReader("page");
    const source: ShownDocument<Pdf> = {
      isOpen: () => pdf !== null,
      title: () => pdf && fileNameOf(pdf.file),
      kind: () => "pdf",
      isDirty: () => pdf?.dirty ?? false,
      canLeave: () => true,
      canOpen: () => true,
      fileOf: (parked) => { const shown = parked ?? pdf; return shown && !shown.unsaved ? shown.file : null; },
      park: () => pdf && { ...pdf },
      show: async (parked) => { pdf = parked; return true; },
      clear: () => { pdf = null; },
      close: async () => { pdf = null; },
      drop: () => {},
      settleUnsaved: async () => true,
    };
    const shown = new SharedDocument<Pdf>(source, {
      current: () => [pages, scroll].find((reader) => reader.isOpen) as unknown as BookReader | undefined,
      readerFor: (b) => (b.scrolls ? scroll : pages) as unknown as BookReader,
      load: async (file) => book(file),
      failed: (file) => { failures.push(file); },
      canLeave: () => true,
    });
    const samePath = (a: string, b: string) => a === b;
    docs = new DocWorkspace(shown, { render: () => {}, dirtyChanged: () => {} }, samePath);
    opening = new Opening<Pdf>({
      docs,
      shown,
      files: {
        identity: async (path) => { identified.push(path); return `disk:${fileNameOf(path)}`; },
        firstBytes: async (path) => new TextEncoder().encode(heads[path] ?? "PK"),
        readBook: async (path) => {
          await waiting.get(path);
          if (path.endsWith(".zip")) throw new Error("binary");
          return book(path);
        },
        saveFolder: async (path) => (TREE[path] ? { path, name: fileNameOf(path) } : null),
        listFolder: async (path) => (TREE[path] ?? []).map((name) => ({ name, path: `${path}/${name}`, folder: false })),
        allowFolderFile: async (path) => {
          await waiting.get(`allow ${path}`);
          if (path.includes("gone")) throw new Error("gone");
        },
        openInNewWindow: async (path) => {
          if (path.includes("refused")) throw new Error("refused");
          windows.push(path);
        },
      },
      pdf: {
        isShown: () => pdfLoaded,
        open: async (path) => { if (!path.includes("broken")) show(path); },
        openPictures: async (paths) => { pictures.push(paths); show(`/tmp/${fileNameOf(paths[0])}.pdf`, true, true); },
        openTransferred: async (t) => show(t.savePath ?? t.filePath!, !!(t.dirty || t.unsaved), !!t.unsaved),
        openRecovered: async (copy) => {
          show(copy.savePath && copy.sourceUnchanged ? copy.savePath : copy.filePath, true, !copy.sourceUnchanged);
          return true;
        },
        insert: async (gap, paths) => { inserted.push({ gap, paths }); return inserts; },
      },
      messages: { msg: (key) => key, errText: String },
      modeFor: async (paths) => { asked.push([...paths]); return mode; },
      samePath,
      notify: (text) => { notices.push(text); },
      failed: (path) => { failures.push(path); },
    });
  });

  describe("decides what a path is", () => {
    it.each([
      ["a PDF", "/a/plan.pdf", "pdf"],
      ["a PDF without its extension", "/a/export", "pdf"],
      ["a book", "/a/novel.epub", "book"],
      ["a page", "/a/notes.md", "page"],
      ["a picture", "/a/photo.PNG", "pdf"],
    ])("%s", async (_what, path, kind) => {
      heads["/a/export"] = "%PDF-1.7";
      await pick(path);
      expect(kinds()).toEqual([kind]);
      expect(pictures).toEqual(kind === "pdf" && path.endsWith("PNG") ? [[path]] : []);
      expect([docs.folders, failures]).toEqual([[], []]);
    });

    it("a folder, which opens with its README", async () => {
      await pick("/work/Docs");
      expect(docs.place?.path).toBe("/work/Docs");
      expect(scroll.file).toBe("/work/Docs/README.md");
      expect(docs.files).toEqual([]);
    });

    it("something else, which it reports before it opens the next file", async () => {
      await pick("/a/archive.zip", "/a/plan.pdf");
      expect(failures).toEqual(["/a/archive.zip"]);
      expect(titles()).toEqual(["plan.pdf"]);
    });
  });

  describe("opens a file once", () => {
    it("through the same path, and through another path to the same file", async () => {
      await pick("/docs/plan.pdf", "/docs/notes.md");
      await pick("/docs/plan.pdf");
      expect([titles(), docs.active?.title]).toEqual([["plan.pdf", "notes.md"], "plan.pdf"]);
      await pick("/link/notes.md");
      expect([titles(), docs.active?.title]).toEqual([["plan.pdf", "notes.md"], "notes.md"]);
    });

    it.each(["/docs/plan.pdf", "/docs/notes.md"])("when %s starts EzReader or comes from another window", async (file) => {
      await opening.receive({ filePath: file, shouldPrint: false });
      await pick("/docs/other.pdf");
      await pick(`/link/${fileNameOf(file)}`);
      expect(titles()).toEqual([fileNameOf(file), "other.pdf"]);
      expect(docs.active?.title).toBe(fileNameOf(file));
    });

    it("when the tab that comes in is already open here through another path", async () => {
      await pick("/docs/plan.pdf", "/docs/other.pdf");
      await opening.receive({ filePath: "/link/plan.pdf", shouldPrint: false });
      expect([titles(), docs.active?.title]).toEqual([["plan.pdf", "other.pdf"], "plan.pdf"]);
    });

    it("when a tab with unsaved changes comes from another window", async () => {
      await opening.receive({ filePath: "/tmp/current.pdf", savePath: "/docs/plan.pdf", dirty: true, shouldPrint: false });
      await pick("/docs/other.pdf");
      await pick("/link/plan.pdf");
      expect([titles(), docs.active?.title, docs.active?.dirty]).toEqual([["plan.pdf", "other.pdf"], "plan.pdf", true]);
      expect(identified).not.toContain("/tmp/current.pdf");
    });

    it("but gives no identity to a working copy that has no file of its own", async () => {
      await opening.receive({ filePath: "/tmp/plan.pdf", unsaved: true, shouldPrint: false });
      await pick("/pics/plan.png");
      expect(identified).toEqual([]);
      await pick("/docs/plan.pdf");
      expect(docs.files).toHaveLength(3);
    });

    it("but opens the original again after the tab was saved under another name", async () => {
      await opening.receive({ filePath: "/docs/plan.pdf", shouldPrint: false });
      show("/docs/copy.pdf");
      await pick("/docs/plan.pdf");
      expect(titles()).toEqual(["copy.pdf", "plan.pdf"]);
      await pick("/link/copy.pdf");
      expect([titles(), docs.active?.title]).toEqual([["copy.pdf", "plan.pdf"], "copy.pdf"]);
    });
  });

  describe("a drop", () => {
    it("places one picture on the page, or asks to drop it on a page", async () => {
      pdfLoaded = true;
      await drop(["/a.png"], { page: true });
      expect([placed, notices]).toEqual([["/a.png"], []]);
      await drop(["/a.png"]);
      expect([placed, notices, docs.count]).toEqual([["/a.png"], ["msgDropImageOnPage"], 0]);
    });

    it("opens one picture as a document when no PDF is on the screen", async () => {
      await drop(["/a.png"]);
      expect(pictures).toEqual([["/a.png"]]);
    });

    it.each([
      ["a book with pictures", ["/a.png", "/novel.epub", "/b.png"], ["novel.epub", "a.png.pdf"]],
      ["PDFs with pictures", ["/one.pdf", "/a.png", "/two.pdf", "/b.png"], ["one.pdf", "two.pdf", "a.png.pdf"]],
      ["several pictures", ["/a.png", "/b.png"], ["a.png.pdf"]],
    ])("opens %s on a page, and the pictures as one document", async (_what, paths, opened) => {
      pdfLoaded = true;
      await drop(paths, { page: true });
      expect(titles()).toEqual(opened);
      expect(pictures).toEqual([["/a.png", "/b.png"]]);
      expect([placed, notices]).toEqual([[], []]);
    });

    it("opens a folder and the pictures dropped with it", async () => {
      await drop(["/work/Project", "/a.png"]);
      expect(docs.folders.map((f) => f.name)).toEqual(["Project"]);
      expect(pictures).toEqual([["/a.png"]]);
    });

    it("puts PDFs and pictures in the page grid in their order, and opens the rest", async () => {
      await drop(["/one.pdf", "/a.png", "/notes.md", "/two.pdf"], { gap: 2 });
      expect(inserted).toEqual([{ gap: 2, paths: ["/one.pdf", "/a.png", "/two.pdf"] }]);
      expect([notices, titles(), pictures]).toEqual([["msgPagesUpdated"], ["notes.md"], []]);
    });

    it("says nothing about the pages when none went into the grid", async () => {
      inserts = false;
      await drop(["/one.pdf"], { gap: 0 });
      await drop(["/notes.md"], { gap: 0 });
      expect([inserted.length, notices]).toEqual([1, []]);
    });
  });

  describe("files from outside", () => {
    it("open in tabs, each picture on its own", async () => {
      await opening.open(["/one.pdf", "/a.png", "/b.png"], { from: "outside" });
      expect([asked, windows]).toEqual([[["/one.pdf", "/a.png", "/b.png"]], []]);
      expect(pictures).toEqual([["/a.png"], ["/b.png"]]);
    });

    it("open in windows, also after one that fails", async () => {
      mode = "windows";
      await opening.open(["/refused.pdf", "/one.pdf"], { from: "outside" });
      expect([windows, notices, docs.count]).toEqual([["/one.pdf"], ["msgNewWindowFailed"], 0]);
    });
  });

  describe("in a workspace", () => {
    beforeEach(() => opening.openWorkspace(PROJECT));

    it("the last chosen file wins over a slow one", async () => {
      const release = hold("/work/Project/slow.md");
      const slow = choose("/work/Project/slow.md");
      await choose("/work/Project/Guide.pdf");
      release();
      await slow;
      expect(docs.place?.current).toBe("/work/Project/Guide.pdf");
      expect(scroll.isOpen).toBe(false);
    });

    it("a file chosen before the person went home does not open", async () => {
      const release = hold("allow /work/Project/Guide.pdf");
      const late = choose("/work/Project/Guide.pdf");
      await docs.goTo(null);
      release();
      await late;
      expect([pdf, docs.place]).toEqual([null, null]);
    });

    it("a file that is open at home shows here as the same document", async () => {
      await pick("/work/Project/Guide.pdf");
      await opening.openWorkspace(PROJECT);
      await choose("/work/Project/Guide.pdf");
      expect(docs.folders).toHaveLength(1);
      expect([docs.place?.name, docs.active]).toEqual(["Project", docs.files[0]]);
    });

    it("a file that is gone is reported", async () => {
      await choose("/work/Project/gone.pdf");
      expect(failures).toEqual(["/work/Project/gone.pdf"]);
    });
  });

  describe("a recovered document", () => {
    const copy = (sourceUnchanged: boolean) => ({
      filePath: "/tmp/new/plan.pdf", name: "plan.pdf", savePath: "/docs/plan.pdf", sourceUnchanged, state: {},
    }) as unknown as RecoveredDocument;

    it("takes the place of its clean twin, also when that one came through another path", async () => {
      await opening.receive({ filePath: "/link/plan.pdf", shouldPrint: false });
      expect(await opening.recover(copy(true))).toBe(true);
      expect(docs.files).toHaveLength(1);
      await pick("/docs/other.pdf");
      await pick("/link/plan.pdf");
      expect([docs.files.length, docs.active?.dirty]).toEqual([2, true]);
    });

    it("has no identity when its file changed since", async () => {
      await opening.recover(copy(false));
      await pick("/docs/plan.pdf");
      expect(docs.files).toHaveLength(2);
    });
  });

  it("does nothing without a file", async () => {
    await opening.receive({ filePath: null, shouldPrint: false });
    await pick();
    await pick("/docs/broken.pdf");
    expect(docs.count).toBe(0);
  });
});
