import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocWorkspace } from "../doc-workspace";
import {
  ActiveDocument,
  DocumentSession,
  isMicrosoftPrintToPdf,
  uniqueTempName,
  type DocumentHost,
  type DocumentViewPort,
  type ParkedDocument,
  type ShownPdf,
  type ViewSnapshot,
} from "../document-session";
import { createMessages } from "../messages";
import { CommandError } from "../errors";
import type { RecoveredDocument } from "../recovery";
import type { Annotation, FormFieldValue } from "../models";

function makeSession() {
  const state = {
    annotations: [] as Annotation[],
    formFields: [] as FormFieldValue[],
  };
  const saveAnnotated = vi.fn(async () => {});
  const redact = vi.fn(async () => {});
  const encrypt = vi.fn(async () => {});
  let n = 0;
  const session = new DocumentSession(
    {
      annotations: () => state.annotations,
      formFields: () => state.formFields,
    },
    { saveAnnotated, redact, encrypt, tempPath: async (suffix) => `/tmp/${++n}-${suffix}` },
  );
  return { session, state, saveAnnotated, redact, encrypt };
}

const rect = { kind: "rect", page: 1 } as unknown as Annotation;

describe("DocumentSession.materialize", () => {
  it("returns the viewed file untouched when nothing is pending", async () => {
    const { session, saveAnnotated } = makeSession();
    session.opened("/docs/a.pdf", null);
    expect(await session.materialize()).toBe("/docs/a.pdf");
    expect(saveAnnotated).not.toHaveBeenCalled();
  });

  it("starts from the working copy, not the original, after page edits", async () => {
    const { session } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.replacedWorkingCopy("/tmp/pages.pdf");
    expect(await session.materialize()).toBe("/tmp/pages.pdf");
    expect(session.sourcePath).toBe("/docs/a.pdf");
  });

  it.each([
    ["annotations", (s: ReturnType<typeof makeSession>["state"]) => { s.annotations = [rect]; }],
    ["form values", (s: ReturnType<typeof makeSession>["state"]) => { s.formFields = [{ name: "f", value: "x" }]; }],
  ])("burns pending %s into a temp copy", async (_label, mutate) => {
    const { session, state, saveAnnotated } = makeSession();
    session.opened("/docs/a.pdf", "/tmp/display.pdf");
    mutate(state);
    const out = await session.materialize();
    expect(out).toBe("/tmp/1-current.pdf");
    expect(saveAnnotated).toHaveBeenCalledWith(
      "/tmp/display.pdf", out, state.annotations, state.formFields,
    );
  });

  it("throws when no document is open", async () => {
    const { session } = makeSession();
    await expect(session.materialize()).rejects.toThrow();
  });
});

describe("DocumentSession save targets", () => {
  it("saves back to the source by default and remembers Save As targets", async () => {
    const { session, saveAnnotated } = makeSession();
    session.opened("/docs/a.pdf", "/tmp/display.pdf");
    session.markDirty(true);
    expect(session.saveTarget).toBe("/docs/a.pdf");

    await session.saveTo("/docs/b.pdf");
    expect(saveAnnotated).toHaveBeenLastCalledWith("/tmp/display.pdf", "/docs/b.pdf", [], []);
    expect(session.saveTarget).toBe("/docs/b.pdf");
    expect(session.sourcePath).toBe("/docs/b.pdf");
    expect(session.isDirty).toBe(false);
  });

  it("forgets the previous Save As target when another file is opened", () => {
    const { session } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.saved("/docs/b.pdf");
    session.opened("/docs/c.pdf", null);
    expect(session.saveTarget).toBe("/docs/c.pdf");
  });
});

describe("DocumentSession after a save", () => {
  it("starts from the saved file, not the old working copy", async () => {
    const { session, state, saveAnnotated } = makeSession();
    session.opened("/docs/a.pdf", "/tmp/display.pdf");
    state.annotations = [rect];
    await session.saveTo("/docs/b.pdf");
    await session.materialize();
    expect(saveAnnotated).toHaveBeenLastCalledWith("/docs/b.pdf", "/tmp/1-current.pdf", [rect], []);
  });
});

describe("isMicrosoftPrintToPdf", () => {
  it("matches only the Microsoft virtual printer", () => {
    expect(isMicrosoftPrintToPdf("Microsoft Print to PDF")).toBe(true);
    expect(isMicrosoftPrintToPdf(" microsoft print to pdf ")).toBe(true);
    expect(isMicrosoftPrintToPdf("Adobe PDF")).toBe(false);
    expect(isMicrosoftPrintToPdf("PDFCreator")).toBe(false);
    expect(isMicrosoftPrintToPdf("HP LaserJet (PDF ready)")).toBe(false);
  });
});

describe("uniqueTempName", () => {
  it("never returns the same name twice", () => {
    const a = uniqueTempName("C:\\Temp\\", "p42", "pages-x.pdf");
    const b = uniqueTempName("C:\\Temp\\", "p42", "pages-x.pdf");
    expect(a).not.toBe(b);
    expect(a.startsWith("C:\\Temp\\ezreader-p42-")).toBe(true);
    expect(a.endsWith("-pages-x.pdf")).toBe(true);
    expect(uniqueTempName("/tmp", "p42", "x.pdf").startsWith("/tmp/ezreader-p42-")).toBe(true);
  });
});

describe("DocumentSession redaction", () => {
  const blackout = { kind: "redact", page: 2, x: 10, y: 20, width: 30, height: 40 } as Annotation;

  it("redacts the base first, then writes the other edits on top, never storing the redaction", async () => {
    const { session, state, saveAnnotated, redact } = makeSession();
    session.opened("/docs/a.pdf", null);
    state.annotations = [rect, blackout];
    expect(session.hasRedactions()).toBe(true);

    await session.saveTo("/docs/a.pdf");

    expect(redact).toHaveBeenCalledWith("/docs/a.pdf", "/tmp/1-redacted.pdf", [blackout]);
    expect(saveAnnotated).toHaveBeenCalledWith("/tmp/1-redacted.pdf", "/docs/a.pdf", [rect], []);
  });

  it("applies redactions to exported copies too", async () => {
    const { session, state, redact } = makeSession();
    session.opened("/docs/a.pdf", null);
    state.annotations = [blackout];
    await session.materialize();
    expect(redact).toHaveBeenCalledTimes(1);
  });

  it("does not redact when there is nothing to black out", async () => {
    const { session, state, redact } = makeSession();
    session.opened("/docs/a.pdf", null);
    state.annotations = [rect];
    expect(session.hasRedactions()).toBe(false);
    await session.saveTo("/docs/b.pdf");
    expect(redact).not.toHaveBeenCalled();
  });
});

describe("DocumentSession password", () => {
  it("a protected document can be neither saved nor copied", async () => {
    const { session, saveAnnotated, encrypt } = makeSession();
    session.opened("/docs/a.pdf", "/tmp/plain.pdf", "secret");
    expect(session.isProtected).toBe(true);
    await expect(session.saveTo("/docs/a.pdf")).rejects.toThrow(/protected/);
    await expect(session.materialize()).rejects.toThrow(/protected/);
    expect(saveAnnotated).not.toHaveBeenCalled();
    expect(encrypt).not.toHaveBeenCalled();
  });

  it("unlocks only with the file's password, then saves without one", async () => {
    const { session, encrypt } = makeSession();
    session.opened("/docs/a.pdf", "/tmp/plain.pdf", "secret");
    expect(session.unlock("wrong")).toBe(false);
    expect(session.isProtected).toBe(true);
    expect(session.unlock("secret")).toBe(true);
    expect(session.isProtected).toBe(false);
    expect(session.isDirty).toBe(true);
    await session.saveTo("/docs/a.pdf");
    expect(encrypt).not.toHaveBeenCalled();
    expect(session.basePath).toBe("/docs/a.pdf");
  });

  it("a chosen password is applied by the next save, which locks the document", async () => {
    const { session, encrypt, saveAnnotated } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.protect("secret");
    expect(session.hasPendingPassword).toBe(true);
    expect(session.isProtected).toBe(false);
    await session.saveTo("/docs/b.pdf");
    const plain = (saveAnnotated.mock.calls[0] as unknown[])[1];
    expect(encrypt).toHaveBeenCalledWith(plain, "/docs/b.pdf", "secret");
    expect(session.basePath).toBe(plain);
    expect(session.isProtected).toBe(true);
    expect(session.filePassword).toBe("secret");
    expect(session.hasPendingPassword).toBe(false);
  });

  it("a cancelled password is not applied", async () => {
    const { session, encrypt } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.protect("secret");
    session.protect(null);
    await session.saveTo("/docs/b.pdf");
    expect(encrypt).not.toHaveBeenCalled();
    expect(session.isProtected).toBe(false);
  });

  it("can leave annotations out but still applies redactions", async () => {
    const { session, state, saveAnnotated, redact } = makeSession();
    session.opened("/docs/a.pdf", null);
    state.annotations = [rect, { kind: "redact", page: 1 } as unknown as Annotation];
    await session.materialize({ annotations: false });
    expect(redact).toHaveBeenCalled();
    expect((saveAnnotated.mock.calls[0] as unknown[])[2]).toEqual([]);
  });
});

describe("DocumentSession naming (rename in the title bar, Save / Save As)", () => {
  it("shows the file's own name until one is typed", () => {
    const { session } = makeSession();
    expect(session.displayName).toBeNull();
    session.opened("/docs/report.pdf", null);
    expect(session.displayName).toBe("report.pdf");
    expect(session.needsSave).toBe(false);
  });

  it("keeps the extension, refuses unusable names, and typing the name back cancels", () => {
    const { session } = makeSession();
    session.opened("C:\\docs\\report.pdf", null);
    expect(session.rename("Q3 report")).toBe(true);
    expect(session.pendingName).toBe("Q3 report.pdf");
    expect(session.displayName).toBe("Q3 report.pdf");
    expect(session.needsSave).toBe(true);
    expect(session.rename("bad:name")).toBe(false);
    expect(session.pendingName).toBe("Q3 report.pdf");
    session.rename("report");
    expect(session.pendingName).toBeNull();
  });

  it("a plain Save writes in place, then renames to the pending name", () => {
    const { session } = makeSession();
    session.opened("C:\\docs\\report.pdf", null);
    expect(session.planSave(false)).toEqual({ dialog: null, renameTo: null });
    session.rename("final");
    expect(session.planSave(false)).toEqual({ dialog: null, renameTo: "C:\\docs\\final.pdf" });
  });

  it("Save As suggests the pending name and then forgets it", () => {
    const { session } = makeSession();
    session.opened("/docs/report.pdf", null);
    session.rename("final");
    expect(session.planSave(true)).toEqual({ dialog: "/docs/final.pdf", renameTo: null });
    session.savedAs();
    expect(session.pendingName).toBeNull();
  });

  it("a copy never saved always asks where to save", () => {
    const { session } = makeSession();
    session.opened("/tmp/dragged.pdf", null);
    session.markUnsavedCopy();
    expect(session.planSave(false)).toEqual({ dialog: "/tmp/dragged.pdf", renameTo: null });
    session.savedAs();
    expect(session.planSave(false).dialog).toBeNull();
  });

  it("a copy never saved can suggest another folder, keeping a typed name", () => {
    const { session } = makeSession();
    session.opened("/tmp/ezreader-window-new-1/Scan.pdf", null);
    session.markUnsavedCopy("/pics/Scan.pdf");
    expect(session.planSave(false)).toEqual({ dialog: "/pics/Scan.pdf", renameTo: null });
    session.rename("Invoice");
    expect(session.planSave(false)).toEqual({ dialog: "/pics/Invoice.pdf", renameTo: null });
    session.savedAs();
    expect(session.planSave(false).dialog).toBeNull();
    expect(session.planSave(true).dialog).toBe("/tmp/ezreader-window-new-1/Scan.pdf");
  });

  it("opening a document drops the pending name and the unsaved-copy flag", () => {
    const { session } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.rename("b");
    session.markUnsavedCopy();
    session.opened("/docs/c.pdf", null);
    expect(session.pendingName).toBeNull();
    expect(session.planSave(false).dialog).toBeNull();
  });

  it("a failed rename keeps the file's name", () => {
    const { session } = makeSession();
    session.opened("/docs/a.pdf", null);
    session.rename("b");
    session.renameFailed();
    expect(session.displayName).toBe("a.pdf");
  });
});

function makeActiveDocumentHarness() {
  let tempSeq = 0;
  const files = new Map<string, { pages: number; password: string | null; annotations: Annotation[]; forms: FormFieldValue[] }>();
  const putFile = (path: string, opts: { pages?: number; password?: string | null; annotations?: Annotation[] } = {}) => {
    files.set(path, {
      pages: opts.pages ?? 4,
      password: opts.password ?? null,
      annotations: opts.annotations ?? [],
      forms: [],
    });
  };

  const viewState = {
    loaded: false,
    shownPath: null as string | null,
    pageCount: 0,
    currentPage: 1,
    scale: 1,
    fitMode: "none" as ViewSnapshot["fitMode"],
    scrollTop: 0,
    scrollLeft: 0,
    readOnly: false,
    locked: false,
    saving: false,
    flashes: [] as ("ok" | "error")[],
    allowed: true,
    selection: [] as number[],
    sidebarBusy: false,
    title: null as string | null,
    dirty: false,
    overlaysSynced: 0,
    onDirtyExtra: null as (() => void) | null,
    sources: [] as (string | null)[],
    bookmarks: [] as number[],
    signatureAnswer: true,
  };

  const toasts: { text: string; isError: boolean }[] = [];
  let nextSaveDialog: string | null = null;
  let nextConfirm = true;
  let nextUnsavedChoice: "save" | "discard" | "cancel" = "save";
  const openPasswords: string[] = [];
  let currentPasswordPrompt: string | null = null;
  let newPasswordPrompt: string | null = null;
  let readOnlyRefusedCb: (() => void) | null = null;

  const host: DocumentHost = {
    tempPath: async (suffix) => `/tmp/${++tempSeq}-${suffix}`,
    openForDisplay: vi.fn(async (input: string, workingCopy: string): Promise<ShownPdf> => {
      const entry = files.get(input);
      if (!entry) throw new Error(`ENOENT: ${input}`);
      if (entry.password) throw new Error("PasswordException: Need a password");
      if (entry.annotations.length > 0) {
        files.set(workingCopy, { pages: entry.pages, password: null, annotations: [], forms: [...entry.forms] });
        return { annotations: [...entry.annotations], workingCopy: true };
      }
      return { annotations: [], workingCopy: false };
    }),
    saveAnnotated: vi.fn(async (input, output, annotations, formFields) => {
      const src = files.get(input) ?? { pages: 1, password: null, annotations: [], forms: [] };
      files.set(output, { pages: src.pages, password: null, annotations: [...annotations], forms: [...formFields] });
    }),
    redact: vi.fn(async (input, output) => {
      const src = files.get(input) ?? { pages: 1, password: null, annotations: [], forms: [] };
      files.set(output, { pages: src.pages, password: null, annotations: [], forms: [...src.forms] });
    }),
    encrypt: vi.fn(async (input, output, password) => {
      const src = files.get(input) ?? { pages: 1, password: null, annotations: [], forms: [] };
      files.set(output, { ...src, password });
    }),
    decrypt: vi.fn(async (input, output, password) => {
      const src = files.get(input);
      if (!src) throw new Error(`ENOENT: ${input}`);
      if (src.password !== password) throw new CommandError("wrong-password", "Wrong password");
      files.set(output, { ...src, password: null });
    }),
    renameFile: vi.fn(async (from, to) => {
      if (files.has(to)) throw new CommandError("exists", "Already exists");
      const src = files.get(from);
      if (!src) throw new Error(`ENOENT: ${from}`);
      files.delete(from);
      files.set(to, src);
    }),
    savePdfDialog: vi.fn(async () => nextSaveDialog),
    saveRecovery: vi.fn(async () => {}),
    clearRecovery: vi.fn(async () => {}),
    picturesToNewPdf: vi.fn(async (paths, title) => {
      const out = `/tmp/pics-${title}`;
      putFile(out, { pages: paths.length });
      return out;
    }),
    rearrangePages: vi.fn(async (input, output, slots) => {
      const src = files.get(input) ?? { pages: 1, password: null, annotations: [], forms: [] };
      files.set(output, { ...src, pages: slots.length });
    }),
    pageCountOf: vi.fn(async (path) => files.get(path)?.pages ?? 1),
    readPicture: vi.fn(async () => ({ data: "base64img" })),
    askUnsaved: vi.fn(async () => nextUnsavedChoice),
    passwords: {
      askToOpen: vi.fn(async (_name, check) => {
        for (const pw of openPasswords) {
          if (await check(pw)) return true;
        }
        return false;
      }),
      askCurrent: vi.fn(async (check) => currentPasswordPrompt !== null && check(currentPasswordPrompt)),
      askNew: vi.fn(async () => newPasswordPrompt),
    },
    messages: createMessages(() => "en"),
    ui: {
      notify: (text, isError = false) => { toasts.push({ text, isError }); },
      ask: vi.fn(async () => nextConfirm),
    },
  };

  const view: DocumentViewPort = {
    toolbar: {
      allowed: () => viewState.allowed,
      setSaving: (on) => { viewState.saving = on; },
      flashSave: (state) => { viewState.flashes.push(state); },
      setReadOnly: (on) => { viewState.readOnly = on; },
      onReadOnlyRefused: (cb) => { readOnlyRefusedCb = cb; },
    },
    showProtected: (on) => { viewState.locked = on; },
    isLoaded: () => viewState.loaded,
    pageCount: () => viewState.pageCount,
    currentPage: () => viewState.currentPage,
    goToPage: (page) => { viewState.currentPage = page; },
    loadViewer: async (displayPath, reload) => {
      const entry = files.get(displayPath);
      if (!entry) throw new Error(`ENOENT: ${displayPath}`);
      viewState.shownPath = displayPath;
      viewState.loaded = true;
      viewState.pageCount = entry.pages;
      if (!reload) viewState.currentPage = 1;
    },
    closeViewer: async () => {
      viewState.loaded = false;
      viewState.shownPath = null;
      viewState.pageCount = 0;
      viewState.currentPage = 1;
    },
    dropSelection: () => {},
    cancelPlacement: () => {},
    syncOverlays: () => { viewState.overlaysSynced += 1; },
    captureView: () => ({
      scale: viewState.scale,
      fitMode: viewState.fitMode,
      page: viewState.currentPage,
      scrollTop: viewState.scrollTop,
      scrollLeft: viewState.scrollLeft,
    }),
    restoreView: async (s) => {
      viewState.scale = s.scale;
      viewState.fitMode = s.fitMode;
      viewState.currentPage = s.page;
      viewState.scrollTop = s.scrollTop;
      viewState.scrollLeft = s.scrollLeft;
    },
    afterOpen: async () => {},
    refreshInfo: async () => {},
    setPageSelection: (pages) => { viewState.selection = pages; },
    setSidebarBusy: (busy) => { viewState.sidebarBusy = busy; },
    onDirtyChange: (dirty, displayName) => {
      viewState.dirty = dirty;
      viewState.title = displayName;
      viewState.onDirtyExtra?.();
    },
    onSourceChange: (path) => { viewState.sources.push(path); },
    showBookmarks: (pages) => { viewState.bookmarks = pages; },
    confirmBreakingSignatures: async () => viewState.signatureAnswer,
  };

  const doc = new ActiveDocument(host, view);
  return {
    doc,
    host,
    view,
    files,
    putFile,
    viewState,
    toasts,
    setSaveDialog: (p: string | null) => { nextSaveDialog = p; },
    setConfirm: (v: boolean) => { nextConfirm = v; },
    setUnsavedChoice: (c: "save" | "discard" | "cancel") => { nextUnsavedChoice = c; },
    queueOpenPasswords: (...pws: string[]) => { openPasswords.splice(0, openPasswords.length, ...pws); },
    setCurrentPasswordPrompt: (pw: string | null) => { currentPasswordPrompt = pw; },
    setNewPasswordPrompt: (pw: string | null) => { newPasswordPrompt = pw; },
    triggerReadOnlyRefused: () => readOnlyRefusedCb?.(),
  };
}

describe("ActiveDocument lifecycle", () => {
  it("opens, annotates, fills forms, and saves in place or via Save As", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 3, annotations: [rect] });

    await h.doc.openPdf("/docs/report.pdf");
    expect(h.doc.isOpen).toBe(true);
    expect(h.doc.displayName).toBe("report.pdf");
    expect(h.doc.isDirty).toBe(false);
    expect(h.doc.annotations.all()).toEqual([rect]);

    const note = { kind: "rect", page: 2, x: 5, y: 5, width: 20, height: 20 } as unknown as Annotation;
    h.doc.annotations.add(note);
    h.doc.setFormValue("author", "Alex");
    expect(h.doc.isDirty).toBe(true);

    await h.doc.save(false);
    expect(h.doc.isDirty).toBe(false);
    expect(h.files.get("/docs/report.pdf")?.annotations).toEqual([rect, note]);
    expect(h.files.get("/docs/report.pdf")?.forms).toEqual([{ name: "author", value: "Alex" }]);
    expect(h.viewState.flashes).toEqual(["ok"]);

    h.setSaveDialog("/docs/copy.pdf");
    await h.doc.save(true);
    expect(h.doc.sourcePath).toBe("/docs/copy.pdf");
    expect(h.doc.displayName).toBe("copy.pdf");
    expect(h.files.has("/docs/copy.pdf")).toBe(true);
  });

  it("saves the page change that was still running when the user pressed Save", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 3 });
    await h.doc.openPdf("/docs/report.pdf");
    const rearrange = h.host.rearrangePages;
    let finish = () => {};
    h.host.rearrangePages = async (...args) => {
      await new Promise<void>((done) => { finish = done; });
      return rearrange(...args);
    };

    const deleting = h.doc.deletePages([1]);
    const saving = h.doc.save(false);
    await new Promise((done) => setTimeout(done, 10));
    expect(h.viewState.flashes).toEqual([]);
    finish();
    await Promise.all([deleting, saving]);

    expect(h.files.get("/docs/report.pdf")?.pages).toBe(2);
    expect(h.doc.isDirty).toBe(false);
  });

  it("takes no page change while a save writes the file", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 3 });
    await h.doc.openPdf("/docs/report.pdf");
    h.doc.setFormValue("author", "Alex");
    const write = h.host.saveAnnotated;
    let finish: (() => void) | null = null;
    h.host.saveAnnotated = async (...args) => {
      await new Promise<void>((done) => { finish = done; });
      return write(...args);
    };
    const saving = h.doc.save(false);
    await vi.waitFor(() => expect(finish).not.toBeNull());
    expect(h.viewState.sidebarBusy).toBe(true);
    expect(await h.doc.deletePages([1])).toBe("skipped");
    h.host.saveAnnotated = write;
    finish!();
    await saving;
    expect(h.viewState.sidebarBusy).toBe(false);
    expect(h.files.get("/docs/report.pdf")?.pages).toBe(3);
    expect(await h.doc.deletePages([1])).toBe("done");
  });

  it("renames in place on Save, preserves page, and recovers cleanly when target exists", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/draft.pdf", { pages: 5 });
    h.putFile("/docs/taken.pdf", { pages: 2 });

    await h.doc.openPdf("/docs/draft.pdf");
    h.viewState.currentPage = 4;
    expect(h.doc.rename("taken")).toBe(true);
    expect(h.doc.isDirty).toBe(true);

    await h.doc.save(false);
    expect(h.doc.sourcePath).toBe("/docs/draft.pdf");
    expect(h.doc.displayName).toBe("draft.pdf");
    expect(h.doc.isDirty).toBe(false);
    expect(h.toasts.at(-1)?.isError).toBe(true);

    expect(h.doc.rename("final")).toBe(true);
    await h.doc.save(false);
    expect(h.doc.sourcePath).toBe("/docs/final.pdf");
    expect(h.doc.displayName).toBe("final.pdf");
    expect(h.viewState.currentPage).toBe(4);
    expect(h.files.has("/docs/draft.pdf")).toBe(false);
    expect(h.files.has("/docs/final.pdf")).toBe(true);
  });

  it("asks confirmation before burning redactions and reloads at the current page", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/secret.pdf", { pages: 6 });
    await h.doc.openPdf("/docs/secret.pdf");
    h.viewState.currentPage = 5;

    const blackout = { kind: "redact", page: 5, x: 0, y: 0, width: 50, height: 15 } as Annotation;
    h.doc.annotations.add(blackout);

    h.setConfirm(false);
    await h.doc.save(false);
    expect(h.host.redact).not.toHaveBeenCalled();
    expect(h.doc.isDirty).toBe(true);

    h.setConfirm(true);
    await h.doc.save(false);
    expect(h.host.redact).toHaveBeenCalledTimes(1);
    expect(h.doc.isDirty).toBe(false);
    expect(h.viewState.currentPage).toBe(5);
  });

  it("retries encrypted PDFs via password prompt, enforces read-only protection, unlocks, and re-protects", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/locked.pdf", { pages: 2, password: "open-sesame" });
    h.queueOpenPasswords("wrong-pass", "open-sesame");

    await h.doc.openPdf("/docs/locked.pdf");
    expect(h.doc.isOpen).toBe(true);
    expect(h.doc.isProtected).toBe(true);
    expect(h.viewState.readOnly).toBe(true);
    expect(h.viewState.locked).toBe(true);

    h.doc.setFormValue("field", "blocked");
    expect(h.doc.formValues.size).toBe(0);
    h.triggerReadOnlyRefused();
    expect(h.toasts.at(-1)?.isError).toBe(true);

    h.setCurrentPasswordPrompt("open-sesame");
    await h.doc.editPassword();
    expect(h.doc.isProtected).toBe(false);
    expect(h.viewState.readOnly).toBe(false);
    expect(h.doc.isDirty).toBe(true);

    await h.doc.save(false);
    expect(h.files.get("/docs/locked.pdf")?.password).toBeNull();

    h.setNewPasswordPrompt("new-secret");
    await h.doc.editPassword();
    expect(h.viewState.locked).toBe(true);
    await h.doc.save(false);
    expect(h.doc.isProtected).toBe(true);
    expect(h.files.get("/docs/locked.pdf")?.password).toBe("new-secret");
  });

  it("creates an unsaved PDF from pictures and prompts for a destination on plain Save", async () => {
    const h = makeActiveDocumentHarness();
    await h.doc.openPictures(["/pics/scan1.png", "/pics/scan2.png"]);
    expect(h.doc.isOpen).toBe(true);
    expect(h.doc.isUnsavedCopy).toBe(true);
    expect(h.doc.isDirty).toBe(true);

    h.setSaveDialog("/pics/Scans.pdf");
    await h.doc.save(false);
    expect(h.host.savePdfDialog).toHaveBeenCalledTimes(1);
    expect(h.doc.isUnsavedCopy).toBe(false);
    expect(h.doc.sourcePath).toBe("/pics/Scans.pdf");
    expect(h.doc.isDirty).toBe(false);
  });

  it("prioritizes annotation undo/redo before page-history undo/redo", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/pages.pdf", { pages: 3 });
    await h.doc.openPdf("/docs/pages.pdf");

    await h.doc.deletePages([2]);
    expect(h.viewState.pageCount).toBe(2);

    h.doc.annotations.add(rect);
    expect(h.doc.annotations.all()).toHaveLength(1);

    await h.doc.undoRedo(false);
    expect(h.doc.annotations.all()).toHaveLength(0);
    expect(h.viewState.pageCount).toBe(2);

    await h.doc.undoRedo(false);
    expect(h.viewState.pageCount).toBe(3);

    await h.doc.undoRedo(true);
    expect(h.viewState.pageCount).toBe(2);
  });

  it("stays saved and keeps the redo of the pages when an annotation ends up the same", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/pages.pdf", { pages: 3, annotations: [rect] });
    await h.doc.openPdf("/docs/pages.pdf");
    const touch = () => {
      const ann = h.doc.annotations.all()[0]!;
      h.doc.annotations.edit(ann, () => { ann.page = 1; });
    };
    touch();
    expect(h.doc.isDirty).toBe(false);

    await h.doc.deletePages([2]);
    await h.doc.undoRedo(false);
    expect(h.viewState.pageCount).toBe(3);
    touch();
    await h.doc.undoRedo(true);
    expect(h.viewState.pageCount).toBe(2);
  });

  it("parks, switches, transfers, and settles tabs inside DocWorkspace", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/one.pdf", { pages: 4 });
    h.putFile("/docs/two.pdf", { pages: 2 });

    const docs = new DocWorkspace<ParkedDocument>(
      h.doc.asWorkspaceSource(),
      { render: () => {}, dirtyChanged: () => {} },
      (a, b) => a === b,
    );
    h.viewState.onDirtyExtra = () => docs.sync();

    await docs.openFile(() => h.doc.openPdf("/docs/one.pdf"), "one.pdf");
    h.viewState.currentPage = 3;
    h.doc.setFormValue("note", "tab-one");
    const firstId = docs.active!.id;

    await docs.openFile(() => h.doc.openPdf("/docs/two.pdf"), "two.pdf");
    const secondId = docs.active!.id;
    expect(docs.count).toBe(2);
    expect(h.doc.sourcePath).toBe("/docs/two.pdf");
    expect(h.doc.formValues.size).toBe(0);

    const parkedOne = docs.files.find((t) => t.id === firstId)!.parked;
    expect(parkedOne?.view.page).toBe(3);

    await docs.switchTo(firstId);
    expect(h.doc.sourcePath).toBe("/docs/one.pdf");
    expect(h.viewState.currentPage).toBe(3);
    expect(h.doc.formValues.get("note")).toBe("tab-one");

    const transfer = await h.doc.toTransfer();
    expect(transfer.args.dirty).toBe(true);
    expect(transfer.args.savePath).toBe("/docs/one.pdf");
    expect(transfer.args.page).toBe(3);

    h.setUnsavedChoice("cancel");
    await docs.close(firstId);
    expect(docs.count).toBe(2);

    h.setUnsavedChoice("save");
    await docs.close(firstId);
    expect(docs.count).toBe(1);
    expect(docs.active?.id).toBe(secondId);
    expect(h.files.get("/docs/one.pdf")?.forms).toEqual([{ name: "note", value: "tab-one" }]);
  });
});

describe("ActiveDocument bookmarks and source", () => {
  const stored = new Map<string, string>();

  beforeEach(() => {
    stored.clear();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => stored.get(k) ?? null,
      setItem: (k: string, v: string) => { stored.set(k, v); },
      removeItem: (k: string) => { stored.delete(k); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const saved = (path: string): unknown => JSON.parse(stored.get(`ezreader.pdf.marks:${path}`) ?? "[]");

  it("comes back to the last page read, for protected files too", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/long.pdf", { pages: 40 });
    h.putFile("/docs/secret.pdf", { pages: 9, password: "pw" });
    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(1);
    h.viewState.currentPage = 12;
    h.doc.rememberPlace();
    h.viewState.currentPage = 14;
    await h.doc.openPdf("/docs/secret.pdf", "pw");
    expect(h.viewState.currentPage).toBe(1);
    h.viewState.currentPage = 5;
    await h.doc.close();

    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(14);
    await h.doc.openPdf("/docs/secret.pdf", "pw");
    expect(h.viewState.currentPage).toBe(5);

    h.putFile("/docs/long.pdf", { pages: 3 });
    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(3);
  });

  it("does not take the first page shown while a file loads for the place of the reader", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/long.pdf", { pages: 40 });
    h.putFile("/docs/other.pdf", { pages: 2 });
    await h.doc.openPdf("/docs/long.pdf");
    h.viewState.currentPage = 12;
    const load = h.view.loadViewer;
    h.view.loadViewer = async (...args) => { await load(...args); h.doc.rememberPlace(); };
    await h.doc.openPdf("/docs/other.pdf");
    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(12);
  });

  it("keeps the page reached while the window still adjusts to the document", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/long.pdf", { pages: 40 });
    h.view.afterOpen = async () => { h.viewState.currentPage = 7; h.doc.rememberPlace(); };
    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(7);
    h.view.afterOpen = async () => { expect(h.viewState.currentPage).toBe(7); };
    await h.doc.close();
    await h.doc.openPdf("/docs/long.pdf");
    expect(h.viewState.currentPage).toBe(7);
  });

  it("follows the page of a tab that moves to another window, even page 1", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/long.pdf", { pages: 40 });
    await h.doc.openPdf("/docs/long.pdf");
    h.viewState.currentPage = 12;
    h.doc.rememberPlace();
    await h.doc.openTransferred({ filePath: "/docs/long.pdf", shouldPrint: false, page: 1 });
    expect(h.viewState.currentPage).toBe(1);
  });

  it("knows the real name and file of a moved tab while the window still adjusts to the document", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/tmp/current.pdf");
    let shown: unknown = null;
    h.view.afterOpen = async () => { shown = [h.doc.displayName, h.doc.saveTarget, h.doc.isDirty]; };
    await h.doc.openTransferred({ filePath: "/tmp/current.pdf", shouldPrint: false, dirty: true, savePath: "/docs/long.pdf" });
    expect(shown).toEqual(["long.pdf", "/docs/long.pdf", true]);
  });

  it("shows the saved bookmarks and names the source on the first open", async () => {
    stored.set("ezreader.pdf.marks:/docs/a.pdf", "[2]");
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/a.pdf", { pages: 3 });
    await h.doc.openPdf("/docs/a.pdf");
    expect(h.viewState.bookmarks).toEqual([2]);
    expect(h.viewState.sources.at(-1)).toBe("/docs/a.pdf");
    h.doc.toggleBookmark(3);
    expect(saved("/docs/a.pdf")).toEqual([2, 3]);
  });

  it("names the protected file, not its unlocked copy", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/secret.pdf", { pages: 3, password: "pw" });
    await h.doc.openPdf("/docs/secret.pdf", "pw");
    expect(h.viewState.sources.at(-1)).toBe("/docs/secret.pdf");
  });

  it("keeps a bookmark on its page through moves, deletions and undo", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/a.pdf", { pages: 4 });
    await h.doc.openPdf("/docs/a.pdf");
    h.doc.toggleBookmark(3);
    await h.doc.movePages([3], 0);
    expect(h.viewState.bookmarks).toEqual([1]);
    expect(saved("/docs/a.pdf")).toEqual([3]);
    await h.doc.deletePages([1]);
    expect(h.viewState.bookmarks).toEqual([]);
    await h.doc.undoRedo(false);
    expect(h.viewState.bookmarks).toEqual([1]);
    await h.doc.undoRedo(false);
    expect(h.viewState.bookmarks).toEqual([3]);
  });

  it("writes moved bookmarks only when the document is saved", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/a.pdf", { pages: 4 });
    await h.doc.openPdf("/docs/a.pdf");
    h.doc.toggleBookmark(3);
    await h.doc.insertBlank(0, 595, 842);
    h.doc.toggleBookmark(1);
    expect(saved("/docs/a.pdf")).toEqual([3]);
    await h.doc.save(false);
    expect(saved("/docs/a.pdf")).toEqual([1, 4]);
  });

  it("takes the bookmarks along on Save As and rename", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/a.pdf", { pages: 4 });
    await h.doc.openPdf("/docs/a.pdf");
    h.doc.toggleBookmark(2);
    h.setSaveDialog("/docs/b.pdf");
    await h.doc.save(true);
    expect(saved("/docs/a.pdf")).toEqual([2]);
    expect(saved("/docs/b.pdf")).toEqual([2]);
    h.doc.rename("c");
    await h.doc.save(false);
    expect(saved("/docs/b.pdf")).toEqual([]);
    expect(h.viewState.bookmarks).toEqual([2]);
    expect(h.viewState.sources.at(-1)).toBe("/docs/c.pdf");
  });

  it("restores bookmarks and source with a parked tab, and forgets them on close", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/a.pdf", { pages: 4 });
    await h.doc.openPdf("/docs/a.pdf");
    h.doc.toggleBookmark(3);
    await h.doc.movePages([3], 0);
    const parked = h.doc.park()!;
    h.doc.asWorkspaceSource().clear();
    expect(h.viewState.bookmarks).toEqual([]);
    expect(h.viewState.sources.at(-1)).toBeNull();
    await h.doc.restoreParked(parked);
    expect(h.viewState.bookmarks).toEqual([1]);
    expect(h.viewState.sources.at(-1)).toBe("/docs/a.pdf");
    await h.doc.close();
    expect(h.viewState.bookmarks).toEqual([]);
    expect(h.viewState.sources.at(-1)).toBeNull();
  });

  it("asks before every save that breaks a signature, also when closing", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/signed.pdf", { pages: 1 });
    await h.doc.openPdf("/docs/signed.pdf");
    h.doc.annotations.add(rect);
    h.viewState.signatureAnswer = false;
    await h.doc.save(false);
    expect(h.host.saveAnnotated).not.toHaveBeenCalled();
    h.setUnsavedChoice("save");
    expect(await h.doc.settleUnsaved()).toBe(false);
    expect(h.host.saveAnnotated).not.toHaveBeenCalled();
    h.setSaveDialog("/docs/copy.pdf");
    await h.doc.save(true);
    expect(h.files.has("/docs/copy.pdf")).toBe(true);
  });
});

describe("ActiveDocument recovery copy", () => {
  const blackout = { kind: "redact", page: 2, x: 0, y: 0, width: 50, height: 15 } as Annotation;
  const lastCopy = (h: ReturnType<typeof makeActiveDocumentHarness>) => {
    const [key, base, name, savePath, state] = vi.mocked(h.host.saveRecovery).mock.lastCall!;
    return { key, base, name, savePath, state };
  };
  const recovered = (h: ReturnType<typeof makeActiveDocumentHarness>, sourceUnchanged = true): RecoveredDocument => {
    const { name, savePath, state } = lastCopy(h);
    return { filePath: `/tmp/ezreader-window-new-1/${name}`, name, savePath, sourceUnchanged, state };
  };

  async function changed() {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 6, annotations: [rect] });
    await h.doc.openPdf("/docs/report.pdf");
    h.viewState.currentPage = 4;
    h.doc.annotations.add(blackout);
    h.doc.setFormValue("author", "Alex");
    await h.doc.secureChanges();
    return h;
  }

  it("holds the marks, form values and page, without applying the redactions", async () => {
    const h = await changed();
    expect(lastCopy(h)).toMatchObject({
      name: "report.pdf",
      savePath: "/docs/report.pdf",
      state: { page: 4, annotations: [rect, blackout], forms: [["author", "Alex"]] },
    });
    expect(h.host.redact).not.toHaveBeenCalled();
    expect(h.host.saveAnnotated).not.toHaveBeenCalled();
  });

  it("goes away once the document is saved", async () => {
    const h = await changed();
    const { key } = lastCopy(h);
    await h.doc.save(false);
    await h.doc.secureChanges();
    expect(h.host.clearRecovery).toHaveBeenCalledWith(key);
  });

  it("follows its document from tab to tab", async () => {
    const h = await changed();
    const { key } = lastCopy(h);
    const tabs = h.doc.asWorkspaceSource();
    const parked = h.doc.park()!;
    tabs.clear();
    h.putFile("/docs/other.pdf");
    await h.doc.openPdf("/docs/other.pdf");
    h.doc.annotations.add(rect);
    await h.doc.secureChanges();
    expect(lastCopy(h).key).not.toBe(key);
    expect(h.host.clearRecovery).not.toHaveBeenCalled();
    tabs.drop();
    await h.doc.restoreParked(parked);
    await h.doc.secureChanges();
    expect(h.host.clearRecovery).toHaveBeenCalledTimes(1);
    expect(lastCopy(h).key).toBe(key);
    await h.doc.forgetRecovery();
    expect(h.host.clearRecovery).toHaveBeenLastCalledWith(key);
  });

  it("is never made while a password is involved", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/locked.pdf", { password: "pw" });
    h.queueOpenPasswords("pw");
    h.setCurrentPasswordPrompt("pw");
    await h.doc.openPdf("/docs/locked.pdf");
    await h.doc.editPassword();
    h.doc.annotations.add(rect);
    await h.doc.secureChanges();
    expect(h.doc.isUnlocked).toBe(true);
    expect(h.host.saveRecovery).not.toHaveBeenCalled();
    expect((await h.doc.toTransfer()).args.unlocked).toBe(true);

    await h.doc.save(false);
    h.doc.annotations.add(rect);
    await h.doc.secureChanges();
    expect(h.host.saveRecovery).toHaveBeenCalledTimes(1);

    h.setNewPasswordPrompt("new");
    await h.doc.editPassword();
    await h.doc.secureChanges();
    expect(h.host.clearRecovery).toHaveBeenCalledTimes(1);
  });

  it("keeps a password that waits for a save when the tab moves to another window", async () => {
    const from = makeActiveDocumentHarness();
    from.putFile("/docs/report.pdf");
    await from.doc.openPdf("/docs/report.pdf");
    from.setNewPasswordPrompt("secret");
    await from.doc.editPassword();
    const { args } = await from.doc.toTransfer();

    const to = makeActiveDocumentHarness();
    to.putFile(args.filePath!);
    await to.doc.openTransferred(args);
    await to.doc.secureChanges();
    expect(to.host.saveRecovery).not.toHaveBeenCalled();
    await to.doc.save(false);
    expect(to.host.encrypt).toHaveBeenCalledWith(expect.any(String), "/docs/report.pdf", "secret");
  });

  it("stays off after an unlocked document moves to another window", async () => {
    const h = makeActiveDocumentHarness();
    h.putFile("/tmp/current.pdf");
    await h.doc.openTransferred({ filePath: "/tmp/current.pdf", shouldPrint: false, dirty: true, savePath: "/docs/locked.pdf", unlocked: true });
    await h.doc.secureChanges();
    expect(h.host.saveRecovery).not.toHaveBeenCalled();
  });

  it("brings the document back unsaved, on its page, and saves over the original", async () => {
    const before = await changed();
    expect(before.doc.rename("final")).toBe(true);
    await before.doc.secureChanges();
    const copy = recovered(before);

    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 6 });
    h.putFile(copy.filePath, { pages: 6 });
    expect(await h.doc.openRecovered(copy)).toBe(true);
    expect(h.doc.annotations.all()).toEqual([rect, blackout]);
    expect([...h.doc.formValues]).toEqual([["author", "Alex"]]);
    expect(h.doc.isDirty).toBe(true);
    expect(h.doc.displayName).toBe("final.pdf");
    expect(h.doc.saveTarget).toBe("/docs/report.pdf");
    expect(h.viewState.currentPage).toBe(4);
    expect(h.host.saveRecovery).toHaveBeenCalledTimes(1);
  });

  it("is done with the old copy when the user saves before the new one is written", async () => {
    const copy = recovered(await changed());
    const h = makeActiveDocumentHarness();
    h.putFile("/docs/report.pdf", { pages: 6 });
    h.putFile(copy.filePath, { pages: 6 });
    h.view.afterOpen = () => h.doc.save(false);
    expect(await h.doc.openRecovered(copy)).toBe(true);
    expect(h.doc.isDirty).toBe(false);
  });

  it("asks where to save when the original changed in the meantime", async () => {
    const copy = recovered(await changed(), false);
    const h = makeActiveDocumentHarness();
    h.putFile(copy.filePath, { pages: 6 });
    await h.doc.openRecovered(copy);
    expect(h.doc.isUnsavedCopy).toBe(true);
    await h.doc.save(false);
    expect(h.host.savePdfDialog).toHaveBeenCalledWith("/docs/report.pdf");
    expect(h.host.saveAnnotated).not.toHaveBeenCalled();
  });

  it("says when it cannot be opened or kept", async () => {
    const copy = recovered(await changed());
    const h = makeActiveDocumentHarness();
    expect(await h.doc.openRecovered(copy)).toBe(false);
    expect(h.toasts.at(-1)?.isError).toBe(true);
    h.putFile(copy.filePath, { pages: 6 });
    vi.mocked(h.host.saveRecovery).mockRejectedValueOnce(new Error("disk full"));
    expect(await h.doc.openRecovered(copy)).toBe(false);
    expect(h.doc.isOpen).toBe(true);
  });
});
