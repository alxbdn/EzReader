import { EpubError, type Book, type BookInfo, type Chapter } from "./epub-book";
import { ICON_FOLDER_OPEN } from "./icons";
import { TEXT_PAGE_CSS } from "./text-page";

const PAGE = "folder";

const FOLDER_PAGE_CSS = `
${TEXT_PAGE_CSS}
body { display: grid; place-content: center; justify-items: center; gap: 0.75rem; min-height: 100vh; margin: 0; padding: 1.5rem; box-sizing: border-box; color: var(--quiet); font: 0.875rem/1.5 "Inter", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif; text-align: center; }
svg { width: 2rem; height: 2rem; }
p { margin: 0; }
`;

export class FolderPage implements Book {
  readonly scrolls = true;
  readonly followsTheme = true;
  readonly isText = true;
  readonly info: BookInfo = { title: "", author: "", language: "", spine: [PAGE], toc: [] };

  constructor(private readonly advice: string) {}

  async chapter(index: number): Promise<Chapter> {
    if (index !== 0) throw new EpubError("invalid", "no such page");
    const doc = document.implementation.createHTMLDocument("");
    doc.body.innerHTML = ICON_FOLDER_OPEN;
    const text = doc.createElement("p");
    text.textContent = this.advice;
    doc.body.append(text);
    return { path: PAGE, language: "", bodyClass: "", styles: [FOLDER_PAGE_CSS], body: doc.body };
  }
}
