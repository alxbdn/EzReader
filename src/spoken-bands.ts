export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Band extends Box {
  radius: number;
}

interface Look {
  aside: number;
  above: number;
  radius: number;
}

const SENTENCE: Look = { aside: 0.12, above: 0.1, radius: 0.45 };
const WORD: Look = { aside: 0.07, above: 0.05, radius: 0.35 };
const GAP = 0.05;
const WIDEST_SPACE = 3;

const height = (box: Box): number => box.bottom - box.top;
const sideBySide = (a: Box, b: Box): number => Math.min(a.right, b.right) - Math.max(a.left, b.left);
const sameHeight = (a: Box, b: Box): number => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);

export function joinedLines(rects: readonly Box[]): Box[] {
  const lines: Box[] = [];
  for (const { left, top, right, bottom } of rects) {
    const next = { left, top, right, bottom };
    if (right <= left || bottom <= top) continue;
    const last = lines[lines.length - 1];
    const size = last ? Math.min(height(last), height(next)) : 0;
    if (!last || sameHeight(last, next) <= size / 2 || sideBySide(last, next) < -WIDEST_SPACE * size) {
      lines.push(next);
      continue;
    }
    last.left = Math.min(last.left, left);
    last.top = Math.min(last.top, top);
    last.right = Math.max(last.right, right);
    last.bottom = Math.max(last.bottom, bottom);
  }
  return lines;
}

function bands(lines: readonly Box[], look: Look): Band[] {
  return lines.map((line) => {
    const size = height(line);
    return {
      left: line.left - look.aside * size,
      top: line.top - look.above * size,
      right: line.right + look.aside * size,
      bottom: line.bottom + look.above * size,
      radius: look.radius * size,
    };
  });
}

export function sentenceBands(lines: readonly Box[]): Band[] {
  const found = bands(lines, SENTENCE);
  found.forEach((below, i) => {
    const above = found[i - 1];
    if (!above || sideBySide(above, below) <= 0 || below.top <= above.top) return;
    const gap = GAP * Math.min(height(above), height(below));
    if (below.top - above.bottom >= gap) return;
    const middle = (above.bottom + below.top) / 2;
    above.bottom = middle - gap / 2;
    below.top = middle + gap / 2;
  });
  return found;
}

export function wordBands(lines: readonly Box[], sentence: readonly Band[]): Band[] {
  return bands(lines, WORD).map((word) => {
    const around = sentence.find((band) => sideBySide(band, word) > 0 && sameHeight(band, word) > height(word) / 2);
    return around ? { ...word, top: Math.max(word.top, around.top), bottom: Math.min(word.bottom, around.bottom) } : word;
  });
}
