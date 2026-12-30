import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import type { TextItem } from "pdfjs-dist/types/src/display/api";
import { shareOfWidth } from "./letter-widths";
import { hasRealText } from "./live-text";
import { mendLetters } from "./mend-letters";
import type { OcrResult } from "./ocr-modal";
import { drawingsOn } from "./page-drawings";
import { hasCaption, withFigures } from "./page-figures";
import type { ReadingPlace, Sentence, SpeechSource } from "./read-aloud";
import { guessReadingLanguage, readingLanguage } from "./reading-language";
import {
  joined, type Line, pageEdges, type PageEdge, type Paragraph, readingOrder, type Resumption, resumption, rowsOf, withoutFurniture,
} from "./reading-order";
import { splitSentences } from "./sentences";
import { spokenText } from "./spoken-text";
import { wordSpans } from "./spoken-words";
import { bodySize, type TextRun } from "./text-layout";

export interface PageBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpokenDocumentView {
  top(): { page: number; y: number };
  shows(box: PageBox): boolean;
  scrollTo(box: PageBox): void;
  mark(boxes: readonly PageBox[]): void;
  markWord(boxes: readonly PageBox[]): void;
}

export type ScanReader = (page: PDFPageProxy) => Promise<OcrResult | null>;

interface PageText {
  rows: Line[][];
  width: number;
  height: number;
  scanned: boolean;
  families: ReadonlyMap<string, string>;
}

interface PagePiece {
  page: number;
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  size: number;
  letters: string;
  family: string | undefined;
}

interface PdfSentence extends Sentence {
  readonly page: number;
  readonly index: number;
  readonly boxes: readonly PageBox[];
  words(): PageBox[][];
}

const NEIGHBOURS = [-2, -1, 1, 2] as const;
const MAX_EMPTY_PAGES = 10;
const MAX_SLANT = 0.17;
const ASCENT = 0.92;
const LINE_BOX = 1.2;
const TALL_LETTER = 0.74;
const SMALL_LETTER = 0.54;
const BELOW_LINE = 0.2;
const SIZE_NOISE = 0.12;
const CLICK_SLACK = 0.004;
const EMPTY: PageText = { rows: [], width: 1, height: 1, scanned: false, families: new Map() };

export function runsOf(items: readonly unknown[], transform: readonly number[]): TextRun[] {
  const [ta, tb, tc, td, te, tf] = transform as [number, number, number, number, number, number];
  return items.flatMap((item): TextRun[] => {
    if (!(item as TextItem).str?.trim()) return [];
    const { str, width, fontName, transform: m } = item as TextItem;
    const [a, b, , , e, f] = m as [number, number, number, number, number, number];
    const [dx, dy] = [ta * a + tc * b, tb * a + td * b];
    const size = Math.hypot(dx, dy);
    if (dx <= 0 || Math.abs(dy) > dx * MAX_SLANT) return [];
    return [{ str: mendLetters(str), font: fontName, x: ta * e + tc * f + te, y: tb * e + td * f + tf, width, size }];
  });
}

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
const tallness = (word: string): number => (/[^acegmnopqrsuvwxyzæœç.,;:…_-]/u.test(word) ? TALL_LETTER : SMALL_LETTER);
const depth = (word: string): number => (/[gjpqyçQ()[\],;]/u.test(word) ? BELOW_LINE : 0);

export function scannedRuns(result: OcrResult, width: number, height: number): TextRun[] {
  const lines = result.lines.filter(({ words }) => words.length > 0).map(({ words }) => {
    const size = median(words.map((w) => (w.h * height) / (tallness(w.text) + depth(w.text))));
    const y = median(words.map((w) => (w.y + w.h) * height - depth(w.text) * size));
    return words.map((w) => ({ str: w.text, x: w.x * width, y, width: w.w * width, size }));
  });
  const body = bodySize(lines.flat());
  return lines.flat().map((run) => (Math.abs(run.size - body) <= body * SIZE_NOISE ? { ...run, size: body } : run));
}

export class PdfSpeech implements SpeechSource {
  private readonly texts = new Map<number, Promise<PageText>>();
  private readonly rows = new Map<number, Promise<Line[][]>>();
  private readonly paragraphs = new Map<number, Promise<Paragraph[]>>();
  private readonly sentences = new Map<number, Promise<PdfSentence[]>>();
  private shown: PdfSentence | null = null;
  private words: PageBox[][] = [];
  private word: PageBox | null = null;
  private language: string | null = null;

  constructor(
    private readonly doc: PDFDocumentProxy,
    private readonly view: SpokenDocumentView,
    private readonly readScan: ScanReader,
  ) {}

  async declaredLanguage(): Promise<string | null> {
    const info = (await this.doc.getMetadata().catch(() => null))?.info as { Language?: string } | undefined;
    this.language = info?.Language || null;
    return this.language;
  }

  async sample(): Promise<string> {
    const first = await this.visible();
    return first ? (await this.sentencesOn((first as PdfSentence).page)).map((sentence) => sentence.text).join(" ") : "";
  }

  async visible(): Promise<Sentence | null> {
    const { page, y } = this.view.top();
    const here = await this.sentencesOn(page);
    return here.find(({ boxes }) => boxes[0]!.y + boxes[0]!.height / 2 >= y) ?? this.edgeOf(page + 1, 1);
  }

  async next(sentence: Sentence): Promise<Sentence | null> {
    const { page, index } = sentence as PdfSentence;
    return (await this.sentencesOn(page))[index + 1] ?? this.edgeOf(page + 1, 1);
  }

  async previous(sentence: Sentence): Promise<Sentence | null> {
    const { page, index } = sentence as PdfSentence;
    return (await this.sentencesOn(page))[index - 1] ?? this.edgeOf(page - 1, -1);
  }

  placeOf(sentence: Sentence): ReadingPlace {
    return { page: (sentence as PdfSentence).page, pages: this.doc.numPages };
  }

  show(sentence: Sentence | null, jumped = false): void {
    const next = sentence as PdfSentence | null;
    const follows = jumped || !this.shown || this.view.shows(this.shown.boxes[0]!);
    this.shown = next;
    this.words = next?.words() ?? [];
    this.word = null;
    this.view.mark(next?.boxes ?? []);
    this.view.markWord([]);
    if (next && follows && !this.view.shows(next.boxes[0]!)) this.view.scrollTo(next.boxes[0]!);
  }

  showWord(sentence: Sentence, index: number): void {
    const boxes = this.words[index] ?? [];
    const [box] = boxes;
    if (sentence !== this.shown || !box) return;
    const follows = this.word !== null && this.view.shows(this.word);
    this.word = box;
    this.view.markWord(boxes);
    if (follows && !this.view.shows(box)) this.view.scrollTo(box);
  }

  async at(page: number, x: number, y: number): Promise<Sentence | null> {
    const inside = (box: PageBox) => box.page === page
      && x >= box.x - CLICK_SLACK && x <= box.x + box.width + CLICK_SLACK
      && y >= box.y - CLICK_SLACK && y <= box.y + box.height + CLICK_SLACK;
    const near = [...await this.sentencesOn(page), ...(await this.sentencesOn(page - 1)).slice(-1)];
    return near.find((sentence) => sentence.boxes.some(inside)) ?? null;
  }

  private async edgeOf(page: number, direction: 1 | -1): Promise<PdfSentence | null> {
    for (let i = 0; i < MAX_EMPTY_PAGES; i++) {
      const at = page + i * direction;
      if (at < 1 || at > this.doc.numPages) return null;
      const sentences = await this.sentencesOn(at);
      if (sentences.length > 0) return sentences[direction === 1 ? 0 : sentences.length - 1]!;
    }
    return null;
  }

  private remembered<T>(kept: Map<number, Promise<T>>, page: number, none: T, make: () => Promise<T>): Promise<T> {
    if (page < 1 || page > this.doc.numPages) return Promise.resolve(none);
    let found = kept.get(page);
    if (!found) {
      found = make().catch(() => none);
      kept.set(page, found);
    }
    return found;
  }

  private textOf(page: number): Promise<PageText> {
    return this.remembered(this.texts, page, EMPTY, async () => {
      const proxy = await this.doc.getPage(page);
      const { width, height, transform } = proxy.getViewport({ scale: 1 });
      const { items, styles } = await proxy.getTextContent();
      const families = new Map(Object.entries(styles ?? {}).map(([font, style]) => [font, style.fontFamily]));
      const scanned = !hasRealText(items);
      return { rows: scanned ? [] : rowsOf(runsOf(items, transform)), width, height, scanned, families };
    });
  }

  private rowsOn(page: number): Promise<Line[][]> {
    return this.remembered(this.rows, page, [], async () => {
      const { rows, width, height, scanned } = await this.textOf(page);
      if (!scanned) return rows;
      const result = await this.readScan(await this.doc.getPage(page));
      return result ? rowsOf(scannedRuns(result, width, height)) : [];
    });
  }

  private async edgesOf(page: number, scanned: boolean): Promise<PageEdge[]> {
    const text = await this.textOf(page);
    return text.scanned === scanned ? pageEdges(await this.rowsOn(page), text.height) : [];
  }

  private paragraphsOn(page: number): Promise<Paragraph[]> {
    return this.remembered(this.paragraphs, page, [], async () => {
      const { width, height, scanned } = await this.textOf(page);
      const rows = await this.rowsOn(page);
      if (rows.length === 0) return [];
      const neighbours = await Promise.all(NEIGHBOURS.map((step) => this.edgesOf(page + step, scanned)));
      const text = withoutFurniture(rows, height, neighbours.flat());
      if (scanned || !hasCaption(text)) return readingOrder(text, height);
      const proxy = await this.doc.getPage(page);
      const drawings = await drawingsOn(proxy, proxy.getViewport({ scale: 1 }).transform).catch(() => []);
      return readingOrder(withFigures(text, drawings, width, height), height);
    });
  }

  private async runsOver(page: number): Promise<Resumption | null> {
    if ((await this.textOf(page)).scanned !== (await this.textOf(page + 1)).scanned) return null;
    return resumption(await this.paragraphsOn(page), await this.paragraphsOn(page + 1));
  }

  private splitLanguage(text: string): string {
    const guess = guessReadingLanguage(text);
    return (guess !== "other" && guess) || readingLanguage(this.language) || "en";
  }

  async printedText(page: number): Promise<string | null> {
    const { rows, scanned } = await this.textOf(page);
    return scanned ? null : rows.flat().flatMap((line) => line.runs.map((run) => run.str)).join(" ");
  }

  sentencesOn(page: number): Promise<PdfSentence[]> {
    return this.remembered(this.sentences, page, [], async () => {
      const paragraphs = await this.paragraphsOn(page);
      const language = this.splitLanguage(paragraphs.map((p) => p.text).join(" "));
      const started = await this.runsOver(page - 1);
      const goesOn = await this.runsOver(page);
      const rest = goesOn && (await this.paragraphsOn(page + 1))[goesOn.to]!;
      const here = await this.textOf(page);
      const after = await this.textOf(page + 1);
      const found: Omit<PdfSentence, "index">[] = [];
      paragraphs.forEach((paragraph, i) => {
        const spans = splitSentences(paragraph.text, language);
        const own = started?.to === i ? spans.slice(1) : spans;
        const runsOn = rest !== null && goesOn?.from === i;
        const whole = runsOn ? joined(paragraph, rest) : paragraph;
        const pieces: PagePiece[] = whole.pieces.map((piece, n) => {
          const own = n < paragraph.pieces.length;
          return {
            ...piece,
            page: own ? page : page + 1,
            letters: whole.text.slice(piece.start, piece.end),
            family: (own ? here : after).families.get(piece.font ?? ""),
          };
        });
        const boxes = (start: number, end: number) => boxesOf(pieces, start, end, (p) => (p === page ? here : after));
        own.forEach((span, n) => {
          const last = n === own.length - 1;
          const { start, end } = last && runsOn
            ? splitSentences(whole.text, language).find((s) => s.start <= span.start && s.end >= span.end) ?? span
            : span;
          const raw = whole.text.slice(start, end);
          const text = spokenText(raw);
          found.push({
            page,
            text,
            endsParagraph: last && !runsOn,
            boxes: boxes(start, end),
            words: () => wordSpans(raw, text).map((word) => boxes(start + word.start, start + word.end)),
          });
        });
      });
      return found.filter((sentence) => sentence.boxes.length > 0 && sentence.text).map((sentence, index) => ({ ...sentence, index }));
    });
  }
}

function boxesOf(pieces: readonly PagePiece[], start: number, end: number, sizeOf: (page: number) => { width: number; height: number }): PageBox[] {
  const boxes: PageBox[] = [];
  let line: { page: number; y: number; right: number } | null = null;
  for (const piece of pieces) {
    const [from, to] = [Math.max(start, piece.start), Math.min(end, piece.end)];
    if (from >= to) continue;
    const { width, height } = sizeOf(piece.page);
    const [x, right] = [from, to].map((at) => piece.x + piece.width * shareOfWidth(piece.letters, at - piece.start, piece.family)) as [number, number];
    const box: PageBox = {
      page: piece.page,
      x: x / width,
      y: (piece.y - piece.size * ASCENT) / height,
      width: (right - x) / width,
      height: (piece.size * LINE_BOX) / height,
    };
    const last = boxes[boxes.length - 1];
    if (last && line && line.page === piece.page && Math.abs(line.y - piece.y) < piece.size * 0.5 && x >= line.right - piece.size && x - line.right < piece.size * 3) {
      last.width = Math.max(last.x + last.width, box.x + box.width) - last.x;
      const bottom = Math.max(last.y + last.height, box.y + box.height);
      last.y = Math.min(last.y, box.y);
      last.height = bottom - last.y;
    } else {
      boxes.push(box);
    }
    line = { page: piece.page, y: piece.y, right };
  }
  return boxes;
}
