// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { AnnotationWorkbench } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";
import type { ToolbarEvent } from "../toolbar";
import { defaultRotateScope } from "../tool-row";

function mount(where = { current: 2, selection: [] as number[], total: 5 }) {
  document.body.innerHTML = `<div id="bar"></div><div id="area"></div>`;
  const events: ToolbarEvent[] = [];
  const workbench = new AnnotationWorkbench(new AnnotationSession(), {
    redraw: () => {},
    onEvent: (e) => events.push(e),
  });
  workbench.setRotateSource(() => where);
  workbench.mount(document.getElementById("bar")!, document.getElementById("area")!);
  workbench.setLoaded(true);
  workbench.setMode("edit");
  document.querySelector<HTMLButtonElement>('[data-group="rotate"]')!.click();
  const q = (sel: string) => document.querySelector<HTMLButtonElement>(sel)!;
  const turns = () => events.filter((e): e is Extract<ToolbarEvent, { type: "rotate" }> => e.type === "rotate");
  return { workbench, events, q, turns, where };
}

describe("defaultRotateScope", () => {
  it("prefers the selected pages, else the shown page", () => {
    expect(defaultRotateScope({ current: 1, selection: [3, 4], total: 5 })).toBe("selection");
    expect(defaultRotateScope({ current: 1, selection: [], total: 5 })).toBe("this");
    expect(defaultRotateScope(null)).toBe("this");
  });
});

describe("Page tools of the Edit row", () => {
  it("offers Crop, Straighten and Rotate only", () => {
    const { q } = mount();
    const seg = q("[data-adjust=crop]").parentElement!;
    expect([...seg.querySelectorAll("button")].map((b) => b.dataset["adjust"] ?? b.dataset["group"])).toEqual(["crop", "straighten", "rotate"]);
  });
});

describe("Rotate tool", () => {
  it("is a tool of the Edit row that opens its options in the studio panel and folds when cleared", () => {
    const { q, workbench } = mount();
    expect(q('[data-group="rotate"]').classList.contains("active")).toBe(true);
    expect(workbench.studioEl.querySelector(".studio-title")!.textContent).toBe("Rotate");
    expect(workbench.isPanelCollapsed).toBe(false);
    q('[data-group="rotate"]').click();
    expect(workbench.studioEl.querySelector(".studio-title")!.textContent).toBe("Options");
    expect(workbench.isPanelCollapsed).toBe(true);
  });

  it("turns the shown page left or right", () => {
    const { q, turns } = mount();
    q("[data-turn='1']").click();
    q("[data-turn='-1']").click();
    expect(turns().map((e) => [e.pages, e.quarterTurns])).toEqual([[[2], 1], [[2], -1]]);
  });

  it("turns every page when All is picked", () => {
    const { q, turns } = mount();
    q("[data-scope=all]").click();
    q("[data-turn='1']").click();
    expect(turns()[0]).toMatchObject({ pages: [1, 2, 3, 4, 5], quarterTurns: 1 });
  });

  it("starts on the selection, and hides that choice when nothing is selected", () => {
    const withSelection = mount({ current: 1, selection: [4, 2], total: 5 });
    expect(withSelection.q("[data-scope=selection]").classList.contains("active")).toBe(true);
    withSelection.q("[data-turn='1']").click();
    expect(withSelection.turns()[0]).toMatchObject({ pages: [2, 4] });

    const without = mount();
    expect(without.q("[data-scope=selection]").hidden).toBe(true);
  });

  it("follows the selection while it is open", () => {
    const { q, workbench, where } = mount();
    where.selection = [3];
    workbench.refreshRotate();
    expect(q("[data-scope=selection]").hidden).toBe(false);
    expect(q("[data-scope=selection]").textContent).toContain("1");
  });
});
