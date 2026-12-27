// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { isBookPath, isScrollingPage, openBook } from "../books";
import { DataUrls, EpubError } from "../epub-book";
import { printableHtml } from "../epub-pdf";
import { isImagePath } from "../pictures";
import { svgSize } from "../svg-book";

const svg = (attributes: string, content = "") => `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${content}</svg>`;
const bytes = (text: string) => new TextEncoder().encode(text);
const root = (attributes: string) => new DOMParser().parseFromString(svg(attributes), "image/svg+xml").documentElement;

async function read(text: string) {
  const book = await openBook("plan.svg", bytes(text));
  return { book, chapter: await book.chapter(0, new DataUrls()) };
}

describe("SVG pictures", () => {
  it("open in the scrolling reader, not as a new PDF", () => {
    expect(isBookPath("C:\\Plans\\Network.SVG")).toBe(true);
    expect(isScrollingPage("/plans/network.drawio.svg")).toBe(true);
    expect(isImagePath("/plans/network.svg")).toBe(false);
  });

  it("stay inside an image, byte for byte", async () => {
    const file = svg('width="400" height="200"', '<script>alert(1)</script><rect width="9" height="9"/>');
    const { chapter } = await read(file);
    expect(chapter.picture).toBe(true);
    expect(chapter.body.children).toHaveLength(1);
    const src = chapter.body.querySelector("img")!.getAttribute("src")!;
    expect(src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(src.split(",")[1]!)).toBe(file);
    expect(chapter.body.innerHTML).not.toContain("<script");
  });

  it("take their size from the file", () => {
    expect(svgSize(root('width="640" height="480px"'))).toEqual({ width: 640, height: 480 });
    expect(svgSize(root('width="1in" height="25.4mm"'))).toEqual({ width: 96, height: 96 });
    expect(svgSize(root('width="100%" height="100%" viewBox="0 0 800 600"'))).toEqual({ width: 800, height: 600 });
    expect(svgSize(root('viewBox="-10,-10,50,25"'))).toEqual({ width: 50, height: 25 });
    expect(svgSize(root('width="100" viewBox="0 0 50 25"'))).toEqual({ width: 100, height: 50 });
    expect(svgSize(root(""))).toEqual({ width: 300, height: 150 });
    expect(svgSize(root('width="-4" height="calc(2px)" viewBox="none"'))).toEqual({ width: 300, height: 150 });
  });

  it("show a small icon larger, and a plan at its own size", async () => {
    expect((await read(svg('width="24" height="12"'))).chapter.styles[0]).toContain("min(320px, 100%");
    expect((await read(svg('width="2400" height="1200"'))).chapter.styles[0]).toContain("min(2400px, 100%");
  });

  it("accept a declared encoding, a byte order mark and leading spaces", async () => {
    await expect(read(`\uFEFF<?xml version="1.0"?>\n${svg('width="9"')}`)).resolves.toBeDefined();
    await expect(read(`\n${svg('width="9"')}`)).resolves.toBeDefined();
    const latin = Uint8Array.from(`<?xml version="1.0" encoding="ISO-8859-1"?>${svg("", "<title>\u00e9</title>")}`, (c) => c.charCodeAt(0));
    await expect(openBook("a.svg", latin)).resolves.toBeDefined();
  });

  it("refuse a file that is not an SVG picture", async () => {
    for (const text of ["", "hello", "<html></html>", "<svg/>", svg("", "<rect>")]) {
      await expect(openBook("a.svg", bytes(text))).rejects.toBeInstanceOf(EpubError);
    }
  });

  it("print as a picture", async () => {
    const { chapter } = await read(svg('width="400" height="200"'));
    const html = printableHtml(chapter, "Plan");
    expect(html).toContain('<img src="data:image/svg+xml;base64,');
    expect(html).toContain("img-src data:");
  });
});
