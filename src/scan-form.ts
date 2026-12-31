import { type Found, type Word, fieldsIn, part, wordsOf } from "./flat-form";
import { shareOfWidth } from "./letter-widths";
import type { OcrLine, OcrResult } from "./ocr-modal";
import type { Box, Rules } from "./page-drawings";
import { placesInTints } from "./scan-tints";
import { type Picture, linesIn, marksIn } from "./scan-rules";

export const SCAN_LONG_SIDE = 842;

const TALL = /[\p{Lu}\d\u00c0-\u00ddbdfhiklt!?()[\]{}|/]/u;
const DEEP = /[gjpqy,;()[\]{}|Q]/;
const SIGN = /[\p{L}\p{N}]/u;
const STROKES = /^(?:[LIl1iUJTHu]|[^\p{L}\p{N}])+$/u;
const DOTS = /[.\u2026_\u00b7-]{3,}/;
const UNREAD = "\ua66e";
const CUP = /^(?:U|L[IlJ\]|]|[IlC[]J|\u2294)$/;
const OPEN_BOX = "\u2294";
const DOTTED_LINE = ".".repeat(12);
const SMALLEST_BOX = 5.4;
const SMALL_BOX = 6.5;
const TALLEST_COMB = 28;
const SMOOTH = 8;

interface Ink extends Word {
  y: number;
  bottom: number;
}

const middle = (from: number, to: number) => (from + to) / 2;
const near = (a: number, b: number, within: number) => Math.abs(a - b) <= within;
const across = (a: { x: number; right: number }, b: { x: number; right: number }) => Math.min(a.right, b.right) - Math.max(a.x, b.x);
const meets = (a: Box, b: Box, room = 0) => across(a, b) > -room && Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y) > -room;
const within = (rule: Box, box: Box, room: number) =>
  rule.x > box.x - room && rule.right < box.right + room && rule.y > box.y - room && rule.bottom < box.bottom + room;

const depthOf = (text: string) => (DEEP.test(text) ? 0.21 : 0);
const heightOf = (text: string) => (TALL.test(text) ? 0.73 : 0.52);

function inkOf(text: string, box: Box): Ink {
  const deep = depthOf(text);
  const size = (box.bottom - box.y) / (heightOf(text) + deep);
  return { text, ...box, base: box.bottom - deep * size, size };
}

export function readFrom(items: readonly unknown[], { width, height, transform }: { width: number; height: number; transform: readonly number[] }): OcrResult {
  const lines: OcrLine[] = [];
  let last: Word | undefined;
  for (const item of wordsOf(items, transform)) for (const { 0: text, index } of item.text.matchAll(/\S+/g)) {
    const word = part(item, index, index + text.length), high = heightOf(text) * word.size;
    const isNext = last && near(last.base, word.base, word.size * 0.4) && word.x > last.right - 2 && word.x - last.right < word.size * 3;
    if (!isNext) lines.push({ text: "", words: [] });
    lines.at(-1)!.words.push({
      text, x: word.x / width, y: (word.base - high) / height, w: (word.right - word.x) / width, h: (high + depthOf(text) * word.size) / height,
    });
    last = word;
  }
  for (const line of lines) line.text = line.words.map((w) => w.text).join(" ");
  return { text: lines.map((l) => l.text).join("\n"), lines, language: "" };
}

function withoutDots(word: Ink): Ink[] {
  const dots = DOTS.exec(word.text);
  if (!dots) return SIGN.test(word.text) ? [word] : [];
  const at = (letters: number) => word.x + (word.right - word.x) * shareOfWidth(word.text, letters);
  const end = dots.index + dots[0].length;
  return [
    { ...word, text: word.text.slice(0, dots.index), right: at(dots.index) },
    { ...word, text: word.text.slice(end), x: at(end) },
  ].filter((w) => SIGN.test(w.text));
}

function isDrawn(word: Ink, { across: rules, down }: Rules, boxes: readonly Box[]): boolean {
  if (word.text === OPEN_BOX) return false;
  const width = word.right - word.x;
  if (boxes.some((b) => across(b, word) > width * 0.5 && meets(b, word))) return true;
  if (!STROKES.test(word.text)) return false;
  const under = rules.filter((r) => near(r.y, word.bottom, 2) && r.right - r.x > 8 && across(r, word) > -2.5);
  return under.reduce((sum, r) => sum + across(r, word), 0) >= width * 0.6 - 2.5
    && down.some((d) => d.x > word.x - 2 && d.x < word.right + 2 && near(d.bottom, word.bottom, 2.5));
}

function phrases(words: readonly Ink[]): Word[] {
  const out: Word[] = [];
  for (const { text, x, right, base, size } of words) {
    const last = out.at(-1);
    const gap = last ? x - last.right : 0;
    if (last && gap > -2 && gap < Math.max(last.size, size) * 0.7 && near(last.base, base, last.size * 0.4)) {
      last.text += ` ${text}`;
      last.right = right;
    } else out.push({ text, x, right, base, size });
  }
  return out;
}

function piecesBeside(rule: Box, words: readonly Box[]): Box[] {
  let pieces = [rule];
  for (const word of words) {
    if (rule.y < word.y - 1 || rule.y > word.bottom + 0.8 || across(word, rule) <= 0) continue;
    pieces = pieces.flatMap((p) => [{ ...p, right: Math.min(p.right, word.x - 1) }, { ...p, x: Math.max(p.x, word.right + 1) }]);
  }
  return pieces.filter((p) => p.right - p.x >= 5);
}

function joined(rules: readonly Box[]): Box[] {
  const out: Box[] = [];
  for (const rule of [...rules].sort((p, q) => p.x - q.x)) {
    const before = out.find((r) => near(r.y, rule.y, 1.2) && rule.x - r.right < 3 && rule.right > r.right);
    if (before) before.right = rule.right;
    else out.push({ ...rule });
  }
  return out;
}

function snapped(down: readonly Box[], rules: readonly Box[]): Box[] {
  return down.map((d) => {
    const crossed = rules.filter((r) => r.x <= d.x + 2 && r.right >= d.x - 2);
    const bottom = crossed.find((r) => near(r.y, d.bottom, 2.2) || (r.y > d.y + 2.5 && r.y < d.bottom && r.y > d.bottom - 3.5))?.y ?? d.bottom;
    const y = crossed.find((r) => near(r.y, d.y, 2.2) && r.y < bottom - 2.5)?.y ?? d.y;
    return { ...d, y, bottom };
  }).filter((d) => d.bottom > d.y);
}

const sidesOf = (boxes: readonly Box[]): Rules => ({
  across: boxes.flatMap((b) => [{ ...b, bottom: b.y }, { ...b, y: b.bottom }]),
  down: boxes.flatMap((b) => [{ ...b, right: b.x }, { ...b, x: b.right }]),
});

export function fieldsOnScan(picture: Picture, read: OcrResult): Found[] {
  const scale = Math.max(picture.width, picture.height) / SCAN_LONG_SIDE;
  const width = picture.width / scale, height = picture.height / scale;
  const lines = linesIn(picture, scale), marks = marksIn(picture, scale);
  const { across: tilt, down: lean } = lines.slant;
  const onPage = (x: number, y: number) => {
    const down = (y + tilt * x) / (1 - tilt * lean);
    return { x: x + lean * down, y: down };
  };
  const look = (box: Box) => {
    let sum = 0, squares = 0, count = 0;
    for (let y = box.y; y <= box.bottom; y += 0.5) for (let x = box.x; x <= box.right; x += 0.5, count++) {
      const at = onPage(x, y), shade = marks.shadeAt(at.x, at.y);
      sum += shade;
      squares += shade * shade;
    }
    const mean = sum / count;
    return { mean, spread: Math.sqrt(Math.max(0, squares / count - mean * mean)) };
  };
  const straight = (b: Box): Box => {
    const x = middle(b.x, b.right), y = middle(b.y, b.bottom), wide = (b.right - b.x) / 2, high = (b.bottom - b.y) / 2;
    const centre = { x: x - lean * y, y: y - tilt * x };
    return { x: centre.x - wide, right: centre.x + wide, y: centre.y - high, bottom: centre.y + high };
  };
  const squared = (b: Box): Box => {
    const x = middle(b.x, b.right), y = middle(b.y, b.bottom), half = Math.max(b.right - b.x, b.bottom - b.y, SMALLEST_BOX) / 2;
    return { x: x - half, right: x + half, y: y - half, bottom: y + half };
  };

  const all = read.lines.map((line) => line.words.filter((w) => w.text.trim())
    .map((w) => inkOf(w.text, straight({ x: w.x * width, right: (w.x + w.w) * width, y: w.y * height, bottom: (w.y + w.h) * height }))));
  const points = all.flat().filter((w) => !SIGN.test(w.text) && w.right - w.x < 4 && !STROKES.test(w.text.replace(/[:;.,]/g, "a")));
  const recognized = all.map((line) => line
    .flatMap(withoutDots).map((w, i, all) => (i === 0 && CUP.test(w.text) && /^\p{Lu}/u.test(all[1]?.text ?? "") ? { ...w, text: OPEN_BOX } : w)));
  const inWord = (b: Box) => recognized.flat().some((w) => w.text.length > 1 && w.right - w.x > (b.right - b.x) * 1.4 && across(w, b) > (b.right - b.x) * 0.5
    && w.y < middle(b.y, b.bottom) && w.bottom > middle(b.y, b.bottom));
  const standsAlone = (b: Box) => {
    const paper = look({ x: b.x + 1.5, right: b.right - 1.5, y: b.y + 1.5, bottom: b.bottom - 1.5 }).mean - 14;
    const beside = (x: number) => look({ x, right: x + 1, y: b.y + 0.5, bottom: b.bottom - 0.5 }).mean > paper;
    return beside(b.x - 2.2) && beside(b.right + 1.2);
  };
  const squares = marks.boxes.map(straight).filter((b) => !inWord(b) && standsAlone(b));
  const isSmall = (b: Box) => b.right - b.x < SMALL_BOX;
  const starts = (b: Box) => recognized.flat().some((w) => w.x > b.right - 1 && w.x - b.right < 12 && w.base > b.y && w.base < b.bottom + 4 && !/^\p{Ll}/u.test(w.text));
  const listed = (b: Box) => squares.some((o) => o !== b && isSmall(o) && starts(o) && near(o.x, b.x, 1.5) && near(o.y, b.y, 60));
  const inColumn = (b: Box) => b.right - b.x > 5.6 && squares.filter((o) => o !== b && near(o.x, b.x, 1.5) && near(o.y, b.y, 60)).length >= 2;
  const boxes = squares.filter((b) => !isSmall(b) || (starts(b) && listed(b)) || inColumn(b)).map(squared);
  const drawn: Rules = { across: joined(lines.across), down: lines.down };
  const kept = recognized.map((line) => line.filter((w) => !isDrawn(w, drawn, boxes)));
  const told = kept.flat();

  const isDotted = (d: Box) => {
    const short = d.right - d.x < 25, room = short ? 8 : 0;
    let dotted = 0, lettered = 0, count = 0;
    const has = (x: number, from: number, to: number) => {
      for (let y = from; y <= to; y += 0.5) {
        const at = onPage(x, d.y + y);
        if (marks.isInk(at.x, at.y)) return true;
      }
      return false;
    };
    for (let x = d.x - room; x < d.right + room; x += 0.5, count++) {
      if (has(x, -1, 1)) dotted++;
      if (has(x, -5, -2.5)) lettered++;
    }
    const over = look({ x: d.x, right: d.right, y: d.y - 5, bottom: d.y - 2.5 });
    return over.spread < SMOOTH && dotted > count * 0.25 && lettered < count * (short ? 0.3 : 0.12);
  };
  const dots = lines.dots.filter(isDotted).flatMap((d) => piecesBeside(d, told)).filter(isDotted).map((d): Ink => {
    const beside = told.filter((w) => near(w.base, d.y, 5)).sort((p, q) => Math.abs(p.x - d.x) - Math.abs(q.x - d.x))[0];
    return { text: DOTTED_LINE, x: d.x, right: d.right, y: d.y - 2, bottom: d.y + 2, base: d.y + 1, size: beside?.size ?? 10 };
  });
  const isPartOfRule = (m: Box) => drawn.across.some((r) => {
    const wide = r.right - r.x, own = m.right - m.x;
    return wide > 7 && r.y > m.y - 1 && r.y < m.bottom + 1 && across(r, m) > own * 0.6 && (wide > own * 1.5 || own > 14);
  });
  const unread = marks.letters.map((m) => inkOf(UNREAD, straight(m)))
    .filter((m) => ![...told, ...dots].some((w) => meets(m, w, 1)) && !boxes.some((b) => meets(m, b)) && !isPartOfRule(m));

  const letters = [...points, ...told.filter((w) => w.text.length > 1 || /\p{L}/u.test(w.text)), ...unread];
  const inLetters = (d: Box) => letters.some((w) => d.x > w.x - 1 && d.x < w.right + 1 && d.y > w.y - 2.5 && d.bottom < w.bottom + 2.5);
  const besideBoxes = (rule: Box) => !boxes.some((b) => within(rule, b, 2)) && !dots.some((d) => within(rule, d, 6) && near(rule.bottom, d.base, 3));
  const rules = drawn.across.flatMap((r) => piecesBeside(r, letters)).filter(besideBoxes);
  const posts = snapped(drawn.down.filter((d) => !inLetters(d) && besideBoxes(d)), rules);
  const sides = sidesOf(boxes);
  const isFree = (b: Box) => ![...told, ...unread].some((w) => meets(w, { ...b, bottom: b.bottom + 2 }, -1));
  const tinted = placesInTints(lines.bands, look).filter(({ box }) => isFree(box)).map(({ kind, box, cells }): Found => {
    const beside = told.filter((w) => w.right <= box.x + 3 && near(w.base, box.bottom - 3, 5)).sort((p, q) => q.right - p.right)[0];
    return { kind, box, cells, size: kind === "comb" ? Math.min(12, (box.bottom - box.y) * 0.8) : 0, label: beside?.text ?? "" };
  });
  const isClear = (box: Box, limit = SMOOTH * 1.3) => {
    const side = (box.right - box.x) * 0.3, end = (box.bottom - box.y) * 0.3;
    return look({ x: box.x + side, right: box.right - side, y: box.y + end, bottom: box.bottom - end }).spread < limit;
  };
  const hasClearCells = ({ box, cells }: Found) => {
    const wide = (box.right - box.x) / cells;
    const clear = Array.from({ length: cells }, (_, i) => isClear({ ...box, x: box.x + i * wide, right: box.x + (i + 1) * wide }));
    return clear.filter(Boolean).length > cells * 0.6;
  };
  const isLight = (box: Box) => {
    const inside = look({ x: box.x + 2.5, right: box.right - 2.5, y: box.y + 2.5, bottom: box.bottom - 2.5 });
    return inside.mean > look({ x: box.x - 6, right: box.right + 6, y: box.y - 6, bottom: box.bottom + 6 }).mean - 10;
  };
  const isEmpty = (field: Found) => {
    const { kind, box, label } = field, height = middle(box.y, box.bottom);
    if (kind === "comb") return hasClearCells(field);
    if (kind === "text") return box.right - box.x > 8 && look({ ...box, y: height - 2, bottom: height + 1 }).spread < SMOOTH;
    return box.right - box.x < 7 ? label.replaceAll(UNREAD, "").trim() !== "" : isClear(box) && isLight(box);
  };
  const found = fieldsIn([...kept.flatMap(phrases), ...unread, ...dots], { across: [...rules, ...sides.across], down: [...posts, ...sides.down] })
    .filter(isEmpty)
    .filter((field) => field.kind !== "comb" || (field.label !== "" && !/^\d+$/.test(field.label) && field.box.bottom - field.box.y < TALLEST_COMB));
  return [...found, ...tinted.filter((t) => !found.some((f) => meets(f.box, t.box)))].map((field) => {
    const { x, y, right, bottom } = field.box;
    const at = onPage(middle(x, right), middle(y, bottom)), wide = (right - x) / 2, high = (bottom - y) / 2;
    return {
      ...field,
      box: { x: (at.x - wide) / width, right: (at.x + wide) / width, y: (at.y - high) / height, bottom: (at.y + high) / height },
      size: field.size / SCAN_LONG_SIDE,
      label: field.label.replaceAll(UNREAD, "").trim(),
    };
  });
}
