// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PageBookmarkStore, bookmarkLabels, buildBookmarkCorner, renderBookmarkRows, syncPageRibbon } from "../bookmarks";
import { PageSidebar } from "../page-sidebar";

describe("Shared Bookmarks module (EPUB + PDF)", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML = "";
    if (typeof IntersectionObserver === "undefined") {
      globalThis.IntersectionObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
        takeRecords() { return []; }
        root = null;
        rootMargin = "";
        scrollMargin = "";
        thresholds = [];
      };
    }
  });

  it("persists, sorts, toggles, removes, and clamps page bookmarks per document", () => {
    const store = new PageBookmarkStore("test.marks:");
    store.load("/docs/a.pdf", 10);
    expect(store.toggle(5)).toBe(true);
    expect(store.toggle(2)).toBe(true);
    expect(store.pages()).toEqual([2, 5]);
    expect(store.has(2)).toBe(true);

    const reloaded = new PageBookmarkStore("test.marks:");
    expect(reloaded.load("/docs/a.pdf", 4)).toEqual([2]);

    store.remove(2);
    expect(store.toggle(5)).toBe(false);
    expect(store.pages()).toEqual([]);
  });

  it("renders EPUB-style bookmark rows and page ribbons", () => {
    const title = document.createElement("div");
    const list = document.createElement("nav");
    renderBookmarkRows(list, title, [], "Remove");
    expect(title.hidden).toBe(true);
    expect(list.hidden).toBe(true);

    renderBookmarkRows(list, title, [
      { id: 3, label: "Page 3", pageText: "3", active: true },
    ], "Remove");
    expect(title.hidden).toBe(false);
    const row = list.querySelector<HTMLButtonElement>('[data-mark="3"]')!;
    expect(row.classList.contains("current")).toBe(true);
    expect(row.querySelector(".epub-mark-label")!.textContent).toBe("Page 3");

    const labels = bookmarkLabels(null);
    const wrapper = document.createElement("div");
    wrapper.append(buildBookmarkCorner());
    syncPageRibbon(wrapper, true, labels);
    expect(wrapper.querySelectorAll(".pdf-ribbon")).toHaveLength(1);
    syncPageRibbon(wrapper, true, labels);
    expect(wrapper.querySelectorAll(".pdf-ribbon")).toHaveLength(1);
    expect(wrapper.querySelector<HTMLElement>(".page-mark")!.title).toBe(labels.remove);
    syncPageRibbon(wrapper, false, labels);
    expect(wrapper.querySelector<HTMLElement>(".page-mark")!.title).toBe(labels.add);
    expect(wrapper.querySelectorAll(".pdf-ribbon")).toHaveLength(0);
  });

  it("keeps the bookmarks section open in both sidebar views, with a tip when it is empty", () => {
    const root = document.createElement("aside");
    document.body.append(root);
    const sidebar = new PageSidebar(root);
    const fakeDoc = { numPages: 2, getOutline: vi.fn(async () => [{ title: "One" }]) } as never;
    sidebar.load(fakeDoc, [{ width: 600, height: 800 }, { width: 600, height: 800 }]);
    const shown = (sel: string) => !root.querySelector(sel)!.closest("[hidden]");

    for (const outline of [false, true]) {
      sidebar.setOutlineMode(outline);
      sidebar.setBookmarks([]);
      expect([".sb-marks-title", ".sb-marks-empty", ".sb-marks"].map(shown)).toEqual([true, true, false]);
      sidebar.setBookmarks([2]);
      expect([".sb-marks-title", ".sb-marks-empty", ".sb-marks"].map(shown)).toEqual([true, false, true]);
    }
  });

  it("toggles a bookmark from the corner of a thumbnail without showing or selecting the page", () => {
    const root = document.createElement("aside");
    document.body.append(root);
    const sidebar = new PageSidebar(root);
    sidebar.load({ numPages: 2 } as never, [{ width: 600, height: 800 }, { width: 600, height: 800 }]);
    const toggle = vi.fn();
    const goTo = vi.fn();
    sidebar.onBookmarkToggle(toggle);
    sidebar.onGoTo(goTo);

    const corner = root.querySelector<HTMLElement>('.page-sidebar-thumb[data-page="2"] .page-mark')!;
    corner.click();
    expect(toggle.mock.calls).toEqual([[2]]);
    expect(goTo).not.toHaveBeenCalled();
    expect(sidebar.selection).toEqual([]);

    sidebar.setBusy(true);
    corner.click();
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("shows PDF bookmarks in PageSidebar and supports jump and remove", () => {
    const root = document.createElement("aside");
    document.body.append(root);
    const sidebar = new PageSidebar(root);
    const fakeDoc = { numPages: 3, getOutline: vi.fn(async () => null) } as never;
    sidebar.load(fakeDoc, [{ width: 600, height: 800 }, { width: 600, height: 800 }, { width: 600, height: 800 }]);
    sidebar.setCurrentPage(2, false);

    const goTo = vi.fn();
    const remove = vi.fn();
    sidebar.onGoTo(goTo);
    sidebar.onBookmarkRemove(remove);
    sidebar.setBookmarks([2, 3]);

    const row = root.querySelector<HTMLButtonElement>('.sb-marks [data-mark="3"]')!;
    expect(row).not.toBeNull();
    row.click();
    expect(goTo).toHaveBeenCalledWith(3, false);

    row.querySelector<HTMLElement>(".epub-mark-remove")!.click();
    expect(remove).toHaveBeenCalledWith(3);
  });
});
