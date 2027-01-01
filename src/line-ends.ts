export interface TextPiece {
  str: string;
  transform: readonly number[];
  width: number;
  hasEOL?: boolean;
}

interface Line {
  last: number;
  text: string;
  from: number;
  to: number;
  base: number;
  size: number;
  turn: readonly [number, number];
  apart: boolean;
}

const SAME_SIZE = 0.1;
const WIDEST_SPACE = 1.5;
const WIDEST_STEP = 2;
const NEW_PARAGRAPH = 1.3;
const INDENT = 0.5;
const SPACE = 0.25;
const SHORTEST_WRAPPED = 30;
const BULLET = /^(?:[•·▪◦‣–—*-]|\(?(?:\d{1,3}|\p{L})[.)])\s/u;
const HYPHEN = /\p{L}[-\u00ad\u2010]$/u;
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\u3000-\u303f\uff00-\uffef]/u;

function linesOf(items: readonly TextPiece[]): Line[] {
  const lines: Line[] = [];
  let line: Line | null = null;
  items.forEach(({ str, transform, width, hasEOL }, index) => {
    const [a = 0, b = 0, , , x = 0, y = 0] = transform;
    const size = Math.hypot(a, b);
    if (str && size > 0) {
      const turn = line?.turn ?? [a / size, b / size] as const;
      const from = x * turn[0] + y * turn[1];
      const to = from + width;
      if (!line) line = { last: index, text: "", from, to, base: y * turn[0] - x * turn[1], size, turn, apart: false };
      const gap = str.trim() ? from - line.to : width;
      line.apart ||= gap > size * WIDEST_SPACE;
      line.text += str;
      line.size = Math.max(line.size, size);
      line.last = index;
      if (str.trim()) {
        line.from = Math.min(line.from, from);
        line.to = Math.max(line.to, to);
      }
    }
    if (hasEOL && line) {
      lines.push(line);
      line = null;
    }
  });
  if (line) lines.push(line);
  return lines;
}

function follows(line: Line, next: Line): boolean {
  const step = line.base - next.base;
  return line.turn[0] * next.turn[0] + line.turn[1] * next.turn[1] > 0.99
    && Math.abs(line.size - next.size) <= line.size * SAME_SIZE
    && step > 0 && step <= line.size * WIDEST_STEP
    && next.from < line.to && next.to > line.from;
}

function goesOn(line: Line, next: Line, right: number, step: number): boolean {
  const text = line.text.trim(), after = next.text.trim();
  if (line.apart || next.apart || text.length < SHORTEST_WRAPPED || BULLET.test(after)) return false;
  if (line.base - next.base > step * NEW_PARAGRAPH) return false;
  if (next.from > line.from + line.size * INDENT && !BULLET.test(text)) return false;
  const word = /^\S+/.exec(after)?.[0].length ?? 0;
  const wordWidth = ((next.to - next.from) * (SPACELESS.test(after) ? 1 : word)) / Math.max(1, after.length);
  return line.to + line.size * SPACE + wordWidth > right;
}

function between(line: string, next: string): string {
  if (/\s$/.test(line) || /^\s/.test(next) || HYPHEN.test(line)) return "";
  return SPACELESS.test(line.slice(-1)) && SPACELESS.test(next.charAt(0)) ? "" : " ";
}

export function lineEnds(items: readonly TextPiece[]): Map<number, string> {
  const ends = new Map<number, string>();
  const lines = linesOf(items);
  for (let start = 0; start < lines.length;) {
    let end = start;
    while (end + 1 < lines.length && follows(lines[end]!, lines[end + 1]!)) end++;
    const block = lines.slice(start, end + 1);
    const right = Math.max(...block.map((line) => line.to));
    const step = Math.min(...block.slice(1).map((line, i) => block[i]!.base - line.base));
    block.forEach((line, i) => {
      const next = block[i + 1];
      ends.set(line.last, next && goesOn(line, next, right, step) ? between(line.text, next.text) : "\n");
    });
    start = end + 1;
  }
  return ends;
}
