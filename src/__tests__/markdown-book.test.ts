// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isBookPath, isScrollingPage, openBook } from "../books";
import { ResourceUrls } from "../epub-book";
import { printableHtml } from "../epub-pdf";

async function read(text: string) {
  const book = await openBook("notes.md", new TextEncoder().encode(text));
  return { book, chapter: await book.chapter(0, new ResourceUrls()) };
}

describe("Markdown files", () => {
  it("open in the scrolling reader", () => {
    for (const path of ["README.md", "notes.MARKDOWN"]) {
      expect(isBookPath(path)).toBe(true);
      expect(isScrollingPage(path)).toBe(true);
    }
  });

  it("list every heading and resolve links between them", async () => {
    const { book, chapter } = await read("## Café & thé\n\n#### Détail\n\n## Café & thé\n\n[go](#café--thé-1)");
    expect(book.info.toc).toEqual([
      { label: "Café & thé", path: "page", fragment: "café--thé", depth: 0 },
      { label: "Détail", path: "page", fragment: "détail", depth: 2 },
      { label: "Café & thé", path: "page", fragment: "café--thé-1", depth: 0 },
    ]);
    expect(chapter.body.querySelector("a")!.getAttribute("data-ez-target")).toBe("page#café--thé-1");
    for (const { fragment } of book.info.toc) expect(chapter.body.querySelector(`[id="${fragment}"]`)).not.toBeNull();
  });

  it("take their title from the first main heading", async () => {
    expect((await read("intro\n\n# My *notes*\n")).book.info.title).toBe("My notes");
    expect((await read("## Only a section\n")).book.info.title).toBe("");
  });

  it("show tables and task lists", async () => {
    const { chapter } = await read("| A | B |\n| - | - |\n| 1 | 2 |\n\n- [x] done\n- [ ] to do\n- plain");
    expect(chapter.body.querySelectorAll("td")).toHaveLength(2);
    expect(Array.from(chapter.body.querySelectorAll(".ez-box"), (b) => b.getAttribute("aria-checked"))).toEqual(["true", "false"]);
    expect(chapter.body.querySelectorAll("li.ez-task")).toHaveLength(2);
  });

  it("color code in a named language and leave other code plain", async () => {
    const { chapter } = await read("```python\ndef f(): return \"<b>\"\n```\n\n```\ndef g(): <b>\n```\n\n```nope\nx\n```");
    const [python, plain, unknown] = Array.from(chapter.body.querySelectorAll("pre"));
    expect(python!.querySelector(".hljs-keyword")!.textContent).toBe("def");
    expect(python!.textContent).toBe("def f(): return \"<b>\"\n");
    expect(plain!.querySelector("span, b")).toBeNull();
    expect(plain!.textContent).toBe("def g(): <b>\n");
    expect(unknown!.textContent).toBe("x\n");
  });

  it("run no script, load no picture and take no style from the file", async () => {
    const { chapter } = await read([
      "<script>alert(1)</script><style>body{display:none}</style>",
      "<img src=x onerror=alert(1)>",
      "[bad](javascript:alert(1))",
      "![Build status](https://example.org/badge.svg) ![Diagram](docs/a.png)",
      "![inline](data:image/png;base64,AAAA)",
    ].join("\n\n"));
    expect(chapter.body.querySelector("script, style, [onerror]")).toBeNull();
    expect(chapter.body.innerHTML).not.toContain("javascript:");
    expect(chapter.styles.join()).not.toContain("display:none");
    expect(Array.from(chapter.body.querySelectorAll("img"), (i) => i.getAttribute("src"))).toEqual(["data:image/png;base64,AAAA"]);
    expect(chapter.body.textContent).toContain("Build status Diagram");
  });

  it("keep the fields at the top of a note readable", async () => {
    const { book, chapter } = await read("---\ntitle: Plan\ntags: [a]\n---\n\n# Plan\n");
    expect(book.info.toc.map((t) => t.label)).toEqual(["Plan"]);
    expect(chapter.body.querySelector("pre")!.textContent).toBe("title: Plan\ntags: [a]\n");
  });

  it("refuse an empty or binary file", async () => {
    await expect(read(" \n")).rejects.toThrow("empty file");
    await expect(read("a\u0000b")).rejects.toThrow("not a text file");
  });

  it("print with light colors", async () => {
    const { chapter } = await read("# Title\n");
    const html = printableHtml(chapter, "Title");
    expect(html).toContain("--page: #ffffff");
    expect(html).not.toContain("<html data-theme");
  });
});
