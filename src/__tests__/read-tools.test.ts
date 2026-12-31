// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { AnnotationWorkbench } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";
import type { ToolbarEvent } from "../toolbar";

function mount() {
  document.body.innerHTML = `<div id="bar"></div><div id="area"></div>`;
  const events: ToolbarEvent[] = [];
  const workbench = new AnnotationWorkbench(new AnnotationSession(), { redraw: () => {}, onEvent: (e) => events.push(e) });
  workbench.mount(document.getElementById("bar")!, document.getElementById("area")!);
  workbench.setLoaded(true);
  const q = <T extends HTMLElement = HTMLButtonElement>(sel: string) => document.querySelector<T>(sel)!;
  return { workbench, events, q };
}

describe("Read mode row", () => {
  it("has the bookmark, form, print, identify and settings buttons, only in Read mode", () => {
    const { workbench, events, q } = mount();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".read-tools .tool-btn")];
    for (const b of buttons) b.click();
    expect(events.map((e) => e.type)).toEqual(["bookmark", "find-fields", "print", "identify-copy", "settings"]);
    expect(q(".read-tools").hidden).toBe(false);
    workbench.setMode("annotate");
    expect(q(".read-tools").hidden).toBe(true);
    workbench.setMode("read");
    expect(q(".read-tools").hidden).toBe(false);
  });

  it("shows whether the page has a bookmark", () => {
    const { workbench, q } = mount();
    const bookmark = q("[data-action=bookmark]");
    expect(bookmark.getAttribute("aria-pressed")).toBe("false");
    expect(bookmark.title).toContain("Bookmark this page");
    workbench.setBookmarked(true);
    expect(bookmark.getAttribute("aria-pressed")).toBe("true");
    expect(bookmark.classList.contains("active")).toBe(true);
    expect(bookmark.title).toContain("Remove the bookmark");
  });

  it("gives a hint only for a tool in use", () => {
    const { workbench, q } = mount();
    const hint = q<HTMLElement>(".tb-hint");
    for (const mode of ["read", "annotate", "edit"] as const) {
      workbench.setMode(mode);
      expect(hint.textContent).toBe("");
    }
    q("[data-group=rotate]").click();
    expect(hint.textContent).not.toBe("");
  });
});
