// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { openBook } from "../books";
import { CODE_EXTENSIONS, codeLanguage } from "../code-files";
import { highlightCode } from "../code-highlight";
import { EpubError, ResourceUrls } from "../epub-book";
import dialog from "../../src-tauri/src/commands/dialog.rs?raw";

async function show(path: string, content: string | Uint8Array) {
  const book = await openBook(path, typeof content === "string" ? new TextEncoder().encode(content) : content);
  const { body } = await book.chapter(0, new ResourceUrls());
  return { book, body, pre: body.querySelector("pre")! };
}

describe("code files", () => {
  it("show their exact text with colors and line numbers", async () => {
    const source = "def half(n):\r\n\treturn n / 2  # <b>\r\n";
    const { book, pre, body } = await show("C:\\work\\half.py", source);
    expect(book.scrolls).toBe(true);
    expect(pre.textContent).toBe("def half(n):\n\treturn n / 2  # <b>\n");
    expect(pre.querySelector(".hljs-keyword")!.textContent).toBe("def");
    expect(pre.dataset["lines"]).toBe("1\n2");
    expect(body.querySelector("b")).toBeNull();
  });

  it("show a page of code as text and never as a page", async () => {
    const { body, pre } = await show("page.xml", "<script>alert(1)</script><img src=x onerror=alert(1)>");
    expect(body.querySelector("script, img")).toBeNull();
    expect(pre.textContent).toContain("<script>alert(1)</script>");
  });

  it("show text without colors when the type is unknown", async () => {
    const { pre } = await show("notes.unknown", "a < b\n\nc");
    expect(pre.querySelector("span")).toBeNull();
    expect(pre.textContent).toBe("a < b\n\nc");
    expect(pre.dataset["lines"]).toBe("1\n2\n3");
  });

  it("accept an empty file", async () => {
    expect((await show("__init__.py", "")).pre.textContent).toBe("");
  });

  it("refuse a file that is not text", async () => {
    await expect(openBook("app.bin", new Uint8Array([77, 90, 0, 1]))).rejects.toMatchObject({ kind: "binary" });
    await expect(openBook("app.bin", new Uint8Array([77, 90, 0, 1]))).rejects.toBeInstanceOf(EpubError);
  });

  it("refuse a file of more than 20 MB", async () => {
    await expect(openBook("huge.log", new Uint8Array(20 * 1024 * 1024 + 1).fill(65))).rejects.toMatchObject({ code: "too-large" });
  });

  it("have a known language for each colored extension", () => {
    for (const ext of CODE_EXTENSIONS) {
      const language = codeLanguage(`a.${ext}`)!;
      if (language) expect(highlightCode("x", language), ext).not.toBeNull();
    }
    expect(codeLanguage("C:\\work\\Dockerfile")).toBe("dockerfile");
    expect(codeLanguage("report.docx")).toBeNull();
  });

  it("are the same in the Open dialog", () => {
    const list = /CODE_EXTENSIONS: \[&str; \d+\] = \[([^\]]*)\]/.exec(dialog)![1]!;
    expect(Array.from(list.matchAll(/"([^"]+)"/g), (m) => m[1])).toEqual([...CODE_EXTENSIONS]);
  });
});

describe("text files", () => {
  it("keep their lines, with a number for each, when they have no chapters", async () => {
    const { book, pre } = await show("requirements.txt", "numpy==2.1\n\npandas==2.2\nscipy\n");
    expect(book.scrolls).toBe(true);
    expect(pre.textContent).toBe("numpy==2.1\n\npandas==2.2\nscipy\n");
    expect(pre.className).toBe("ez-prose");
    expect(Array.from(pre.querySelectorAll(".ez-line"), (line) => line.textContent)).toEqual(["numpy==2.1\n", "\n", "pandas==2.2\n", "scipy\n"]);
  });

  it("have their numbers in one column when they have many lines", async () => {
    const { pre } = await show("huge.txt", "x\n".repeat(20_001));
    expect(pre.querySelector(".ez-line")).toBeNull();
    expect(pre.dataset["lines"]!.endsWith("\n20001")).toBe(true);
  });

  it("stay books when they have chapters", async () => {
    const book = await openBook("novel.txt", new TextEncoder().encode("Chapter 1\n\nA dark\nnight.\n\nChapter 2\n\nThe end."));
    expect(book.scrolls).toBeUndefined();
    expect(book.info.toc).toHaveLength(2);
  });
});
