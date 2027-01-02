import { type DomSentence, paintSpoken, READ_ALOUD_HIGHLIGHT, SPOKEN_WORD_HIGHLIGHT } from "./dom-sentences";

export interface SpokenView {
  shows(range: Range): boolean;
  reveal(range: Range): void;
}

export class SpokenMarks {
  private shown: DomSentence | null = null;
  private words: Range[] = [];
  private word: Range | null = null;

  constructor(private readonly doc: Document, private readonly view: SpokenView) {}

  show(next: DomSentence | null, jumped: boolean): void {
    const follows = jumped || !this.shown || this.view.shows(this.shown.range);
    this.shown = next;
    this.words = next?.words() ?? [];
    this.word = null;
    paintSpoken(this.doc, READ_ALOUD_HIGHLIGHT, next?.range ?? null);
    paintSpoken(this.doc, SPOKEN_WORD_HIGHLIGHT, null);
    if (next && follows) this.view.reveal(next.range);
  }

  showWord(sentence: DomSentence, index: number): void {
    const range = this.words[index];
    if (sentence !== this.shown || !range || range.collapsed) return;
    const follows = this.word !== null && this.view.shows(this.word);
    this.word = range;
    paintSpoken(this.doc, SPOKEN_WORD_HIGHLIGHT, range);
    if (follows) this.view.reveal(range);
  }
}
