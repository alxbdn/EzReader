import { Marked } from "marked";
import { decodeText } from "./book-text";
import { CODE_CSS, highlightCode } from "./code-highlight";
import { EpubError, prepareChapter, type Book, type BookInfo, type Chapter, type ContentSource, type ResourceUrls } from "./epub-book";

const PAGE = "page";

const MARKDOWN_CSS = `
:root {
  color-scheme: light;
  --page: #ffffff; --text: #09090b; --quiet: #71717a; --fill: #f4f4f5; --line: #e4e4e7; --mark: #18181b; --mark-text: #fafafa; --button-line: #e4e4e7;
  --code-comment: #63636b; --code-keyword: #7c3aed; --code-string: #166534; --code-number: #a34a07; --code-title: #1d4ed8; --done: #16a34a;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --page: #09090b; --text: #fafafa; --quiet: #a1a1aa; --fill: #27272a; --line: #27272a; --mark: #fafafa; --mark-text: #18181b; --button-line: #3f3f46;
  --code-comment: #a1a1aa; --code-keyword: #c4b5fd; --code-string: #86efac; --code-number: #fcd34d; --code-title: #93c5fd; --done: #4ade80;
}
html { background: var(--page); }
body { box-sizing: border-box; max-width: 50rem; margin: 0 auto; padding: 2.25rem 2rem 4rem; background: var(--page); color: var(--text); font: 1rem/1.65 "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; overflow-wrap: break-word; }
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
code, kbd, samp { font-family: Consolas, "Cascadia Mono", ui-monospace, Menlo, "DejaVu Sans Mono", monospace; font-size: 0.875em; }
:not(pre) > code, kbd { padding: 0.125rem 0.375rem; border-radius: 4px; background: var(--fill); }
pre { padding: 0.875rem 1rem; border-radius: 8px; background: var(--fill); line-height: 1.55; overflow-x: auto; }
.ez-code { position: relative; margin: 0 0 1rem; }
.ez-code pre { margin: 0; }
.ez-copy { position: absolute; top: 0.375rem; right: 0.375rem; display: grid; place-items: center; width: 1.75rem; height: 1.75rem; padding: 0; border: 1px solid var(--button-line); border-radius: 6px; background: var(--page); color: var(--text); cursor: pointer; }
.ez-copy:hover { background: var(--fill); }
.ez-copy:focus-visible { outline: 2px solid var(--quiet); outline-offset: 2px; }
.ez-copy.done { color: var(--done); }
.ez-copy svg { width: 0.875rem; height: 0.875rem; }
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
${CODE_CSS}`;

const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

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
  readonly isMarkdown = true;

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
