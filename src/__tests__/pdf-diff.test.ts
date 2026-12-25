// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { computePageDiffSummary, computeVisualDiff, diffTokens } from "../pdf-diff";
import { SplitView, type CompanionViewer } from "../split-view";
import { DocWorkspace } from "../doc-workspace";

describe("PDF Diff engine", () => {
  it("computes word-level Myers diff tokens and counts", () => {
    const res = diffTokens("The quick brown fox jumps", "The fast brown fox leaps high");
    expect(res.removed).toBe(2);
    expect(res.added).toBe(3);
    expect(res.unchanged).toBe(3);
    expect(res.tokens.some((t) => t.kind === "del" && t.text.includes("quick"))).toBe(true);
    expect(res.tokens.some((t) => t.kind === "add" && t.text.includes("fast"))).toBe(true);
    expect(res.tokens.some((t) => t.kind === "add" && t.text.includes("high"))).toBe(true);
  });

  it("highlights removed pixels in red and added pixels in green", () => {
    const white = () => new Uint8ClampedArray(4 * 4 * 4).fill(255);
    const left = { data: white(), width: 4, height: 4 };
    const right = { data: white(), width: 4, height: 4 };
    left.data[0] = 0; left.data[1] = 0; left.data[2] = 0;
    right.data[4] = 0; right.data[5] = 0; right.data[6] = 0;

    const diff = computeVisualDiff(left, right);
    expect(diff.changedPixels).toBe(2);
    expect(diff.data[0]).toBe(229);
    expect(diff.data[1]).toBe(57);
    expect(diff.data[4]).toBe(22);
    expect(diff.data[5]).toBe(163);
  });

  it("summarizes multi-page changes", () => {
    const pages = computePageDiffSummary(["Same page", "Old clause"], ["Same page", "New clause", "Extra page"]);
    expect(pages).toHaveLength(3);
    expect(pages[0].changed).toBe(false);
    expect(pages[1].changed).toBe(true);
    expect(pages[2].changed).toBe(true);
  });
});

describe("SplitView sync scroll, non-hijacking drag, and DocWorkspace identity", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    if (typeof ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  it("mirrors proportional scroll when Sync Scroll is enabled and invokes compare", () => {
    const mainEl = document.createElement("div");
    document.body.append(mainEl);
    const activate = vi.fn();
    const compare = vi.fn();
    const fakeViewer = (): CompanionViewer => ({
      isLoaded: () => true,
      load: async () => {},
      loadWithPassword: async () => {},
      setScale: async () => {},
      goToPage: () => {},
      close: async () => {},
      pageWidthPt: 600,
    });
    const split = new SplitView(
      mainEl,
      {
        source: (id) => ({ path: `/doc-${id}.pdf`, password: null, page: 1 }),
        title: (id) => `doc-${id}.pdf`,
        activate,
        rename: () => {},
        canRename: () => false,
        compare,
      },
      fakeViewer,
    );

    split.render(1, 2);
    expect(split.isShown).toBe(true);

    Object.defineProperty(mainEl, "scrollHeight", { value: 1000, configurable: true });
    Object.defineProperty(mainEl, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(split.companionEl, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(split.companionEl, "clientHeight", { value: 400, configurable: true });

    const syncBtn = document.querySelector<HTMLButtonElement>('[data-split-action="sync"]')!;
    syncBtn.click();
    expect(split.isSyncScroll).toBe(true);

    mainEl.scrollTop = 400;
    mainEl.dispatchEvent(new Event("scroll"));
    expect(split.companionEl.scrollTop).toBe(800);

    const diffBtn = document.querySelector<HTMLButtonElement>('[data-split-action="diff"]')!;
    diffBtn.click();
    expect(compare).toHaveBeenCalledWith(1, 2);
  });

  it("deduplicates tabs by OS file identity", async () => {
    let openPath: string | null = null;
    const ws = new DocWorkspace<{ path: string }>(
      {
        isOpen: () => openPath !== null,
        title: () => openPath,
        isDirty: () => false,
        canLeave: () => true,
        canOpen: () => true,
        fileOf: (p) => p?.path ?? openPath,
        park: () => (openPath ? { path: openPath } : null),
        show: async (p) => { openPath = p.path; return true; },
        clear: () => { openPath = null; },
        close: async () => { openPath = null; },
        drop: () => {},
        settleUnsaved: async () => true,
      },
      { render: () => {}, dirtyChanged: () => {} },
      (a, b) => a === b,
    );

    await ws.inNewTab(async () => { openPath = "/a/file.pdf"; }, "file.pdf");
    ws.setIdentity(ws.active!.id, "DEV:12345");
    expect(ws.showingIdentity("DEV:12345")?.id).toBe(ws.active!.id);
    expect(ws.showingIdentity("DEV:99999")).toBeNull();
  });
});
