// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { PageSidebar } from "../page-sidebar";

class FakeIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] { return []; }
}

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function setUp(pages = 4) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const sidebar = new PageSidebar(root);
  const doc = { getPage: vi.fn(() => new Promise(() => {})) } as unknown as PDFDocumentProxy;
  sidebar.load(doc, Array.from({ length: pages }, () => ({ width: 595, height: 842 })));
  const goTo = vi.fn();
  const selection = vi.fn();
  sidebar.onGoTo(goTo);
  sidebar.onSelectionChange(selection);
  const part = (page: number, name: string) => root.querySelector<HTMLElement>(`[data-page="${page}"] .page-sidebar-${name}`)!;
  const click = (el: Element, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  const clickPage = (page: number, init?: MouseEventInit) => click(part(page, "frame"), init);
  const clickNumber = (page: number, init?: MouseEventInit) => click(part(page, "number"), init);
  return { root, sidebar, goTo, selection, part, click, clickPage, clickNumber };
}

describe("PageSidebar selection", () => {
  it("selects a page with a click on its number, and a second click removes it", () => {
    const { goTo, selection, part, clickNumber } = setUp();
    clickNumber(2);
    clickNumber(3);
    expect(goTo).not.toHaveBeenCalled();
    expect(selection).toHaveBeenLastCalledWith([2, 3]);
    expect(part(2, "label").getAttribute("aria-pressed")).toBe("true");
    clickNumber(2);
    expect(selection).toHaveBeenLastCalledWith([3]);
    expect(part(2, "label").getAttribute("aria-pressed")).toBe("false");
  });

  it("shows the page on a plain click, and keeps the selection", () => {
    const { goTo, selection, clickPage, clickNumber } = setUp();
    clickNumber(1);
    clickPage(2);
    expect(goTo).toHaveBeenCalledWith(2, false);
    expect(selection).toHaveBeenLastCalledWith([1]);
  });

  it("extends the selection with Shift+click and toggles with Ctrl+click", () => {
    const { selection, clickPage, clickNumber } = setUp(5);
    clickNumber(1);
    clickPage(4, { shiftKey: true });
    expect(selection).toHaveBeenLastCalledWith([1, 2, 3, 4]);
    clickPage(2, { ctrlKey: true });
    expect(selection).toHaveBeenLastCalledWith([1, 3, 4]);
  });

  it("clears the selection with a click between the pages, but not on the card that adds a file", () => {
    const { root, selection, click, clickNumber } = setUp();
    clickNumber(1);
    click(root.querySelector(".page-sidebar-add")!);
    expect(selection).toHaveBeenLastCalledWith([1]);
    click(root.querySelector(".page-sidebar-list")!);
    expect(selection).toHaveBeenLastCalledWith([]);
  });

  it("turns the selected pages to the left, and waits for a selection", () => {
    const { root, sidebar, clickNumber } = setUp();
    const rotate = vi.fn();
    sidebar.onRotate(rotate);
    const button = root.querySelector<HTMLButtonElement>(".sb-rotate")!;
    expect(button.disabled).toBe(true);
    clickNumber(3);
    clickNumber(2);
    expect(button.disabled).toBe(false);
    button.click();
    expect(rotate).toHaveBeenCalledWith([2, 3], -1);
    clickNumber(2);
    clickNumber(3);
    expect(button.disabled).toBe(true);
  });
});

describe("the bookmarks in the welcome tour", () => {
  it("shows an example, then takes it away", () => {
    const { root, sidebar } = setUp();
    const rows = () => [...root.querySelectorAll(".sb-bookmarks .sb-mark")].map((r) => r.textContent);
    sidebar.demonstrateBookmarks(true);
    expect(rows()).toEqual(["Page 2"]);
    expect(root.querySelector(".sb-bookmarks")!.classList.contains("folded")).toBe(false);
    sidebar.demonstrateBookmarks(false);
    expect(rows()).toEqual([]);
    expect(root.querySelector(".sb-bookmarks")!.classList.contains("folded")).toBe(true);
  });
});
