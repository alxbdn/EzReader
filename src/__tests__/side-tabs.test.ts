// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import type { DocKind } from "../doc-workspace";
import { OpenFolder } from "../open-folder";
import { SideTabs } from "../side-tabs";
import { brightnessLevel } from "../brightness-button";

const tab = (id: number, title: string, dirty = false, kind: DocKind = "pdf") => ({ id, title, kind, dirty, parked: null, loose: true, folder: null });

describe("SideTabs", () => {
  it("lists every document with the current one marked, and opens files", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    tabs.render([tab(1, "a.pdf"), tab(2, "b.pdf", true)], 1);
    const items = [...tabs.el.querySelectorAll<HTMLElement>(".side-tab[data-tab]")];
    expect(items.map((i) => i.textContent)).toEqual(["a.pdf", "b.pdf"]);
    expect(items[0]!.classList.contains("active")).toBe(true);
    expect(items[1]!.classList.contains("dirty")).toBe(true);
    items[1]!.dispatchEvent(new PointerEvent("pointerdown", { button: 0 }));
    expect(on.activate).toHaveBeenCalledWith(2);
    items[1]!.querySelector<HTMLButtonElement>(".side-tab-close")!.click();
    expect(on.close).toHaveBeenCalledWith(2);
    tabs.el.querySelector<HTMLButtonElement>(".side-tab-open")!.click();
    expect(on.open).toHaveBeenCalled();
    tabs.render([], null);
    expect(tabs.el.querySelectorAll(".side-tab:not(.side-tab-open)")).toHaveLength(0);
    expect(tabs.el.querySelector(".side-tab-open")).not.toBeNull();
  });

  it("gives a book another icon than a page", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    tabs.render([tab(1, "a.pdf"), tab(2, "Novel", false, "book"), tab(3, "notes.md", false, "page")], 1);
    const [pdf, book, page] = Array.from(tabs.el.querySelectorAll(".side-tab[data-tab] .side-tab-icon"), (icon) => icon.innerHTML);
    expect(book).not.toBe(pdf);
    expect(page).toBe(pdf);
  });

  it("shows only the name and the tree of a workspace", async () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const folder = await OpenFolder.open({ path: "/work/Notes", name: "Notes" }, async () => []);
    const tabs = new SideTabs(on, () => Object.assign(document.createElement("div"), { className: "folder-tree" }));
    const q = <T extends HTMLElement = HTMLElement>(css: string) => tabs.el.querySelector<T>(css)!;
    tabs.render([tab(1, "a.pdf")], null, folder);
    expect([q(".sb-title").hidden, q(".side-tab-open").hidden, q(".workspace-name").hidden]).toEqual([true, true, false]);
    expect(q(".workspace-name").textContent).toBe("Notes");
    expect(tabs.el.querySelectorAll(".folder-tree")).toHaveLength(1);
    expect(q(".side-tab[data-tab]")).toBeNull();
    q<HTMLButtonElement>(".workspace-name").click();
    expect(on.putAway).toHaveBeenCalled();
    tabs.render([tab(1, "a.pdf")], null);
    expect([q(".sb-title").hidden, q(".side-tab-open").hidden, q(".workspace-name").hidden]).toEqual([false, false, true]);
    expect(q(".folder-tree")).toBeNull();
    expect(q(".side-tab[data-tab]").textContent).toBe("a.pdf");
  });

  it("shows no close cross on a tab that is still loading and has no name", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    tabs.render([tab(1, "a.pdf"), tab(2, "")], 2);
    const items = [...tabs.el.querySelectorAll<HTMLElement>(".side-tab[data-tab]")];
    expect(items[0]!.querySelector(".side-tab-close")).not.toBeNull();
    expect(items[1]!.querySelector(".side-tab-close")).toBeNull();
  });

  it("renames the current document in place: double-click, type, Enter", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    document.body.append(tabs.el);
    tabs.render([tab(1, "a.pdf"), tab(2, "b.pdf")], 1);
    const other = tabs.el.querySelector<HTMLElement>('.side-tab[data-tab="2"]')!;
    other.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(tabs.el.querySelector(".side-tab-input")).toBeNull();
    const current = tabs.el.querySelector<HTMLElement>('.side-tab[data-tab="1"]')!;
    current.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const input = tabs.el.querySelector<HTMLInputElement>(".side-tab-input")!;
    expect(input.value).toBe("a");
    expect(tabs.el.querySelector(".side-tab-ext")!.textContent).toBe(".pdf");
    tabs.render([tab(1, "a.pdf"), tab(2, "b.pdf")], 1);
    expect(tabs.el.querySelector(".side-tab-input")).toBe(input);
    input.value = "report";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(on.rename).toHaveBeenCalledWith(1, "report");
    expect(tabs.el.querySelector(".side-tab-input")).toBeNull();
    tabs.el.remove();
  });

  it("keeps a tab dropped on the document in the list", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    document.body.append(tabs.el);
    tabs.render([tab(1, "a.pdf"), tab(2, "b.pdf")], 1);
    const item = tabs.el.querySelector<HTMLElement>('.side-tab[data-tab="2"]')!;
    item.dispatchEvent(new PointerEvent("pointerdown", { button: 0, clientX: 10, clientY: 10, pointerId: 1 }));
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 400, clientY: 12, pointerId: 1 }));
    expect(item.classList.contains("torn")).toBe(false);
    window.dispatchEvent(new PointerEvent("pointerup", { clientX: 400, clientY: 12, pointerId: 1 }));
    expect(on.move).not.toHaveBeenCalled();
    expect(on.detach).not.toHaveBeenCalled();
    expect([...tabs.el.querySelectorAll(".side-tab[data-tab]")].map((i) => i.textContent)).toEqual(["a.pdf", "b.pdf"]);
    tabs.el.remove();
  });

  it("drops the new name on Escape, and offers no rename for a book", () => {
    const on = { activate: vi.fn(), close: vi.fn(), move: vi.fn(), detach: vi.fn(), open: vi.fn(), rename: vi.fn(), putAway: vi.fn() };
    const tabs = new SideTabs(on);
    tabs.render([tab(1, "a.pdf")], 1);
    tabs.startRename(1);
    const input = tabs.el.querySelector<HTMLInputElement>(".side-tab-input")!;
    input.value = "x";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(on.rename).not.toHaveBeenCalled();
    tabs.setRenamable(false);
    tabs.startRename(1);
    expect(tabs.el.querySelector(".side-tab-input")).toBeNull();
  });
});

describe("brightness icon", () => {
  it("lights 1 to 3 rays", () => {
    expect([40, 59, 60, 84, 85, 100].map(brightnessLevel)).toEqual([1, 1, 2, 2, 3, 3]);
  });
});
