// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { completeToc } from "../epub-toc";
import { blocksAfter, leadPicture, rowTables, topChain } from "../epub-reader";
import type { TocEntry } from "../epub-book";

function section(path: string, html: string) {
  const root = document.createElement("section");
  root.innerHTML = html;
  return { path, root };
}

const filler = (n: number) => `<p>${Array.from({ length: n }, () => "word").join(" ")}</p>`;
const entry = (label: string, path: string, depth = 0, fragment = ""): TocEntry => ({ label, path, fragment, depth });

describe("completed contents", () => {
  it("keeps a detailed table of contents as it is", () => {
    const toc = [entry("One", "a"), entry("Part", "a", 1)];
    expect(completeToc(toc, [section("a", `<h2>Other</h2>${filler(2000)}`)])).toEqual(toc);
  });

  it("adds the parts of long chapters under a flat table of contents", () => {
    const toc = [entry("CHAPTER ONE: A RESULT", "c1"), entry("Title", "t")];
    const out = completeToc(toc, [
      section("t", "<h1>Title</h1><h2>Author</h2>"),
      section("c1", `<h2>Chapter one: a result</h2><h3>1</h3>${filler(900)}<h3 id="two">2</h3>${filler(900)}`),
    ]);
    expect(out.map((e) => [e.label, e.depth])).toEqual([["Title", 0], ["CHAPTER ONE: A RESULT", 0], ["1", 1], ["2", 1]]);
    expect(out[3]!.fragment).toBe("two");
    expect(out[2]!.fragment).toMatch(/^ez-toc-/);
  });

  it("builds contents from headings when the book has none", () => {
    const out = completeToc([], [
      section("a", "<h1>Book</h1><h2>First</h2><p>text</p>"),
      section("b", "<h2>Second</h2><h3>*</h3>"),
    ]);
    expect(out.map((e) => [e.label, e.path, e.depth])).toEqual([["Book", "a", 0], ["First", "a", 1], ["Second", "b", 1]]);
  });
});

describe("lead picture", () => {
  it("finds a photo that opens a recipe", () => {
    const root = document.createElement("section");
    root.innerHTML = `<p class="image"><a id="pg35"></a><img src="x.jpg"></p><h2>Fries</h2><p>Mix.</p>`;
    expect(leadPicture(root)?.className).toBe("image");
  });

  it("ignores text that comes before the picture and picture-only files", () => {
    const text = document.createElement("section");
    text.innerHTML = `<h2>Title</h2><img src="x.jpg">`;
    expect(leadPicture(text)).toBeNull();
    const only = document.createElement("section");
    only.innerHTML = `<div><img src="cover.jpg"></div>`;
    expect(leadPicture(only)).toBeNull();
  });
});

describe("page top and following blocks", () => {
  it("follows the first element with content down to the heading", () => {
    const root = document.createElement("section");
    root.innerHTML = `<a id="pg1"></a><div class="wrap"><span></span><h1>Title</h1><p>Text</p></div>`;
    expect(topChain(root).map((e) => e.localName)).toEqual(["div", "h1"]);
  });

  it("lists what comes after an element, leaving its own parents out", () => {
    const root = document.createElement("section");
    root.innerHTML = `<div><p class="pic"></p><h2>Name</h2></div><div class="box"></div>`;
    const pic = root.querySelector(".pic")!;
    expect(blocksAfter(pic, root).map((e) => e.localName + (e.className ? "." + e.className : ""))).toEqual(["h2", "div.box"]);
  });
});

describe("tables side by side", () => {
  it("puts tables that follow each other in one row and leaves a lone table alone", () => {
    const root = document.createElement("section");
    root.innerHTML = `<table id="a"></table> <table id="b"></table>
<table id="c"></table><p>Text</p><table id="d"></table>`;
    expect(rowTables(root)).toBe(1);
    expect(Array.from(root.querySelectorAll(".ez-row > table")).map((t) => t.id)).toEqual(["a", "b", "c"]);
    expect(root.querySelector("#d")!.parentElement).toBe(root);
    expect(rowTables(root)).toBe(0);
  });
});
