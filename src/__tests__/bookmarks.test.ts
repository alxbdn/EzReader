// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { PageBookmarkStore, bookmarkLabels, buildBookmarkCorner, renderBookmarkRows, syncBookmarkCorner } from "../bookmarks";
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

  it("keeps the name of a bookmark with its page, and reads the bookmarks saved without names", () => {
    localStorage.setItem("test.marks:/docs/a.pdf", "[1,3]");
    const store = new PageBookmarkStore("test.marks:");
    expect(store.load("/docs/a.pdf", 3)).toEqual([1, 3]);
    store.rename(3, "Results");
    store.rename(2, "Not bookmarked");
    expect([...store.pageNames()]).toEqual([[3, "Results"]]);

    const reloaded = new PageBookmarkStore("test.marks:");
    expect(reloaded.load("/docs/a.pdf", 3)).toEqual([1, 3]);
    expect([...reloaded.pageNames()]).toEqual([[3, "Results"]]);
    reloaded.follow([{ kind: "original", page: 3 }, { kind: "original", page: 1 }] as never);
    expect([...reloaded.pageNames()]).toEqual([[1, "Results"]]);

    const copy = new PageBookmarkStore("test.marks:");
    copy.restore(JSON.parse(JSON.stringify(reloaded.snapshot())));
    expect([...copy.pageNames()]).toEqual([[1, "Results"]]);
    copy.rename(1, "");
    expect(copy.pageNames().size).toBe(0);
    copy.restore({ docKey: "", order: [1], savedOrder: [1], marks: [1] });
    expect(copy.pages()).toEqual([1]);
  });

  it("renames a bookmark row with a double-click, and drops a name that is empty or the page number", () => {
    const root = document.createElement("aside");
    document.body.append(root);
    const sidebar = new PageSidebar(root);
    sidebar.load({ numPages: 2 } as never, [{ width: 600, height: 800 }, { width: 600, height: 800 }]);
    const renamed = vi.fn((page: number, name: string) => sidebar.setBookmarks([1, 2], new Map(name ? [[page, name]] : [])));
    sidebar.onBookmarkRename(renamed);
    sidebar.setBookmarks([1, 2]);
    const row = () => root.querySelector<HTMLElement>('[data-mark="2"]')!;
    const type = (value: string, key: string) => {
      row().dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const input = root.querySelector<HTMLInputElement>(".sb-marks input")!;
      sidebar.setCurrentPage(sidebar.selection.length + 1, false);
      expect(input.isConnected).toBe(true);
      input.value = value;
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      expect(root.querySelector(".sb-marks input")).toBeNull();
    };

    type("  Results ", "Enter");
    expect(renamed.mock.lastCall).toEqual([2, "Results"]);
    expect(row().querySelector(".epub-mark-label")!.textContent).toBe("Results");
    expect(row().querySelector(".epub-mark-page")!.textContent).toBe("2");
    type("Other", "Escape");
    expect(renamed).toHaveBeenCalledTimes(1);
    type("Page 2", "Enter");
    expect(renamed.mock.lastCall).toEqual([2, ""]);
    expect(row().querySelector(".epub-mark-page")).toBeNull();
  });

  it("renders EPUB-style bookmark rows and fills the page corner", () => {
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
    const corner = wrapper.querySelector<HTMLElement>(".page-mark")!;
    syncBookmarkCorner(wrapper, true, labels);
    expect([corner.classList.contains("on"), corner.title]).toEqual([true, labels.remove]);
    syncBookmarkCorner(wrapper, false, labels);
    expect([corner.classList.contains("on"), corner.title]).toEqual([false, labels.add]);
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
      expect([".sb-bookmarks .sb-title", ".sb-marks-empty", ".sb-marks"].map(shown)).toEqual([true, true, false]);
      sidebar.setBookmarks([2]);
      expect([".sb-bookmarks .sb-title", ".sb-marks-empty", ".sb-marks"].map(shown)).toEqual([true, false, true]);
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
