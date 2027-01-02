// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { getTranslations } from "../i18n";
import { Toolbar, type ReaderTool } from "../toolbar";

const entries = () => [...document.querySelectorAll<HTMLButtonElement>(".menu-dropdown .menu-entry")];
const marked = () => entries().filter((e) => e.getAttribute("aria-checked") === "true").map((e) => e.textContent);

let toolbar: Toolbar;
beforeEach(() => {
  document.body.innerHTML = `<div id="menubar-row"></div><div id="context-toolbar"></div>`;
  toolbar = new Toolbar();
  toolbar.applyTranslations(getTranslations("en"));
});

describe("the bar of tools", () => {
  const inert = (css: string) => document.querySelector<HTMLElement>(`.tb-main ${css}`)!.inert;
  const grey = () => [".mode-segment", ".tb-save", ".tb-export", ".zoom-control", ".search-pill"].filter(inert);

  it("keeps every tool in place, and greys out the ones without a use", () => {
    expect(grey()).toEqual([".mode-segment", ".tb-save", ".tb-export", ".zoom-control", ".search-pill"]);
    expect(inert(".panel-toggle")).toBeFalsy();
    toolbar.setReaderTools(new Set(["zoom", "search"] as const));
    expect(grey()).toEqual([".mode-segment", ".tb-save", ".tb-export"]);
    toolbar.showZoom(125);
    expect(document.querySelector(".zoom-label")!.textContent).toBe("125 %");
    toolbar.setReaderTools();
    toolbar.setLoaded(true);
    expect(grey()).toEqual([]);
  });

  it("shows the button of the voice that reads the document on screen", () => {
    const [pdf, book] = [document.createElement("button"), document.createElement("button")];
    toolbar.setSpeaker(pdf);
    expect(document.querySelector(".panel-toggle")!.nextElementSibling).toBe(pdf);
    expect(pdf.inert).toBe(true);
    toolbar.setSpeaker(book);
    toolbar.setReaderTools(new Set(["read-aloud"] as const));
    expect(document.querySelector(".panel-toggle")!.nextElementSibling).toBe(book);
    expect([pdf.isConnected, book.inert]).toEqual([false, false]);
  });
});

describe("menus of the title bar", () => {
  it("opens only the lines that the reader on the screen can use", () => {
    const usable = () => entries().filter((e) => !e.disabled).map((e) => e.querySelector(".menu-label")!.textContent);
    const always = usable();
    const added = (...tools: ReaderTool[]) => {
      toolbar.setReaderTools(new Set(tools));
      return usable().filter((label) => !always.includes(label));
    };
    expect(added("zoom", "panel")).toEqual(["Zoom in", "Zoom out", "Actual size", "Page thumbnails"]);
    expect(added("export")).toEqual([]);
    expect(added("export-menu", "pages", "read-aloud")).toEqual(["Export…", "One page per row", "Two pages (odd on left)", "Two pages (even on left)", "Read aloud"]);
    toolbar.setReaderTools();
    expect(usable()).toEqual(always);
  });

  it("has an icon on every line", () => {
    expect(entries().length).toBeGreaterThan(30);
    expect(entries().filter((e) => !e.querySelector(".menu-icon svg"))).toEqual([]);
  });

  it("marks the layout that the pages show", () => {
    toolbar.updateLayout(1, "vertical");
    expect(marked()).toEqual(["One page per row", "Scroll vertically"]);
    toolbar.updateLayout(2, "vertical");
    expect(marked()).toEqual(["Two pages (odd on left)", "Scroll vertically"]);
    toolbar.updateLayout(2, "vertical", true);
    expect(marked()).toEqual(["Two pages (even on left)", "Scroll vertically"]);
    toolbar.updateLayout(1, "horizontal");
    expect(marked()).toEqual(["Scroll horizontally"]);
  });
});
