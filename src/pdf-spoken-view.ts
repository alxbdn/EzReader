import type { PageBox, SpokenDocumentView } from "./pdf-speech";
import { type Band, type Box, sentenceBands, wordBands } from "./spoken-bands";

export interface PagesOnScreen {
  readonly currentPage: number;
  readonly pageViews: readonly { readonly wrapper: HTMLElement }[];
}

const BOTTOM_MARGIN = 24;
const READING_LINE = 0.2;
const SIDE_MARGIN = 24;

export class PdfSpokenView implements SpokenDocumentView {
  private boxes: readonly PageBox[] = [];
  private word: readonly PageBox[] = [];
  private marks: HTMLElement[] = [];
  private wordMarks: HTMLElement[] = [];

  constructor(private readonly pages: PagesOnScreen, private readonly scroller: HTMLElement) {}

  top(): { page: number; y: number } {
    const page = this.pages.currentPage;
    const paper = this.paper(page)?.getBoundingClientRect();
    const y = paper && paper.height > 0 ? (this.scroller.getBoundingClientRect().top - paper.top) / paper.height : 0;
    return { page, y: Math.max(0, y) };
  }

  shows(box: PageBox): boolean {
    const [at, view] = [this.place(box), this.scroller.getBoundingClientRect()];
    return at !== null && at.top >= view.top && at.bottom <= view.bottom - BOTTOM_MARGIN && at.left >= view.left && at.left < view.right - SIDE_MARGIN;
  }

  scrollTo(box: PageBox): void {
    const at = this.place(box);
    if (!at) return;
    const view = this.scroller.getBoundingClientRect();
    const aside = at.left < view.left || at.right > view.right;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.scroller.scrollTo({
      top: Math.max(0, this.scroller.scrollTop + at.top - view.top - view.height * READING_LINE),
      left: aside ? Math.max(0, this.scroller.scrollLeft + at.left - view.left - SIDE_MARGIN) : this.scroller.scrollLeft,
      behavior: still ? "auto" : "smooth",
    });
  }

  mark(boxes: readonly PageBox[]): void {
    this.boxes = boxes;
    this.marks = this.replaced(this.marks, boxes, "spoken-mark", sentenceBands);
  }

  markWord(boxes: readonly PageBox[]): void {
    this.word = boxes;
    this.wordMarks = this.replaced(this.wordMarks, boxes, "spoken-mark spoken-word", (lines, page) => wordBands(lines, sentenceBands(this.lines(this.boxes, page))));
  }

  redraw(): void {
    if (this.boxes.length > 0) this.mark(this.boxes);
    if (this.word.length > 0) this.markWord(this.word);
  }

  private lines(boxes: readonly PageBox[], page: number): Box[] {
    const { width, height } = this.paper(page)!.getBoundingClientRect();
    return boxes.filter((box) => box.page === page).map((box) => ({
      left: box.x * width,
      top: box.y * height,
      right: (box.x + box.width) * width,
      bottom: (box.y + box.height) * height,
    }));
  }

  private replaced(old: readonly HTMLElement[], boxes: readonly PageBox[], className: string, bandsOf: (lines: Box[], page: number) => Band[]): HTMLElement[] {
    for (const mark of old) mark.remove();
    return [...new Set(boxes.map((box) => box.page))].flatMap((page) => {
      const paper = this.paper(page);
      if (!paper) return [];
      const { width, height } = paper.getBoundingClientRect();
      const percent = (part: number, whole: number) => `${Number(((part / whole) * 100).toFixed(4))}%`;
      const marks = bandsOf(this.lines(boxes, page), page).map((band) => {
        const mark = document.createElement("div");
        mark.className = className;
        mark.style.left = percent(band.left, width);
        mark.style.top = percent(band.top, height);
        mark.style.width = percent(band.right - band.left, width);
        mark.style.height = percent(band.bottom - band.top, height);
        mark.style.setProperty("--round", `${band.radius}px`);
        return mark;
      });
      paper.append(...marks);
      return marks;
    });
  }

  spot(e: MouseEvent): { page: number; x: number; y: number } | null {
    const paper = (e.target as Element | null)?.closest<HTMLElement>(".page-wrapper");
    if (!paper || !this.scroller.contains(paper)) return null;
    const { left, top, width, height } = paper.getBoundingClientRect();
    return { page: Number(paper.dataset["page"]), x: (e.clientX - left) / width, y: (e.clientY - top) / height };
  }

  private paper(page: number): HTMLElement | undefined {
    return this.pages.pageViews[page - 1]?.wrapper;
  }

  private place(box: PageBox): { top: number; bottom: number; left: number; right: number } | null {
    const paper = this.paper(box.page)?.getBoundingClientRect();
    if (!paper) return null;
    const [top, left] = [paper.top + box.y * paper.height, paper.left + box.x * paper.width];
    return { top, left, bottom: top + box.height * paper.height, right: left + box.width * paper.width };
  }
}
