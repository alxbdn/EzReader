import { EpubBook, type Book } from "./epub-book";
import { CbzBook } from "./book-cbz";
import { HtmlBook, TextBook } from "./book-text";
import type { Translations } from "./i18n";

export const BOOK_EXTENSIONS = ["epub", "cbz", "txt", "html", "htm", "md", "markdown", "svg"] as const;

const BOOK = new RegExp(`\\.(${BOOK_EXTENSIONS.join("|")})$`, "i");

const SCROLLING = /\.(html?|md|markdown|svg)$/i;

export interface BookReaderDeps {
  openUrl(url: string): void;
  titleChanged(title: string | null): void;
  closeRequested(): void;
  convertRequested(): void;
  forwardKey(e: KeyboardEvent): void;
  themeToggled(dark: boolean): void;
}

export interface BookReader {
  readonly isOpen: boolean;
  readonly current: Book | null;
  readonly title: string;
  open(path: string, bytes: Uint8Array): Promise<void>;
  close(): void;
  zoomStep(dir: 1 | -1): void;
  fitPage(): void;
  handleKey(e: KeyboardEvent): boolean;
  setCanConvert(can: boolean): void;
  setConverting(busy: boolean): void;
  applyTranslations(t: Translations): void;
}

export function isScrollingPage(path: string): boolean {
  return SCROLLING.test(path);
}

export function isBookPath(path: string): boolean {
  return BOOK.test(path);
}

export async function openBook(path: string, bytes: Uint8Array): Promise<Book> {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  switch (ext) {
    case "cbz": return CbzBook.open(bytes);
    case "txt": return TextBook.open(bytes);
    case "html":
    case "htm": return HtmlBook.open(bytes);
    case "md":
    case "markdown": return (await import("./markdown-book")).MarkdownBook.open(bytes);
    case "svg": return (await import("./svg-book")).SvgBook.open(bytes);
    default: return EpubBook.open(bytes);
  }
}
