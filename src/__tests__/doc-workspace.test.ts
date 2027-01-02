import { describe, it, expect } from "vitest";
import { DocWorkspace, type ShownDocument } from "../doc-workspace";
import { OpenFolder } from "../open-folder";

type Doc = { file: string; dirty: boolean; unsaved?: boolean };

function setup() {
  const state = {
    shown: null as Doc | null,
    allowed: true,
    answers: [] as boolean[],
    asked: [] as string[],
    renders: 0,
    closed: 0,
    dropped: [] as string[],
  };
  const doc: ShownDocument<Doc> = {
    isOpen: () => state.shown !== null,
    title: () => state.shown?.file ?? null,
    kind: () => "pdf",
    isDirty: () => state.shown?.dirty ?? false,
    canLeave: () => state.allowed,
    canOpen: () => state.allowed,
    fileOf: (p) => { const d = p ?? state.shown; return d && !d.unsaved ? d.file : null; },
    park: () => (state.shown ? { ...state.shown } : null),
    show: async (p) => { await Promise.resolve(); if (p.file === "broken") return false; state.shown = p; return true; },
    clear: () => { state.shown = null; },
    close: async () => { state.shown = null; state.closed++; },
    drop: () => { state.dropped.push(state.shown!.file); },
    settleUnsaved: async () => {
      state.asked.push(state.shown!.file);
      const saved = state.answers.shift() ?? true;
      if (saved) state.shown!.dirty = false;
      return saved;
    },
  };
  const ws = new DocWorkspace<Doc>(
    doc,
    {
      render: () => { state.renders++; },
      dirtyChanged: () => {},
    },
    (a, b) => a === b,
  );
  const open = (file: string, dirty = false) => ws.openFile(async () => { state.shown = { file, dirty }; ws.sync(); });
  return { state, ws, open };
}

describe("a workspace", () => {
  async function withWorkspace() {
    const made = setup();
    const { state, ws, open } = made;
    const workspace = (path: string) => OpenFolder.open({ path, name: path.slice(1) }, async () => []);
    const notes = await workspace("/notes");
    const show = (file: string, dirty = false, place = notes) =>
      ws.openIn(place, async () => { if (file !== "broken") state.shown = { file, dirty }; ws.sync(); }, file, "pdf");
    const titles = () => ws.files.map((t) => t.title);
    return { ...made, open, notes, workspace, show, titles };
  }

  it("shows one file after the other, apart from the open files", async () => {
    const { state, ws, open, notes, show, titles } = await withWorkspace();
    await open("a.pdf");
    await ws.goTo(notes);
    expect([state.shown, ws.active, ws.place]).toEqual([null, null, notes]);
    await show("/notes/b.pdf");
    await show("/notes/c.pdf");
    expect(state.shown?.file).toBe("/notes/c.pdf");
    expect(notes.current).toBe("/notes/c.pdf");
    expect(titles()).toEqual(["a.pdf"]);
    expect(ws.showing("/notes/b.pdf")).toBeNull();
    expect(ws.count).toBe(2);
  });

  it("goes home with nothing selected, and comes back to the file that was read", async () => {
    const { state, ws, open, notes, show, titles } = await withWorkspace();
    await open("a.pdf");
    await ws.goTo(notes);
    await show("/notes/b.pdf");
    await ws.goTo(null);
    expect([state.shown, ws.active, ws.place]).toEqual([null, null, null]);
    expect(ws.folders).toEqual([notes]);
    await ws.switchTo(ws.files[0]!.id);
    expect(state.shown?.file).toBe("a.pdf");
    await ws.goTo(notes);
    expect(state.shown?.file).toBe("/notes/b.pdf");
    expect(titles()).toEqual(["a.pdf"]);
  });

  it("opens a file from outside at home, and keeps the workspace", async () => {
    const { ws, open, notes, show } = await withWorkspace();
    await ws.goTo(notes);
    await show("/notes/b.pdf");
    await open("a.pdf");
    expect(ws.place).toBeNull();
    expect(ws.active?.title).toBe("a.pdf");
    expect(ws.folders).toEqual([notes]);
    await show("/notes/c.pdf");
    expect(ws.active?.title).toBe("a.pdf");
  });

  it("comes back to the file on screen when the next one does not open", async () => {
    const { state, ws, notes, show } = await withWorkspace();
    await ws.goTo(notes);
    await show("/notes/b.pdf");
    await show("broken");
    expect(state.shown?.file).toBe("/notes/b.pdf");
    expect([ws.place, notes.current]).toEqual([notes, "/notes/b.pdf"]);
  });

  it("keeps the changes of a PDF while another file is read, and asks when the workspace closes", async () => {
    const { state, ws, notes, show } = await withWorkspace();
    await ws.goTo(notes);
    await show("/notes/b.pdf", true);
    await show("/notes/c.pdf");
    expect(ws.unsavedIn(notes)).toEqual(["/notes/b.pdf"]);
    state.answers = [false];
    await ws.closeFolder(notes);
    expect([ws.folders, state.shown?.file]).toEqual([[notes], "/notes/b.pdf"]);
    await ws.closeFolder(notes);
    expect(state.asked).toEqual(["/notes/b.pdf", "/notes/b.pdf"]);
    expect([ws.count, ws.anyDirty, ws.place, state.shown]).toEqual([0, false, null, null]);
  });

  it("goes back to what was on screen after the close of another workspace", async () => {
    const { state, ws, open, notes, workspace, show } = await withWorkspace();
    const plans = await workspace("/plans");
    await ws.goTo(notes);
    await show("/notes/b.pdf", true);
    await open("a.pdf");
    await ws.closeFolder(notes);
    expect([state.shown?.file, ws.place]).toEqual(["a.pdf", null]);
    await ws.goTo(notes);
    await show("/notes/b.pdf", true);
    await ws.goTo(plans);
    await ws.closeFolder(notes);
    expect([state.shown, ws.place, ws.folders]).toEqual([null, plans, [plans]]);
  });

  it("closes the file with its name, and stays in the workspace", async () => {
    const { state, ws, notes, show } = await withWorkspace();
    await ws.goTo(notes);
    await show("/notes/b.pdf");
    await ws.putAway();
    expect([state.shown, notes.current, ws.place]).toEqual([null, null, notes]);
    expect(ws.showing("/notes/b.pdf")).toBeNull();
    await show("/notes/c.pdf", true);
    await ws.putAway();
    expect(ws.unsavedIn(notes)).toEqual(["/notes/c.pdf"]);
    await ws.close(ws.showing("/notes/c.pdf")!.id);
    expect([state.asked, ws.unsavedIn(notes), ws.place]).toEqual([["/notes/c.pdf"], [], notes]);
  });

  it("goes round the open files, then the workspaces", async () => {
    const { ws, open, notes } = await withWorkspace();
    await ws.step(1);
    expect(ws.active).toBeNull();
    await open("a.pdf");
    await ws.goTo(notes);
    await ws.step(1);
    expect(ws.active?.title).toBe("a.pdf");
    await ws.step(1);
    expect(ws.place).toBe(notes);
    await ws.goTo(null);
    await ws.step(-1);
    expect(ws.place).toBe(notes);
  });

  describe("and a PDF that is open on its own too", () => {
    async function shared(dirty = false) {
      const made = await withWorkspace();
      await made.open("/notes/b.pdf", dirty);
      made.notes.current = "/notes/b.pdf";
      const tab = made.ws.active!;
      await made.ws.goTo(made.notes);
      return { ...made, tab };
    }

    it("stays on screen, as one document in both places", async () => {
      const { ws, notes, tab, titles } = await shared(true);
      expect([ws.active, ws.place, titles()]).toEqual([tab, notes, ["/notes/b.pdf"]]);
      expect(ws.unsavedIn(notes)).toEqual(["/notes/b.pdf"]);
      await ws.goTo(null);
      await ws.switchTo(tab.id);
      expect([ws.active, ws.place]).toEqual([tab, null]);
    });

    it("stays in the open files when the workspace closes or shows another file", async () => {
      const first = await shared(true);
      await first.ws.closeFolder(first.notes);
      expect([first.ws.active, first.titles(), first.state.asked]).toEqual([first.tab, ["/notes/b.pdf"], []]);
      const second = await shared();
      await second.show("/notes/c.pdf");
      expect([second.titles(), second.ws.active?.title]).toEqual([["/notes/b.pdf"], "/notes/c.pdf"]);
    });

    it("stays in the workspace when it leaves the open files, and asks in the last place only", async () => {
      const { state, ws, notes, tab, titles } = await shared(true);
      await ws.switchTo(tab.id, null);
      await ws.close(tab.id);
      expect([state.asked, titles(), state.shown, ws.place]).toEqual([[], [], null, null]);
      await ws.goTo(notes);
      expect(state.shown?.file).toBe("/notes/b.pdf");
      await ws.close(tab.id);
      expect(state.asked).toEqual(["/notes/b.pdf"]);
    });
  });
});

describe("DocWorkspace", () => {
  it("opens documents in tabs, moves them, goes round them, and switches between them", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf");
    await open("c.pdf");
    expect(ws.files.map((t) => t.title)).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
    await ws.step(1);
    expect(ws.active?.title).toBe("a.pdf");
    await ws.step(-1);
    expect(ws.active?.title).toBe("c.pdf");
    ws.move(ws.files[2]!.id, 0);
    expect(ws.files.map((t) => t.title)).toEqual(["c.pdf", "a.pdf", "b.pdf"]);
    expect(ws.showing("a.pdf")).toBe(ws.files[1]);
    await ws.switchTo(ws.files[1]!.id);
    expect(state.shown?.file).toBe("a.pdf");
    expect(ws.files[0]!.parked?.file).toBe("c.pdf");
  });

  it("drops the new tab and brings the previous one back when opening fails", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await ws.openFile(async () => {});
    expect(ws.count).toBe(1);
    expect(state.shown?.file).toBe("a.pdf");
  });

  it("names the new tab while its document is still loading", async () => {
    const { ws } = setup();
    let during = "";
    await ws.openFile(async () => { during = ws.files[0]!.title; }, "a.pdf");
    expect(during).toBe("a.pdf");
  });

  it("waits for a tab that is still loading before switching away from it", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    let finish = () => {};
    const loading = ws.openFile(async () => {
      await new Promise<void>((r) => { finish = r; });
      state.shown = { file: "b.pdf", dirty: false };
      ws.sync();
    }, "b.pdf");
    const switching = ws.switchTo(ws.files[0]!.id);
    await Promise.resolve();
    finish();
    await Promise.all([loading, switching]);
    expect(ws.files.map((t) => t.title)).toEqual(["a.pdf", "b.pdf"]);
    expect(state.shown?.file).toBe("a.pdf");
    expect(ws.files[1]!.parked?.file).toBe("b.pdf");
  });

  it("refuses to switch while the document cannot be left", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf");
    state.allowed = false;
    await ws.switchTo(ws.files[0]!.id);
    expect(state.shown?.file).toBe("b.pdf");
  });

  it("runs one switch at a time", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf");
    await open("c.pdf");
    const [a, b] = ws.files;
    await Promise.all([ws.switchTo(a!.id), ws.switchTo(b!.id)]);
    expect(state.shown?.file).toBe("b.pdf");
    expect(ws.files.filter((t) => t.parked).map((t) => t.parked!.file).sort()).toEqual(["a.pdf", "c.pdf"]);
  });

  it("closes a clean background tab without asking, and a dirty one after asking", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf", true);
    await open("c.pdf");
    await ws.close(ws.files[0]!.id);
    expect(state.asked).toEqual([]);
    expect(ws.files.map((t) => t.title)).toEqual(["b.pdf", "c.pdf"]);
    state.answers = [false];
    await ws.close(ws.files[0]!.id);
    expect(state.asked).toEqual(["b.pdf"]);
    expect(ws.count).toBe(2);
    await ws.close(ws.files[0]!.id);
    expect(ws.files.map((t) => t.title)).toEqual(["c.pdf"]);
    expect(state.shown?.file).toBe("c.pdf");
  });

  it("drops the closed document before showing the next one", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf", true);
    await ws.close(ws.active!.id);
    expect(state.dropped).toEqual(["b.pdf"]);
    expect(state.shown?.file).toBe("a.pdf");
    await ws.close(ws.active!.id);
    expect(state.dropped).toEqual(["b.pdf", "a.pdf"]);
  });

  it("shows the welcome screen when the last tab closes", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await ws.close(ws.active!.id);
    expect(ws.count).toBe(0);
    expect(state.closed).toBe(1);
  });

  it("skips a tab that can no longer be loaded", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf");
    ws.files[0]!.parked = { file: "broken", dirty: false };
    await ws.switchTo(ws.files[0]!.id);
    expect(ws.count).toBe(1);
    expect(state.shown?.file).toBe("b.pdf");
  });

  it("asks about every unsaved tab before the window closes", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf", true);
    await open("b.pdf");
    await open("c.pdf", true);
    expect(await ws.settleAll()).toBe(true);
    expect(state.asked).toEqual(["a.pdf", "c.pdf"]);
    expect(ws.anyDirty).toBe(false);
  });

  it("stops at the first cancelled save", async () => {
    const { state, ws, open } = setup();
    await open("a.pdf", true);
    await open("b.pdf", true);
    state.answers = [false];
    expect(await ws.settleAll()).toBe(false);
    expect(state.asked).toEqual(["a.pdf"]);
  });

  it("does not match an unsaved copy by its source file", async () => {
    const { ws, state, open } = setup();
    await open("a.pdf");
    state.shown!.unsaved = true;
    expect(ws.showing("a.pdf")).toBeNull();
  });

  it("finds a tab by the identity of its file, until the tab closes", async () => {
    const { ws, open } = setup();
    await open("a.pdf");
    await open("b.pdf");
    const [a] = ws.files;
    ws.setIdentity(a!.id, "DEV:12345");
    expect(ws.showingIdentity("DEV:12345")).toBe(a);
    expect(ws.showingIdentity("DEV:99999")).toBeNull();
    await ws.close(a!.id);
    expect(ws.showingIdentity("DEV:12345")).toBeNull();
  });
});
