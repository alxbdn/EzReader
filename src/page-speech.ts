import { type DomSentence, sentenceAt, sentencesIn } from "./dom-sentences";
import type { ReadingPlace, Sentence, SpeechSource } from "./read-aloud";
import { guessReadingLanguage, readingLanguage } from "./reading-language";
import { SpokenMarks } from "./spoken-marks";

const SAMPLE_CHARACTERS = 12_000;
const READING_LINE = 0.2;
const BOTTOM_MARGIN = 24;

export class PageSpeech implements SpeechSource {
  private readonly text: string;
  private readonly sentences: readonly DomSentence[];
  private readonly marks: SpokenMarks;

  constructor(private readonly doc: Document, private readonly view: Window, private readonly scrolled: () => void) {
    this.text = Array.from(doc.body.children)
      .filter((el) => el.localName !== "pre" && el.firstElementChild?.localName !== "pre")
      .map((el) => el.textContent ?? "")
      .join(" ")
      .slice(0, SAMPLE_CHARACTERS);
    this.sentences = sentencesIn(doc.body, readingLanguage(guessReadingLanguage(this.text)) ?? "en", { codeBlocks: true });
    this.marks = new SpokenMarks(doc, { shows: (range) => this.shows(range), reveal: (range) => this.reveal(range) });
  }

  async declaredLanguage(): Promise<string | null> { return null; }

  async sample(): Promise<string> { return this.text; }

  async visible(): Promise<Sentence | null> {
    return this.sentences.find(({ range }) => range.getBoundingClientRect().bottom > 0) ?? null;
  }

  async next(sentence: Sentence): Promise<Sentence | null> { return this.beside(sentence, 1); }

  async previous(sentence: Sentence): Promise<Sentence | null> { return this.beside(sentence, -1); }

  placeOf(sentence: Sentence): ReadingPlace {
    return { page: this.sentences.indexOf(sentence as DomSentence) + 1, pages: this.sentences.length, unnumbered: true };
  }

  show(sentence: Sentence | null, jumped = false): void {
    this.marks.show(sentence as DomSentence | null, jumped);
  }

  showWord(sentence: Sentence, index: number): void {
    this.marks.showWord(sentence as DomSentence, index);
  }

  at(x: number, y: number): Sentence | null {
    return sentenceAt(this.doc, this.sentences, x, y);
  }

  private beside(sentence: Sentence, by: 1 | -1): Sentence | null {
    return this.sentences[this.sentences.indexOf(sentence as DomSentence) + by] ?? null;
  }

  private shows(range: Range): boolean {
    const { top, bottom } = range.getBoundingClientRect();
    return bottom > 0 && top < this.view.innerHeight;
  }

  private reveal(range: Range): void {
    const { top, bottom } = range.getBoundingClientRect();
    if (top >= 0 && bottom <= this.view.innerHeight - BOTTOM_MARGIN) return;
    const still = this.view.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    this.scrolled();
    this.view.scrollBy({ top: top - this.view.innerHeight * READING_LINE, behavior: still ? "auto" : "smooth" });
  }
}
