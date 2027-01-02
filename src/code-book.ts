import { decodeText } from "./book-text";
import { codeLanguage } from "./code-files";
import { highlightCode } from "./code-highlight";
import { CommandError } from "./errors";
import { EpubError, type Book, type BookInfo, type Chapter } from "./epub-book";
import { TEXT_PAGE_CSS } from "./text-page";

const PAGE = "page";
const MAX_BYTES = 20 * 1024 * 1024;

const CODE_PAGE_CSS = `
${TEXT_PAGE_CSS}
body { margin: 0; font: 1rem/1.6 "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; }
pre { box-sizing: border-box; width: max-content; min-width: 100%; margin: 0; padding: 0.875rem 3.5rem 2rem 0; tab-size: 4; }
pre[data-lines] { display: flex; font-size: 1rem; }
pre[data-lines]::before { content: attr(data-lines); position: sticky; left: 0; flex: none; box-sizing: border-box; min-width: 3.5rem; padding: 0 1rem; background: var(--page); color: var(--quiet); font-family: Consolas, "Cascadia Mono", ui-monospace, Menlo, "DejaVu Sans Mono", monospace; font-size: 0.875em; text-align: right; white-space: pre; user-select: none; }
pre.ez-prose { width: auto; max-width: 60rem; padding-left: 1.5rem; white-space: pre-wrap; overflow-wrap: anywhere; }
.ez-copy { position: fixed; top: 0.625rem; right: 0.75rem; }
`;

export class CodeBook implements Book {
  readonly scrolls = true;
  readonly followsTheme = true;
  readonly isText = true;
  readonly info: BookInfo = { title: "", author: "", language: "", spine: [PAGE], toc: [] };

  private constructor(private readonly text: string, private readonly language: string | null) {}

  static open(path: string, bytes: Uint8Array): CodeBook {
    return CodeBook.show(bytes, codeLanguage(path) ?? "");
  }

  static prose(bytes: Uint8Array): CodeBook {
    return CodeBook.show(bytes, null);
  }

  private static show(bytes: Uint8Array, language: string | null): CodeBook {
    if (bytes.length > MAX_BYTES) throw new CommandError("too-large", "too large");
    const text = decodeText(bytes).replace(/\r\n?/g, "\n");
    if (text.includes("\u0000")) throw new EpubError("binary", "not a text file");
    return new CodeBook(text, language);
  }

  async chapter(index: number): Promise<Chapter> {
    if (index !== 0) throw new EpubError("invalid", "no such chapter");
    const doc = document.implementation.createHTMLDocument("");
    const pre = doc.createElement("pre");
    const code = doc.createElement("code");
    const colored = this.language ? highlightCode(this.text, this.language) : null;
    if (colored === null) code.textContent = this.text;
    else code.innerHTML = colored;
    if (this.language === null) pre.className = "ez-prose";
    else pre.dataset["lines"] = lineNumbers(this.text);
    pre.append(code);
    doc.body.append(pre);
    return { path: PAGE, language: "", bodyClass: "", styles: [CODE_PAGE_CSS], body: doc.body };
  }
}

function lineNumbers(text: string): string {
  const lines = text.replace(/\n$/, "").split("\n").length;
  return Array.from({ length: lines }, (_, i) => i + 1).join("\n");
}
