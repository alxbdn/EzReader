import { caretAt, type DomSentence, paintSpoken, READ_ALOUD_HIGHLIGHT, sentencesIn, SPOKEN_WORD_HIGHLIGHT } from "./dom-sentences";
import type { SpokenPages } from "./audio-export";
import type { ReadingPlace, Sentence, SpeechSource } from "./read-aloud";

export interface BookPages {
  readonly sectionElements: readonly HTMLElement[];
  readonly sectionStarts: readonly number[];
  readonly currentPosition: { section: number } | null;
  readonly firstVisiblePage: number;
  readonly pageCount: number;
  readonly visiblePages: readonly number[];
  rangePage(range: Range): number;
  showPage(page: number): void;
}

interface EpubSentence extends DomSentence {
  readonly section: number;
  readonly index: number;
}

const SAMPLE_CHARACTERS = 6000;
const CLICK_SLACK = 4;

export class EpubSpeech implements SpeechSource, SpokenPages {
  private readonly sections = new Map<number, EpubSentence[]>();
  private readonly byPage = new Map<number, Map<number, EpubSentence[]>>();
  private shown: EpubSentence | null = null;
  private words: Range[] = [];
  private word: Range | null = null;

  constructor(
    private readonly doc: Document,
    private readonly pages: BookPages,
    private readonly bookLanguage: string | null,
    private readonly revealed: () => void,
  ) {}

  async declaredLanguage(): Promise<string | null> {
    return this.bookLanguage;
  }

  async printedText(page: number): Promise<string> {
    return (await this.sentencesOn(page)).map((sentence) => sentence.text).join(" ");
  }

  async sentencesOn(page: number): Promise<Sentence[]> {
    const starts = this.pages.sectionStarts;
    return starts.flatMap((start, section) => {
      const end = starts[section + 1] ?? Infinity;
      return start < page && end >= page - 1 ? this.pagesOf(section).get(page - 1) ?? [] : [];
    });
  }

  async sample(): Promise<string> {
    let text = "";
    for (let i = this.currentSection; i < this.pages.sectionElements.length && text.length < SAMPLE_CHARACTERS; i++) {
      text += ` ${this.sentences(i).map((sentence) => sentence.text).join(" ")}`;
    }
    return text.slice(0, SAMPLE_CHARACTERS);
  }

  async visible(): Promise<Sentence | null> {
    const section = this.currentSection;
    const page = this.pages.firstVisiblePage;
    return this.sentences(section).find((sentence) => this.pages.rangePage(sentence.range) >= page) ?? this.firstFrom(section + 1, 1);
  }

  async next(sentence: Sentence): Promise<Sentence | null> {
    const { section, index } = sentence as EpubSentence;
    return this.sentences(section)[index + 1] ?? this.firstFrom(section + 1, 1);
  }

  async previous(sentence: Sentence): Promise<Sentence | null> {
    const { section, index } = sentence as EpubSentence;
    return this.sentences(section)[index - 1] ?? this.firstFrom(section - 1, -1);
  }

  placeOf(sentence: Sentence): ReadingPlace {
    return { page: this.pages.rangePage((sentence as EpubSentence).range) + 1, pages: this.pages.pageCount };
  }

  show(sentence: Sentence | null, jumped = false): void {
    const next = sentence as EpubSentence | null;
    const follows = jumped || !this.shown || this.isVisible(this.shown);
    this.shown = next;
    this.words = next?.words() ?? [];
    this.word = null;
    paintSpoken(this.doc, READ_ALOUD_HIGHLIGHT, next?.range ?? null);
    paintSpoken(this.doc, SPOKEN_WORD_HIGHLIGHT, null);
    if (next && follows) this.reveal(next.range);
  }

  showWord(sentence: Sentence, index: number): void {
    const range = this.words[index];
    if (sentence !== this.shown || !range || range.collapsed) return;
    const follows = this.word !== null && this.onScreen(this.word);
    this.word = range;
    paintSpoken(this.doc, SPOKEN_WORD_HIGHLIGHT, range);
    if (follows) this.reveal(range);
  }

  at(x: number, y: number): Sentence | null {
    const caret = caretAt(this.doc, x, y);
    const element = caret?.node instanceof Element ? caret.node : caret?.node.parentElement;
    const section = this.pages.sectionElements.findIndex((el) => el.contains(element ?? null));
    if (!caret || section < 0) return null;
    const found = this.sentences(section).find(({ range }) => range.comparePoint(caret.node, caret.offset) <= 0);
    const hit = Array.from(found?.range.getClientRects() ?? []).some(
      (r) => x >= r.left - CLICK_SLACK && x <= r.right + CLICK_SLACK && y >= r.top - CLICK_SLACK && y <= r.bottom + CLICK_SLACK,
    );
    return hit ? found! : null;
  }

  private get currentSection(): number {
    return this.pages.currentPosition?.section ?? 0;
  }

  private isVisible(sentence: EpubSentence): boolean {
    return this.onScreen(sentence.range);
  }

  private onScreen(range: Range): boolean {
    return this.pages.visiblePages.includes(this.pages.rangePage(range));
  }

  private reveal(range: Range): void {
    if (this.onScreen(range)) return;
    this.pages.showPage(this.pages.rangePage(range));
    this.revealed();
  }

  private firstFrom(section: number, direction: 1 | -1): EpubSentence | null {
    for (let i = section; i >= 0 && i < this.pages.sectionElements.length; i += direction) {
      const sentences = this.sentences(i);
      if (sentences.length > 0) return sentences[direction === 1 ? 0 : sentences.length - 1]!;
    }
    return null;
  }

  private pagesOf(section: number): Map<number, EpubSentence[]> {
    let found = this.byPage.get(section);
    if (!found) {
      found = new Map();
      for (const sentence of this.sentences(section)) {
        const page = this.pages.rangePage(sentence.range);
        const there = found.get(page);
        if (there) there.push(sentence);
        else found.set(page, [sentence]);
      }
      this.byPage.set(section, found);
    }
    return found;
  }

  private sentences(section: number): EpubSentence[] {
    let found = this.sections.get(section);
    if (!found) {
      const el = this.pages.sectionElements[section]!;
      found = sentencesIn(el, el.lang || this.bookLanguage || "en").map((sentence, index) => ({ ...sentence, section, index }));
      this.sections.set(section, found);
    }
    return found;
  }
}
