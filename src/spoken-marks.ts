import type { DomSentence } from "./dom-sentences";
import { type Band, type Box, joinedLines, sentenceBands, wordBands } from "./spoken-bands";

export interface SpokenView {
  shows(range: Range): boolean;
  reveal(range: Range): void;
}

const LAYER_WIDTH = 100;

export const READ_ALOUD_CSS = `
ez-spoken, ez-spoken > i { all: initial; position: absolute; pointer-events: none; }
ez-spoken { left: 0; top: 0; width: ${LAYER_WIDTH}px; height: 0; }
ez-spoken > i { background: rgba(229, 57, 53, .09); border-radius: calc(var(--round) * .6); mix-blend-mode: multiply; }
ez-spoken > i.word { background: rgba(229, 57, 53, .32); }
@supports (corner-shape: squircle) { ez-spoken > i { border-radius: var(--round); corner-shape: squircle; } }
:root[data-theme="dark"] ez-spoken > i { background: rgba(229, 57, 53, .2); mix-blend-mode: screen; }
:root[data-theme="dark"] ez-spoken > i.word { background: rgba(229, 57, 53, .6); }
`;

const SHOW_TEXT = 4;

function textRects(range: Range): DOMRect[] {
  const root = range.commonAncestorContainer;
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, SHOW_TEXT);
  const rects: DOMRect[] = [];
  for (let node: Node | null = root.nodeType === 3 ? root : walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const part = doc.createRange();
    part.selectNodeContents(node);
    if (node === range.startContainer) part.setStart(node, range.startOffset);
    if (node === range.endContainer) part.setEnd(node, range.endOffset);
    rects.push(...Array.from(part.getClientRects?.() ?? []));
  }
  return rects;
}

export class SpokenMarks {
  private shown: DomSentence | null = null;
  private words: Range[] = [];
  private word: Range | null = null;
  private layer: HTMLElement | null = null;
  private readonly sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => this.paint());

  constructor(private readonly doc: Document, private readonly view: SpokenView) {}

  show(next: DomSentence | null, jumped: boolean): void {
    const follows = jumped || !this.shown || this.view.shows(this.shown.range);
    if (!this.shown && next) this.sizes?.observe(this.doc.body);
    if (!next) this.sizes?.disconnect();
    this.shown = next;
    this.words = next?.words() ?? [];
    this.word = null;
    this.paint();
    if (next && follows) this.view.reveal(next.range);
  }

  showWord(sentence: DomSentence, index: number): void {
    const range = this.words[index];
    if (sentence !== this.shown || !range || range.collapsed) return;
    const follows = this.word !== null && this.view.shows(this.word);
    this.word = range;
    this.paint();
    if (follows) this.view.reveal(range);
  }

  private paint(): void {
    if (!this.shown) {
      this.layer?.remove();
      this.layer = null;
      return;
    }
    if (!this.layer?.isConnected) this.layer = this.doc.body.appendChild(this.doc.createElement("ez-spoken"));
    const origin = this.layer.getBoundingClientRect();
    const scale = origin.width / LAYER_WIDTH || 1;
    const lines = (range: Range): Box[] => joinedLines(textRects(range).map((r) => ({
      left: (r.left - origin.left) / scale,
      top: (r.top - origin.top) / scale,
      right: (r.right - origin.left) / scale,
      bottom: (r.bottom - origin.top) / scale,
    })));
    const sentence = sentenceBands(lines(this.shown.range));
    const word = this.word ? wordBands(lines(this.word), sentence) : [];
    this.layer.replaceChildren(...sentence.map((band) => this.mark(band, "")), ...word.map((band) => this.mark(band, "word")));
  }

  private mark({ left, top, right, bottom, radius }: Band, className: string): HTMLElement {
    const el = this.doc.createElement("i");
    el.className = className;
    Object.assign(el.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    el.style.setProperty("--round", `${radius}px`);
    return el;
  }
}
