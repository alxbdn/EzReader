// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { getTranslations } from "../i18n";
import { Toolbar } from "../toolbar";

const entries = () => [...document.querySelectorAll<HTMLButtonElement>(".menu-dropdown .menu-entry")];
const marked = () => entries().filter((e) => e.getAttribute("aria-checked") === "true").map((e) => e.textContent);

let toolbar: Toolbar;
beforeEach(() => {
  document.body.innerHTML = `<div id="menubar-row"></div><div id="context-toolbar"></div>`;
  toolbar = new Toolbar();
  toolbar.applyTranslations(getTranslations("en"));
});

describe("menus of the title bar", () => {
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
