import type { DocKind } from "./doc-workspace";
import { EpubBook, type Book } from "./epub-book";
import { CbzBook } from "./book-cbz";
import { HtmlBook, TextBook } from "./book-text";
import { codeLanguage } from "./code-files";
import type { Translations } from "./i18n";
import type { ReaderPanel } from "./reader-panel";
import type { ScreenDocument } from "./screen-document";
import type { SearchPill } from "./search-pill";
import type { VoiceHost } from "./speaker";
import type { ReaderTool } from "./toolbar";

export const BOOK_EXTENSIONS = ["epub", "cbz", "txt", "html", "htm", "md", "markdown", "svg"] as const;

const BOOK = new RegExp(`\\.(${BOOK_EXTENSIONS.join("|")})$`, "i");

export interface BookReaderDeps {
  openUrl(url: string): void;
  titleChanged(title: string | null): void;
  closeRequested(): void;
  toolsChanged(): void;
  zoomChanged(percent: number): void;
  forwardKey(e: KeyboardEvent): void;
  readonly search: SearchPill;
}

export interface SpokenReaderDeps extends BookReaderDeps {
  notify(text: string, isError?: boolean): void;
  voiceHost: VoiceHost;
}

export interface Place {
  readonly left: number;
  readonly top: number;
}

export type BookExport = "pdf" | "audio";

export interface BookReader extends ScreenDocument {
  readonly kind: DocKind;
  readonly can: ReadonlySet<ReaderTool>;
  readonly panel: ReaderPanel;
  readonly tools?: HTMLElement;
  readonly isOpen: boolean;
  readonly current: Book | null;
  readonly title: string;
  readonly file: string;
  readonly place: Place | null;
  readonly audioPages: number | null;
  open(file: string, book: Book, place?: Place | null): Promise<void>;
  close(): void;
  allowExport(to: BookExport): void;
  applyTranslations(t: Translations): void;
}

export function isBookPath(path: string): boolean {
  return BOOK.test(path) || codeLanguage(path) !== null;
}

export async function openBook(path: string, bytes: Uint8Array): Promise<Book> {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase();
  switch (ext) {
    case "cbz": return CbzBook.open(bytes);
    case "txt": return TextBook.withChapters(bytes) ?? (await import("./code-book")).CodeBook.prose(bytes);
    case "html":
    case "htm": return HtmlBook.open(bytes);
    case "md":
    case "markdown": return (await import("./markdown-book")).MarkdownBook.open(bytes);
    case "svg": return (await import("./svg-book")).SvgBook.open(bytes);
    case "epub": return EpubBook.open(bytes);
    default: return (await import("./code-book")).CodeBook.open(path, bytes);
  }
}
