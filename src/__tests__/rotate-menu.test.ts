// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { RotateMenu, defaultRotateScope } from "../rotate-menu";

function setUp(where = { current: 2, selection: [] as number[], total: 5 }, canOpen = true) {
  const rotate = vi.fn();
  const menu = new RotateMenu(() => canOpen, () => where, rotate);
  document.body.append(menu.el);
  const q = (sel: string) => menu.el.querySelector<HTMLButtonElement>(sel)!;
  return { menu, rotate, q };
}

describe("defaultRotateScope", () => {
  it("prefers the selected pages, else the shown page", () => {
    expect(defaultRotateScope({ current: 1, selection: [3, 4], total: 5 })).toBe("selection");
    expect(defaultRotateScope({ current: 1, selection: [], total: 5 })).toBe("this");
  });
});

describe("RotateMenu", () => {
  it("turns the shown page right or left", () => {
    const { menu, rotate, q } = setUp();
    menu.button.click();
    expect(menu.isOpen).toBe(true);
    q("[data-turn='1']").click();
    q("[data-turn='-1']").click();
    expect(rotate.mock.calls).toEqual([[[2], 1], [[2], -1]]);
  });

  it("turns every page when All is picked", () => {
    const { menu, rotate, q } = setUp();
    menu.button.click();
    q("[data-scope=all]").click();
    q("[data-turn='1']").click();
    expect(rotate).toHaveBeenCalledWith([1, 2, 3, 4, 5], 1);
  });

  it("starts on the selection and hides it when nothing is selected", () => {
    const withSelection = setUp({ current: 1, selection: [4, 2], total: 5 });
    withSelection.menu.button.click();
    expect(withSelection.q("[data-scope=selection]").classList.contains("active")).toBe(true);
    withSelection.q("[data-turn='1']").click();
    expect(withSelection.rotate).toHaveBeenCalledWith([2, 4], 1);

    const without = setUp();
    without.menu.button.click();
    expect(without.q("[data-scope=selection]").hidden).toBe(true);
  });

  it("stays closed when a tool cannot be switched", () => {
    const { menu } = setUp(undefined, false);
    menu.button.click();
    expect(menu.isOpen).toBe(false);
  });

  it("closes on Escape", () => {
    const { menu } = setUp();
    menu.button.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(menu.isOpen).toBe(false);
  });
});
