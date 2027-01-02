// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PageSidebar } from "../page-sidebar";
import { FoldingSection } from "../panel-section";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
});

const title = (el: Element) => el.querySelector<HTMLButtonElement>(".sb-title")!;

describe("FoldingSection", () => {
  it("folds and unfolds with its title, and says so to screen readers", () => {
    const unfolded = vi.fn();
    const section = new FoldingSection("bookmarks", unfolded);
    expect([section.folded, title(section.el).getAttribute("aria-expanded")]).toEqual([false, "true"]);
    title(section.el).click();
    expect([section.folded, title(section.el).getAttribute("aria-expanded")]).toEqual([true, "false"]);
    expect(unfolded).not.toHaveBeenCalled();
    title(section.el).click();
    expect(section.folded).toBe(false);
    expect(unfolded).toHaveBeenCalledTimes(1);
  });

  it("remembers each section on its own", () => {
    new FoldingSection("bookmarks").setFolded(true);
    expect(new FoldingSection("bookmarks").folded).toBe(true);
    expect(new FoldingSection("pages").folded).toBe(false);
    new FoldingSection("bookmarks").setFolded(false);
    expect(new FoldingSection("bookmarks").folded).toBe(false);
  });
});

describe("a FoldingSection held open", () => {
  it("opens for the welcome tour, then folds again", () => {
    const section = new FoldingSection("bookmarks");
    section.setEmpty(true);
    section.holdOpen(true);
    expect(section.folded).toBe(false);
    section.holdOpen(false);
    expect(section.folded).toBe(true);
  });
});

describe("an empty FoldingSection", () => {
  it("is folded, and unfolds when something comes in", () => {
    const section = new FoldingSection("bookmarks");
    section.setEmpty(true);
    expect([section.folded, title(section.el).getAttribute("aria-expanded")]).toEqual([true, "false"]);
    section.setEmpty(false);
    expect(section.folded).toBe(false);
    section.setEmpty(true);
    expect(section.folded).toBe(true);
  });

  it("shows its tip on a click, without a trace in the next session", () => {
    const section = new FoldingSection("bookmarks");
    section.setEmpty(true);
    title(section.el).click();
    expect(section.folded).toBe(false);
    title(section.el).click();
    expect(section.folded).toBe(true);
    expect(new FoldingSection("bookmarks").folded).toBe(false);
  });

  it("stays folded when something comes in after the person folded it", () => {
    const section = new FoldingSection("bookmarks");
    title(section.el).click();
    section.setEmpty(true);
    section.setEmpty(false);
    expect(section.folded).toBe(true);
  });
});

describe("PageSidebar sections", () => {
  it("unfolds the pages for a command that needs them", () => {
    const root = document.createElement("aside");
    document.body.append(root);
    const sidebar = new PageSidebar(root);
    sidebar.load({ numPages: 2 } as never, [{ width: 600, height: 800 }, { width: 600, height: 800 }]);
    for (const command of [() => sidebar.focus(), () => sidebar.selectAll()]) {
      title(root.querySelector(".sb-pages")!).click();
      expect(sidebar.pagesFolded).toBe(true);
      command();
      expect(sidebar.pagesFolded).toBe(false);
    }
    expect(sidebar.selection).toEqual([1, 2]);
  });
});
