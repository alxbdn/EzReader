// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ContentsTree } from "../contents-tree";

const entry = (label: string, depth: number) => ({ label, path: "page", fragment: label, depth });
const ENTRIES = [entry("Book", 0), entry("One", 1), entry("Deep", 3), entry("Two", 1)];

describe("contents tree", () => {
  const picked = vi.fn();
  let tree: ContentsTree;
  const rows = () => Array.from(tree.el.querySelectorAll<HTMLElement>(".contents-row"));
  const shown = () => rows().filter((r) => !r.hidden).map((r) => r.textContent);
  const toggle = (row: number) => rows()[row]!.querySelector<HTMLButtonElement>(".contents-toggle")!;
  const current = () => tree.el.querySelector("[aria-current]")?.textContent;

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    picked.mockClear();
    tree = new ContentsTree(picked);
    tree.show(ENTRIES);
  });

  it("nests headings, even when a level is missing", () => {
    expect(rows().map((r) => r.style.getPropertyValue("--depth"))).toEqual(["0", "1", "2", "1"]);
    expect(rows().map((r) => r.querySelector(".contents-toggle") !== null)).toEqual([true, true, false, false]);
  });

  it("starts with closed branches, and opens the only main heading", () => {
    expect(shown()).toEqual(["Book", "One", "Two"]);
    tree.show([entry("One", 0), entry("Deep", 1), entry("Two", 0), entry("Deeper", 1)]);
    expect(shown()).toEqual(["One", "Two"]);
  });

  it("folds and unfolds a branch and keeps inner branches as they were", () => {
    toggle(1).click();
    expect(shown()).toEqual(["Book", "One", "Deep", "Two"]);
    toggle(1).click();
    toggle(0).click();
    expect(shown()).toEqual(["Book"]);
    expect(toggle(0).getAttribute("aria-expanded")).toBe("false");
    toggle(0).click();
    expect(shown()).toEqual(["Book", "One", "Two"]);
  });

  it("marks the closest visible heading as the current one", () => {
    tree.setCurrent(2);
    expect(current()).toBe("One");
    toggle(1).click();
    expect(current()).toBe("Deep");
    toggle(1).click();
    toggle(0).click();
    expect(current()).toBe("Book");
  });

  it("hides when there are no headings", () => {
    expect(tree.el.hidden).toBe(false);
    tree.show([]);
    expect(tree.el.hidden).toBe(true);
  });

  it("reports the picked heading", () => {
    rows()[3]!.querySelector<HTMLButtonElement>(".contents-entry")!.click();
    expect(picked).toHaveBeenCalledWith(ENTRIES[3]);
  });
});
