import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const FONTS_CSS = readFileSync("src/styles/fonts.css", "utf8");
const APP_CSS = readFileSync("src/styles/app.css", "utf8");
const MARKDOWN_TS = readFileSync("src/markdown-book.ts", "utf8");
const WEB_READER_TS = readFileSync("src/web-page-reader.ts", "utf8");

describe("UI fonts", () => {
  it("uses bundled Inter first in the app, Markdown and web-page font stacks", () => {
    expect(APP_CSS).toContain('@import "./fonts.css";');
    expect(APP_CSS).toMatch(/--font:\s*"Inter",/);
    expect(MARKDOWN_TS).toMatch(/font:\s*1rem\/1\.65\s+"Inter",/);
    expect(WEB_READER_TS).toContain("./styles/fonts.css?url");
    expect(WEB_READER_TS).toMatch(/font:\s*1rem\/1\.6\s+"Inter",/);
  });

  it("ships valid WOFF2 files and the OFL license for every declared face", () => {
    const urls = [...FONTS_CSS.matchAll(/url\("\.\/(fonts\/[^"]+)"\)/g)].map((m) => m[1]);
    expect(urls).toEqual([
      "fonts/Inter-Regular.woff2",
      "fonts/Inter-Italic.woff2",
      "fonts/Inter-Medium.woff2",
      "fonts/Inter-MediumItalic.woff2",
      "fonts/Inter-SemiBold.woff2",
      "fonts/Inter-SemiBoldItalic.woff2",
      "fonts/Inter-Bold.woff2",
      "fonts/Inter-BoldItalic.woff2",
    ]);
    for (const rel of urls) {
      const data = readFileSync(`src/styles/${rel}`);
      expect(data.subarray(0, 4).toString("ascii"), rel).toBe("wOF2");
    }
    expect(existsSync("src/styles/fonts/OFL.txt")).toBe(true);
    expect(readFileSync("src/styles/fonts/OFL.txt", "utf8")).toContain("SIL OPEN FONT LICENSE");
  });
});
