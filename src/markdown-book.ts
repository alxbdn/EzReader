import { Marked } from "marked";
import { decodeText } from "./book-text";
import { highlightCode } from "./code-highlight";
import { EpubError, prepareChapter, type Book, type BookInfo, type Chapter, type ContentSource, type ResourceUrls } from "./epub-book";
import { escapeHtml, TEXT_PAGE_CSS } from "./text-page";

const PAGE = "page";

const MARKDOWN_CSS = `
${TEXT_PAGE_CSS}
body { box-sizing: border-box; max-width: 50rem; margin: 0 auto; padding: 2.25rem 2rem 4rem; font: 1rem/1.65 "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; overflow-wrap: break-word; }
body > :first-child { margin-top: 0; }
p, ul, ol, dl, pre, table, blockquote, details { margin: 0 0 1rem; }
h1, h2, h3, h4, h5, h6 { margin: 1.75rem 0 0.75rem; font-weight: 600; line-height: 1.3; scroll-margin-top: 1rem; }
h1 { font-size: 1.875rem; font-weight: 700; letter-spacing: -0.02em; }
h2 { font-size: 1.375rem; }
h3 { font-size: 1.125rem; }
h4, h5, h6 { font-size: 1rem; }
h6 { color: var(--quiet); }
a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
ul, ol { padding-left: 1.75rem; }
li > ul, li > ol { margin-bottom: 0; }
li + li { margin-top: 0.25rem; }
li.ez-task { list-style: none; }
.ez-box { position: relative; display: inline-block; box-sizing: border-box; width: 1rem; height: 1rem; margin: 0 0.5rem 0 -1.5rem; border: 1px solid var(--quiet); border-radius: 4px; vertical-align: -0.15rem; }
.ez-box[aria-checked="true"] { border-color: var(--mark); background: var(--mark); }
.ez-box[aria-checked="true"]::after { content: ""; position: absolute; box-sizing: content-box; left: 0.3rem; top: 0.09rem; width: 0.2rem; height: 0.45rem; border: solid var(--mark-text); border-width: 0 2px 2px 0; transform: rotate(45deg); }
:not(pre) > code, kbd { padding: 0.125rem 0.375rem; border-radius: 4px; background: var(--fill); }
pre { padding: 0.875rem 1rem; border-radius: 8px; background: var(--fill); line-height: 1.55; overflow-x: auto; }
.ez-code { margin: 0 0 1rem; }
.ez-code pre { margin: 0; }
blockquote { margin-left: 0; margin-right: 0; padding-left: 1rem; border-left: 1px solid var(--quiet); color: var(--quiet); }
blockquote > :last-child { margin-bottom: 0; }
table { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-size: 0.9375rem; }
th, td { padding: 0.5rem 1.25rem 0.5rem 0; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; }
th { font-weight: 600; }
th[align="center"], td[align="center"] { text-align: center; }
th[align="right"], td[align="right"] { text-align: right; }
hr { margin: 2rem 0; border: 0; border-top: 1px solid var(--line); }
img { max-width: 100%; height: auto; }
.ez-picture { color: var(--quiet); }
`;

const marked = new Marked({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      const language = /^[^\s{,]+/.exec(lang ?? "")?.[0] ?? "";
      return `<pre><code>${highlightCode(text, language) ?? escapeHtml(text)}\n</code></pre>\n`;
    },
    checkbox({ checked }) {
      return `<span class="ez-box" role="checkbox" aria-disabled="true" aria-checked="${checked}"></span>`;
    },
  },
});

const FRONT_MATTER = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/;

function showFrontMatter(text: string): string {
  return text.replace(FRONT_MATTER, (_, fields: string) => `~~~~yaml\n${fields}\n~~~~\n\n`);
}

function slug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "").replace(/ /g, "-");
}

function nameHeadings(doc: Document): HTMLElement[] {
  const taken = new Set(Array.from(doc.querySelectorAll("[id]"), (el) => el.id));
  const headings = Array.from(doc.body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"));
  for (const heading of headings) {
    if (heading.id) continue;
    const base = slug(heading.textContent ?? "") || "section";
    let id = base;
    for (let n = 1; taken.has(id); n++) id = `${base}-${n}`;
    taken.add(id);
    heading.id = id;
  }
  return headings;
}

function replaceMissingPictures(doc: Document): void {
  for (const img of Array.from(doc.querySelectorAll("img"))) {
    if (/^data:image\//i.test(img.getAttribute("src") ?? "")) continue;
    const name = doc.createElement("span");
    name.className = "ez-picture";
    name.textContent = img.alt;
    img.replaceWith(name);
  }
}

export class MarkdownBook implements Book, ContentSource {
  readonly followsTheme = true;
  readonly isText = true;
  readonly readsAloud = true;
  readonly scrolls = true;

  private constructor(readonly info: BookInfo, private readonly doc: Document) {}

  static open(bytes: Uint8Array): MarkdownBook {
    const text = decodeText(bytes).replace(/\r\n?/g, "\n");
    if (text.includes("\u0000")) throw new EpubError("invalid", "not a text file");
    if (!text.trim()) throw new EpubError("invalid", "empty file");
    const html = marked.parse(showFrontMatter(text), { async: false });
    const doc = new DOMParser().parseFromString(html, "text/html");
    for (const el of Array.from(doc.querySelectorAll("style, link"))) el.remove();
    for (const box of Array.from(doc.querySelectorAll(".ez-box"))) box.closest("li")?.classList.add("ez-task");
    replaceMissingPictures(doc);
    const headings = nameHeadings(doc);
    const top = Math.min(...headings.map((h) => Number(h.localName[1])));
    const toc = headings.map((h) => ({
      label: (h.textContent ?? "").replace(/\s+/g, " ").trim(),
      path: PAGE,
      fragment: h.id,
      depth: Number(h.localName[1]) - top,
    })).filter((entry) => entry.label);
    const title = doc.body.querySelector("h1")?.textContent?.replace(/\s+/g, " ").trim() ?? "";
    return new MarkdownBook({ title, author: "", language: "", spine: [PAGE], toc }, doc);
  }

  async chapter(index: number, urls: ResourceUrls): Promise<Chapter> {
    if (index !== 0) throw new EpubError("invalid", "no such chapter");
    const chapter = await prepareChapter(this.doc.cloneNode(true) as Document, PAGE, this.info.language, this, urls);
    return { ...chapter, styles: [MARKDOWN_CSS] };
  }

  resolve(_from: string, href: string): { path: string; fragment: string } | null {
    if (!href.startsWith("#")) return null;
    let fragment = href.slice(1);
    try { fragment = decodeURIComponent(fragment); } catch {}
    return { path: PAGE, fragment };
  }

  async resource(): Promise<null> { return null; }

  async stylesheet(): Promise<null> { return null; }
}
