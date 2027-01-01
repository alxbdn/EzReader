import type { PDFPageProxy } from "pdfjs-dist";
import { type Box, boxOf, type Matrix, NO_ANNOTATIONS, times } from "./page-drawings";

export interface PageGlyph {
  text: string;
  matrix: Matrix;
  size: number;
  from: number;
  to: number;
  baseline: number;
}

interface FontGlyph {
  unicode: string;
  width: number;
  isSpace: boolean;
  vmetric: [number, number, number] | null;
}

type PageSource = Pick<PDFPageProxy, "getOperatorList" | "commonObjs">;

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const UNITS = 0.001;
const DESCENT = 0.25;
const ASCENT = 0.88;
const INSET = 0.02;

const START = {
  page: IDENTITY, line: IDENTITY, x: 0, y: 0, lineX: 0, lineY: 0,
  size: 0, units: UNITS, vertical: false, letterSpace: 0, wordSpace: 0, stretch: 1, leading: 0, rise: 0,
};

function partOverlap(before: PageGlyph, after: PageGlyph): void {
  const overlap = before.to - after.from;
  if (overlap <= 0 || overlap > Math.min(before.to - before.from, after.to - after.from) / 2) return;
  [before.to, after.from] = [after.from, before.to];
}

export async function glyphsOn(page: PageSource): Promise<PageGlyph[]> {
  const [{ OPS }, { fnArray, argsArray }] = await Promise.all([import("pdfjs-dist"), page.getOperatorList({ annotationMode: NO_ANNOTATIONS })]);
  const glyphs: PageGlyph[] = [];
  const saved: (typeof START)[] = [];
  let now = { ...START };

  const setFont = (name: string, size: number): void => {
    const font = page.commonObjs.has(name) ? page.commonObjs.get(name) as { fontMatrix?: number[]; vertical?: boolean } : null;
    Object.assign(now, { size, units: font?.fontMatrix?.[0] || UNITS, vertical: !!font?.vertical });
  };
  const moveLine = (x: number, y: number): void => {
    now.x = now.lineX += x;
    now.y = now.lineY += y;
  };
  const startLine = (line: Matrix): void => {
    Object.assign(now, { line, x: 0, y: 0, lineX: 0, lineY: 0 });
  };
  const show = (shown: readonly (FontGlyph | number)[]): void => {
    const matrix = times(now.page, now.line);
    const scale = now.size * now.units;
    let before: PageGlyph | null = null;
    for (const glyph of shown) {
      if (typeof glyph === "number") {
        const gap = glyph * now.size * UNITS;
        if (now.vertical) now.y -= gap;
        else now.x -= gap * now.stretch;
        continue;
      }
      const width = glyph.width * scale * now.stretch;
      const space = now.letterSpace + (glyph.isSpace ? now.wordSpace : 0);
      const [down, left, up] = (now.vertical && glyph.vmetric) || [0, 0, 0];
      const x = now.x - left * scale;
      const placed = {
        text: glyph.unicode, matrix, size: now.size,
        from: Math.min(x, x + width), to: Math.max(x, x + width), baseline: now.y + now.rise - up * scale,
      };
      if (before && width > 0) partOverlap(before, placed);
      glyphs.push(placed);
      before = now.vertical ? null : placed;
      if (now.vertical) now.y += down * scale + space;
      else now.x += width + space * now.stretch;
    }
  };

  fnArray.forEach((operation, i) => {
    const args = argsArray[i];
    switch (operation) {
      case OPS.save: saved.push({ ...now }); break;
      case OPS.restore:
      case OPS.paintFormXObjectEnd: now = saved.pop() ?? now; break;
      case OPS.transform: now.page = times(now.page, args as Matrix); break;
      case OPS.paintFormXObjectBegin:
        saved.push({ ...now });
        if (args?.[0]) now.page = times(now.page, args[0] as Matrix);
        break;
      case OPS.beginText: startLine(IDENTITY); break;
      case OPS.setTextMatrix: startLine(args[0] as Matrix); break;
      case OPS.moveText: moveLine(args[0], args[1]); break;
      case OPS.setLeadingMoveText:
        now.leading = -args[1];
        moveLine(args[0], args[1]);
        break;
      case OPS.nextLine: moveLine(0, -now.leading); break;
      case OPS.setLeading: now.leading = args[0]; break;
      case OPS.setCharSpacing: now.letterSpace = args[0]; break;
      case OPS.setWordSpacing: now.wordSpace = args[0]; break;
      case OPS.setHScale: now.stretch = args[0] / 100; break;
      case OPS.setTextRise: now.rise = args[0]; break;
      case OPS.setFont: setFont(args[0], args[1]); break;
      case OPS.setGState:
        for (const [key, value] of args[0] as [string, [string, number]][]) if (key === "Font") setFont(value[0], value[1]);
        break;
      case OPS.showText: show(args[0]); break;
    }
  });
  return glyphs;
}

export function glyphBox({ matrix, size, from, to, baseline }: PageGlyph, lineHeight = 0): Box {
  const tall = Math.hypot(matrix[2], matrix[3]);
  const em = Math.max(Math.abs(size), tall > 0 ? lineHeight / tall : 0) * (size < 0 ? -1 : 1);
  const inset = Math.min(Math.abs(size) * INSET, (to - from) / 4);
  return boxOf(matrix, [from + inset, baseline - em * DESCENT, to - inset, baseline + em * ASCENT]);
}

export interface PlacedText {
  str: string;
  transform: readonly number[];
  width: number;
  height: number;
}

const lineHeightOf = ({ transform }: PlacedText): number => Math.hypot(transform[2] ?? 0, transform[3] ?? 0) || 10;

function wholeBox(item: PlacedText): Box {
  const [a = 1, b = 0, , , x = 0, y = 0] = item.transform;
  const along = Math.hypot(a, b) || 1;
  const height = lineHeightOf(item);
  const bottom = Math.min(-height * DESCENT, height - item.height);
  return boxOf([a / along, b / along, -b / along, a / along, x, y], [0, bottom, Math.max(item.width, 1), height * ASCENT]);
}

const UNPRINTED = /[\s\p{Cc}\p{Cf}]/u;

interface Letters { text: string; owners: number[] }

function addLetters(letters: Letters, text: string, owner: number): void {
  for (const letter of text.normalize("NFKC")) {
    if (UNPRINTED.test(letter)) continue;
    letters.text += letter;
    for (let i = 0; i < letter.length; i++) letters.owners.push(owner);
  }
}

function lettersOf(str: string): Letters {
  const letters: Letters = { text: "", owners: [] };
  let at = 0;
  for (const character of str) {
    addLetters(letters, character, at);
    at += character.length;
  }
  return letters;
}

export function boxFinder(items: readonly PlacedText[], glyphs: readonly PageGlyph[]): (item: number, start: number, end: number) => Box | null {
  const page: Letters = { text: "", owners: [] };
  glyphs.forEach((glyph, i) => addLetters(page, glyph.text, i));

  const startsAt = (at: number, item: PlacedText): boolean => {
    const { matrix, from, baseline } = glyphs[page.owners[at]!]!;
    const [a, b, c, d, e, f] = matrix;
    const distance = Math.hypot(a * from + c * baseline + e - (item.transform[4] ?? 0), b * from + d * baseline + f - (item.transform[5] ?? 0));
    return distance <= lineHeightOf(item) * 1.2;
  };
  const place = (text: string, item: PlacedText, after: number): number => {
    let at = page.text.indexOf(text, after);
    while (at !== -1 && !startsAt(at, item)) at = page.text.indexOf(text, at + 1);
    return at;
  };

  let next = 0;
  const placed = items.map((item) => {
    const { text, owners } = lettersOf(item.str);
    if (!text) return null;
    let order = owners;
    let at = place(text, item, next);
    if (at === -1) {
      at = place(text.split("").reverse().join(""), item, next);
      order = [...owners].reverse();
    }
    if (at === -1) return null;
    next = at + text.length;
    return order.map((character, i) => ({ character, glyph: glyphs[page.owners[at + i]!]! }));
  });

  return (index, start, end) => {
    const item = items[index]!;
    if (!item.str.slice(start, end).trim()) return null;
    const found = placed[index]?.filter(({ character }) => character >= start && character < end);
    if (!found?.length) return wholeBox(item);
    const boxes = found.map(({ glyph }) => glyphBox(glyph, lineHeightOf(item)));
    return {
      x: Math.min(...boxes.map((box) => box.x)),
      y: Math.min(...boxes.map((box) => box.y)),
      right: Math.max(...boxes.map((box) => box.right)),
      bottom: Math.max(...boxes.map((box) => box.bottom)),
    };
  };
}
