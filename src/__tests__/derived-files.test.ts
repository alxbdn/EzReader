import { describe, expect, it, vi } from "vitest";
import { DerivedFiles } from "../derived-files";
import { createMessages } from "../messages";
import { fakeBackend, fakeFeedback } from "./fake-backend";

const messages = createMessages(() => "en");

function harness(over: { isOpen?: boolean; protected?: boolean; unlocked?: boolean; savePath?: string | null; dir?: string | null } = {}) {
  const { backend } = fakeBackend(over);
  const { ui, toasts } = fakeFeedback();
  let busy = false;
  const log: string[] = [];
  const doc = {
    isOpen: over.isOpen ?? true,
    isUnlocked: over.unlocked ?? false,
    sourcePath: "/docs/report.pdf",
    refuseIfProtected: vi.fn(() => over.protected ?? false),
    materialize: vi.fn(async () => { log.push(busy ? "materialize busy" : "materialize free"); return "/tmp/current.pdf"; }),
    runBusy: async <T>(body: () => Promise<T>): Promise<T | undefined> => {
      if (busy) return undefined;
      busy = true;
      try { return await body(); } finally { busy = false; }
    },
  };
  const files = new DerivedFiles({ doc, docStem: () => "report", messages, ui, backend });
  const everything = async () => [
    await files.exportPages([1, 2]),
    await files.printToPdf([1]),
    await files.split([{ start: 1, end: 1 }]),
    await files.openInNewWindow([1], 10, 20),
    await files.pagesForNewTab([1, 2, 4]),
    await files.signedCopy({}, () => {}),
  ];
  return { files, backend, toasts, doc, log, everything };
}

describe("DerivedFiles", () => {
  it("writes each kind of file from the document as it is shown, one at a time", async () => {
    const h = harness();
    const made = await h.everything();
    expect(h.log).toEqual(Array(6).fill("materialize busy"));
    expect(h.backend.extractPages).toHaveBeenNthCalledWith(1, "/tmp/current.pdf", "/out/saved.pdf", [1, 2]);
    expect(h.backend.extractPages).toHaveBeenNthCalledWith(2, "/tmp/current.pdf", "/out/saved.pdf", [1]);
    expect(h.backend.splitPdf).toHaveBeenCalledWith("/tmp/current.pdf", "/out", "report", [{ start: 1, end: 1 }]);
    expect(h.backend.openPagesInNewWindow).toHaveBeenCalledWith("/tmp/current.pdf", [1], "report (page 1).pdf", false, 10, 20);
    expect(h.backend.extractPagesToTemp).toHaveBeenCalledWith("/tmp/current.pdf", [1, 2, 4], "report (pages 1-2, 4).pdf");
    expect(h.backend.signPdf).toHaveBeenCalledWith("/tmp/current.pdf", "/out/saved.pdf", {});
    expect(made.slice(4)).toEqual(["/tmp/pages.pdf", "/out/saved.pdf"]);
    expect(h.toasts).toEqual([
      { text: messages.msg("msgPagesExported", { n: 2 }), isError: false },
      { text: messages.msg("msgPdfSaved"), isError: false },
      { text: "Split into 1 file(s) in /out", isError: false },
      { text: messages.msg("msgSignedSaved"), isError: false },
    ]);
  });

  it.each([{ protected: true }, { isOpen: false }])("makes no unprotected copy and asks for no path: %o", async (state) => {
    const h = harness(state);
    await h.everything();
    expect(h.log).toEqual([]);
    expect(h.backend.savePdfDialog).not.toHaveBeenCalled();
    expect(h.backend.pickDirectory).not.toHaveBeenCalled();
  });

  it("does nothing when no place is chosen", async () => {
    const h = harness({ savePath: null, dir: null });
    await h.files.exportPages([1]);
    await h.files.printToPdf([1]);
    await h.files.split([{ start: 1, end: 1 }]);
    expect(await h.files.signedCopy({}, () => {})).toBeNull();
    expect(h.log).toEqual([]);
    expect(h.toasts).toEqual([]);
  });

  it("reports a failure once, and a signing failure in its own dialog", async () => {
    const h = harness();
    h.doc.materialize.mockRejectedValue(new Error("disk full"));
    await h.files.split([{ start: 1, end: 1 }]);
    expect(await h.files.pagesForNewTab([1])).toBeNull();
    const onError = vi.fn();
    expect(await h.files.signedCopy({}, onError)).toBeNull();
    expect(h.toasts).toEqual([
      { text: "Split failed: Error: disk full", isError: true },
      { text: messages.msg("msgOpenFailed", { err: "Error: disk full" }), isError: true },
    ]);
    expect(onError).toHaveBeenCalledExactlyOnceWith("Error: disk full");
  });
});
