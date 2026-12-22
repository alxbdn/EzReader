import { describe, expect, it, vi } from "vitest";
import { PageEditor, type PageEditPort } from "../page-editor";
import type { PageSlot } from "../tauri-bridge";

function fakeDoc(opts: { refused?: boolean; pageCount?: number; page?: number; counts?: Record<string, number> } = {}) {
  const state = {
    path: "a.pdf",
    pageCount: opts.pageCount ?? 5,
    page: opts.page ?? 3,
    dirty: false,
    selection: [] as number[],
    busy: [] as boolean[],
    failures: [] as string[],
    calls: [] as { input: string; slots: PageSlot[]; name: string }[],
  };
  const port: PageEditPort = {
    ready: () => true,
    refused: () => opts.refused ?? false,
    pageCount: () => state.pageCount,
    currentPage: () => state.page,
    sourceName: async () => "doc.pdf",
    current: async () => ({ path: state.path, page: state.page, dirty: state.dirty, pageOrder: [] }),
    show: async (path) => { state.path = path; },
    pagesRearranged: () => {},
    restorePageOrder: () => {},
    setDirty: (d) => { state.dirty = d; },
    goToPage: (p) => { state.page = p; },
    setSelection: (pages) => { state.selection = pages; },
    setBusy: (b) => { state.busy.push(b); },
    rearrange: async (input, slots, name) => {
      state.calls.push({ input, slots, name });
      state.pageCount = slots.length;
      return `${input}#${state.calls.length}`;
    },
    pageCountOf: async (path) => {
      if (path.includes("broken")) throw new Error("corrupt");
      return opts.counts?.[path] ?? 2;
    },
    readPicture: async (path) => ({ data: `img:${path}` }),
    failed: (kind) => { state.failures.push(kind); },
  };
  return { state, port };
}

describe("PageEditor", () => {
  it("deletes pages, keeps the current position clamped, and refuses deleting all pages", async () => {
    const { state, port } = fakeDoc({ pageCount: 4, page: 3 });
    const editor = new PageEditor(port);

    expect(await editor.deletePages([1, 2, 3, 4])).toBe("cannot-delete-all");
    expect(state.calls).toHaveLength(0);

    expect(await editor.deletePages([1, 2])).toBe("done");
    expect(state.calls[0]!.slots).toEqual([
      { kind: "original", page: 3, rotation: 0 },
      { kind: "original", page: 4, rotation: 0 },
    ]);
    expect(state.page).toBe(1);
    expect(state.selection).toEqual([]);
    expect(state.dirty).toBe(true);
  });

  it("rotates selected pages with normalized angles and keeps them selected", async () => {
    const { state, port } = fakeDoc({ pageCount: 3, page: 2 });
    const editor = new PageEditor(port);

    expect(await editor.rotatePages([2, 3], -1)).toBe(true);
    expect(state.calls[0]!.slots).toEqual([
      { kind: "original", page: 1, rotation: 0 },
      { kind: "original", page: 2, rotation: 270 },
      { kind: "original", page: 3, rotation: 270 },
    ]);
    expect(state.selection).toEqual([2, 3]);
    expect(state.page).toBe(2);
  });

  it("moves multiple pages together and tracks both selection and current page", async () => {
    const { state, port } = fakeDoc({ pageCount: 5, page: 2 });
    const editor = new PageEditor(port);

    expect(await editor.movePages([1, 2], 4)).toBe(true);
    expect(state.calls[0]!.slots.map((s) => (s.kind === "original" ? s.page : -1))).toEqual([3, 4, 1, 2, 5]);
    expect(state.page).toBe(4);
    expect(state.selection).toEqual([3, 4]);
  });

  it("inserts blank pages and mixed PDF and picture files at the chosen position", async () => {
    const { state, port } = fakeDoc({ pageCount: 2, page: 1, counts: { "/a.pdf": 2 } });
    const editor = new PageEditor(port);

    expect(await editor.insertBlank(1, 595, 842)).toBe(true);
    expect(state.calls[0]!.slots[1]).toEqual({ kind: "blank", width: 595, height: 842, rotation: 0 });
    expect(state.page).toBe(2);
    expect(state.selection).toEqual([2]);

    expect(await editor.insertFiles(0, ["/pic.png", "/a.pdf"])).toBe(true);
    expect(state.calls[1]!.slots.slice(0, 3)).toEqual([
      { kind: "image", data: "img:/pic.png", rotation: 0 },
      { kind: "imported", path: "/a.pdf", page: 1, rotation: 0 },
      { kind: "imported", path: "/a.pdf", page: 2, rotation: 0 },
    ]);
    expect(state.selection).toEqual([1, 2, 3]);
    expect(state.page).toBe(1);

    expect(await editor.insertFiles(0, ["/broken.pdf"])).toBe(false);
    expect(state.failures).toEqual(["pages"]);
  });

  it("undoes, redoes, caps history at 20 steps, and snapshots/restores across tabs", async () => {
    const { state, port } = fakeDoc({ pageCount: 3, page: 3 });
    const editor = new PageEditor(port);

    for (let i = 0; i < 22; i++) {
      expect(await editor.rotatePages([1], 1)).toBe(true);
    }
    let undos = 0;
    while (await editor.step(false)) undos++;
    expect(undos).toBe(20);
    expect(editor.canUndo).toBe(false);
    expect(editor.canRedo).toBe(true);

    const saved = editor.snapshot();
    editor.clear();
    expect(editor.canRedo).toBe(false);
    editor.restore(saved);
    expect(await editor.step(true)).toBe(true);
    editor.clearRedo();
    expect(editor.canRedo).toBe(false);
    expect(state.dirty).toBe(true);
  });

  it("runs one edit or busy job at a time and reports failures cleanly", async () => {
    const { state, port } = fakeDoc();
    const editor = new PageEditor(port);
    let finish!: (path: string) => void;
    const first = editor.apply(() => new Promise((r) => { finish = r; }));
    await Promise.resolve();
    expect(editor.busy).toBe(true);

    const second = vi.fn(async (input: string) => input);
    expect(await editor.apply(second)).toBe(false);
    expect(await editor.step(false)).toBe(false);
    expect(await editor.runBusy(async () => "ignored")).toBeUndefined();
    expect(second).not.toHaveBeenCalled();

    finish("b.pdf");
    expect(await first).toBe(true);
    expect(editor.busy).toBe(false);

    expect(await editor.apply(async () => { throw new Error("broken"); }, { kind: "adjust" })).toBe(false);
    expect(state.failures).toEqual(["adjust"]);
    expect(editor.busy).toBe(false);
  });

  it("respects the edit guard unless explicitly unguarded", async () => {
    const { port } = fakeDoc({ refused: true });
    const editor = new PageEditor(port);
    const edit = vi.fn(async (input: string) => input);
    expect(await editor.apply(edit)).toBe(false);
    expect(edit).not.toHaveBeenCalled();
    expect(await editor.apply(edit, { guarded: false })).toBe(true);
  });
});
