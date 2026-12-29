import { splitSentences } from "./sentences";
import { raisedFigures, spokenText } from "./spoken-text";
import { wordSpans } from "./spoken-words";
import { isTitleLabel } from "./title-label";

export const READ_ALOUD_HIGHLIGHT = "ez-read-aloud";
export const SPOKEN_WORD_HIGHLIGHT = "ez-read-aloud-word";
export const READ_ALOUD_CSS = `::highlight(${READ_ALOUD_HIGHLIGHT}) { background-color: rgba(229, 57, 53, .07); color: inherit; }
::highlight(${SPOKEN_WORD_HIGHLIGHT}) { background-color: rgba(229, 57, 53, .32); color: inherit; }`;

const SKIPPED = "script, style, noscript, template, head, rt, rp, pre, svg, math, button, select, textarea, [hidden], [aria-hidden='true']";
const INLINE = new Set([
  "a", "abbr", "acronym", "b", "bdi", "bdo", "big", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "label", "mark",
  "q", "ruby", "rb", "s", "samp", "small", "span", "strike", "strong", "sub", "sup", "time", "tt", "u", "var", "wbr",
]);
const NOTE_REFERENCE = /\b(?:doc-)?noteref\b/;
const NOTE_MARK = /^\s*[[(]?(?:\d{1,3}|\p{L}|[*†‡§]+)[\])]?\s*$/u;

const TITLE = "h1, h2, h3, h4, h5, h6";

interface Piece {
  node: Text;
  start: number;
}

export interface DomSentence {
  readonly text: string;
  readonly endsParagraph: boolean;
  readonly range: Range;
  words(): Range[];
}

function isNoteReference(el: Element): boolean {
  if (NOTE_REFERENCE.test(`${el.getAttribute("epub:type") ?? ""} ${el.getAttribute("role") ?? ""}`)) return true;
  const raised = el.localName === "sup" && el.querySelector("a") !== null;
  const link = el.localName === "a" && (el.parentElement?.localName === "sup" || el.firstElementChild?.localName === "sup");
  return (raised || link) && NOTE_MARK.test(el.textContent ?? "");
}

function isPower(parent: Node, before: string): boolean {
  return (parent as Element).localName === "sup" && /[\p{L}\d)]$/u.test(before) && /^\d{1,2}$/.test(parent.textContent?.trim() ?? "");
}

function isHidden(el: Element): boolean {
  if (el.matches(SKIPPED) || isNoteReference(el)) return true;
  return typeof el.checkVisibility === "function" && !el.checkVisibility({ visibilityProperty: true });
}

function flowsInLine(el: Element): boolean {
  if (el.localName === "img") return true;
  const display = el.ownerDocument.defaultView?.getComputedStyle(el).display ?? "";
  return INLINE.has(el.localName) && !/^(?:block|flex|grid|table|list-item)/.test(display);
}

export function sentencesIn(root: Element, language: string): DomSentence[] {
  const sentences: DomSentence[] = [];
  let pieces: Piece[] = [];
  let paragraph = "";

  const flush = () => {
    const [text, from] = [paragraph, pieces];
    paragraph = "";
    pieces = [];
    const spans = splitSentences(text, language);
    const rangeOf = (start: number, end: number) => {
      const range = root.ownerDocument.createRange();
      const [first, last] = [pieceAt(from, start), pieceAt(from, Math.max(start, end - 1))];
      range.setStart(first.node, start - first.start);
      range.setEnd(last.node, end - last.start);
      return range;
    };
    spans.forEach(({ start, end }, i) => {
      const raw = text.slice(start, end);
      const spoken = spokenText(raw);
      sentences.push({
        text: spoken,
        endsParagraph: i === spans.length - 1,
        range: rangeOf(start, end),
        words: () => wordSpans(raw, spoken).map((word) => rangeOf(start + word.start, start + word.end)),
      });
    });
  };

  const visit = (parent: Node) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) {
        const text = node as Text;
        if (!text.data) continue;
        pieces.push({ node: text, start: paragraph.length });
        paragraph += isPower(parent, paragraph) ? raisedFigures(text.data) : text.data;
      } else if (node.nodeType === 1) {
        const el = node as Element;
        if (el.localName === "br") {
          if (isTitleLabel(paragraph) && el.closest(TITLE)) flush();
          else paragraph += " ";
          continue;
        }
        const inline = flowsInLine(el);
        if (!inline) flush();
        if (!isHidden(el)) visit(el);
        if (!inline) flush();
      }
    }
  };

  visit(root);
  flush();
  return sentences;
}

function pieceAt(pieces: readonly Piece[], index: number): Piece {
  let found = pieces[0]!;
  for (const piece of pieces) {
    if (piece.start > index) break;
    found = piece;
  }
  return found;
}

export function paintSpoken(doc: Document, name: string, range: Range | null): void {
  const view = doc.defaultView as (Window & typeof globalThis) | null;
  const registry = view?.CSS?.highlights;
  if (!view?.Highlight || !registry) return;
  if (!range) {
    registry.delete(name);
    return;
  }
  const highlight = new view.Highlight(range);
  highlight.priority = name === SPOKEN_WORD_HIGHLIGHT ? 1 : 0;
  registry.set(name, highlight);
}

export function caretAt(doc: Document, x: number, y: number): { node: Node; offset: number } | null {
  const at = doc.caretPositionFromPoint?.(x, y);
  if (at) return { node: at.offsetNode, offset: at.offset };
  const range = doc.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}
