// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { AnnotationWorkbench } from "../annotation-editor";
import { AnnotationSession } from "../annotation-session";
import { getTranslations } from "../i18n";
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
  it("has the print, fill in, present, protect and tour buttons, only in Read mode", () => {
    const { workbench, events, q } = mount();
    const buttons = [...document.querySelectorAll<HTMLButtonElement>(".read-tools .tool-btn")];
    for (const b of buttons) b.click();
    expect(events.map((e) => e.type)).toEqual(["print", "find-fields", "present", "password", "tour"]);
    expect(q(".read-tools").hidden).toBe(false);
    workbench.setMode("annotate");
    expect(q(".read-tools").hidden).toBe(true);
    workbench.setMode("read");
    expect(q(".read-tools").hidden).toBe(false);
  });

  it("shows whether the document has a password, in the language of the app", () => {
    const { workbench, q } = mount();
    const lock = q("[data-action=password]");
    const open = lock.querySelector("svg")!.outerHTML;
    expect(lock.textContent).toBe("Protect");
    expect(lock.title).toBe("Protect with a password");
    workbench.setProtected(true);
    expect(lock.textContent).toBe("Remove protection");
    expect(lock.title).toBe("Protected: remove the password");
    expect(lock.querySelector("svg")!.outerHTML).not.toBe(open);
    workbench.applyTranslations(getTranslations("fr"));
    expect(lock.textContent).toBe("Retirer la protection");
    workbench.setProtected(false);
    expect(lock.textContent).toBe("Protéger");
    expect(lock.classList.contains("locked")).toBe(false);
  });

  it("stays in place without a document, and makes room for the tools of a book", () => {
    const { workbench, q } = mount();
    const book = document.createElement("div");
    book.className = "book-tools";
    workbench.setLoaded(false);
    expect([q(".read-tools").hidden, q(".read-tools").inert]).toEqual([false, true]);
    workbench.showBookTools(book);
    expect(q(".read-tools").parentElement!.lastElementChild).toBe(book);
    expect(book.inert).toBeFalsy();
    workbench.showBookTools(null);
    expect(document.querySelector(".book-tools")).toBeNull();
    workbench.setLoaded(true);
    expect(q(".read-tools").inert).toBe(false);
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
