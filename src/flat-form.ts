import type { PDFPageProxy } from "pdfjs-dist";
import type { WidgetData } from "./form-fields";
import { shareOfWidth } from "./letter-widths";
import type { FlatPlace, FormFieldValue } from "./models";
import { type Box, type Rules, rulesOn } from "./page-drawings";

const KEY = "ezreader-flat:";
const SAVED_NAME = "EzReader-";
export const CHECKED = "Yes";

const MAX_FIELDS = 400;
const BOX_SIGNS = /[\u25a1\u2610\u274f\u2750\u2751\u2752\u25a2\u2294\uf06f\uf071\uf072\uf0a8]|(?<![^\s])\[\s{1,4}\]/g;
const CUP = "\u2294";
const FILLERS = /[.\u2026_](?:\s?[.\u2026_])+/g;
const FIGURE = /^\s*(?:[$€£]?\s*\d[\d.,\s]*[a-z]?\s*[%$€£]?|[ivxlc]+)\s*$/i;
const LETTER = /\p{L}/u;
const ANY_SIGN = /[^\s.\u2026_:;,()/\-\u2013\u2014\u2022*|\u221a]/;
const NOT_LETTERS = /[\p{Cc}\p{Cn}\ufffd]/u;
const SIGNATURE = /signature|signed|handtekening|unterschrift|firma\b|assinatura|podpis|подпис|imza|allekirjoitus|underskrift|sign here|签名|簽名|署名|서명|توقيع/i;

export interface Word {
  text: string;
  x: number;
  right: number;
  base: number;
  size: number;
}

export interface Found {
  kind: FlatPlace["kind"];
  box: Box;
  cells: number;
  size: number;
  label: string;
}

interface CellRow extends Box {
  cells: number;
  closed: boolean;
}

interface Post {
  x: number;
  y: number;
  bottom: number;
}

export const flatKey = (place: FlatPlace): string => KEY + JSON.stringify(place);

export function placeOf(key: string): FlatPlace | null {
  if (!key.startsWith(KEY)) return null;
  try {
    return JSON.parse(key.slice(KEY.length)) as FlatPlace;
  } catch {
    return null;
  }
}

export const isFlatField = (name: string): boolean => name.startsWith(KEY) || name.startsWith(SAVED_NAME);

export function savedField(key: string, value: string): FormFieldValue {
  const place = placeOf(key);
  return place ? { name: place.label, value, place } : { name: key, value };
}

export function widgetOf(place: FlatPlace): WidgetData {
  const common = { subtype: "Widget", fieldName: flatKey(place), rect: place.rect, alternativeText: place.label };
  if (place.kind === "check") return { ...common, fieldType: "Btn", checkBox: true, exportValue: CHECKED };
  const text: WidgetData = { ...common, fieldType: "Tx", defaultAppearanceData: { fontSize: place.size } };
  return place.kind === "comb" ? { ...text, comb: true, maxLen: place.cells } : text;
}

export function filledPlaces(values: ReadonlyMap<string, string>, page: number): FlatPlace[] {
  const places: FlatPlace[] = [];
  for (const key of values.keys()) {
    const place = placeOf(key);
    if (place?.page === page) places.push(place);
  }
  return places;
}

export function wordsOf(items: readonly unknown[], transform: readonly number[]): Word[] {
  const [a, b, c, d, e, f] = transform as [number, number, number, number, number, number];
  const words: Word[] = [];
  for (const raw of items) {
    const item = raw as { str?: string; transform?: number[]; width?: number };
    if (!item.str?.trim() || !item.transform) continue;
    const [m, n, , , x, y] = item.transform as [number, number, number, number, number, number];
    const along = a * m + c * n, up = b * m + d * n;
    if (along <= 0 || Math.abs(up) > along * 0.02) continue;
    const left = a * x + c * y + e;
    words.push({ text: item.str, x: left, right: left + (item.width ?? 0), base: b * x + d * y + f, size: Math.hypot(along, up) });
  }
  return words;
}

const namedBy = (words: readonly Word[]): RegExp =>
  words.filter((w) => w.text.length >= 5 && NOT_LETTERS.test(w.text)).length >= 2 ? ANY_SIGN : LETTER;

const overlap = (a: { x: number; right: number }, b: { x: number; right: number }) => Math.min(a.right, b.right) - Math.max(a.x, b.x);

export function part(word: Word, from: number, to = word.text.length): Word {
  const width = word.right - word.x;
  return {
    ...word,
    text: word.text.slice(from, to),
    x: word.x + width * shareOfWidth(word.text, from),
    right: word.x + width * shareOfWidth(word.text, to),
  };
}

function letterAt(word: Word, x: number): number {
  let letter = 0;
  while (letter < word.text.length && part(word, letter).x < x - 0.5) letter++;
  return letter;
}

class Row {
  private readonly pieces: Word[];

  constructor(words: readonly Word[], private readonly box: { x: number; right: number }, base: number, size: number) {
    this.pieces = words
      .filter((w) => Math.abs(w.base - base) < size * 0.45)
      .flatMap((w) => {
        if (w.right <= box.x + 1 || w.x >= box.right - 1) return [w];
        return [part(w, 0, letterAt(w, box.x)), part(w, letterAt(w, box.right))];
      })
      .filter((w) => w.text.trim())
      .sort((p, q) => p.x - q.x);
  }

  before(named = /./): Word | null {
    return this.pieces.filter((w) => w.right <= this.box.x + 2 && named.test(w.text)).at(-1) ?? null;
  }

  after(named = /./): Word | null {
    return this.pieces.find((w) => w.x >= this.box.right - 2 && named.test(w.text)) ?? null;
  }
}

const tidy = (text: string | undefined): string => (text ?? "").replace(/[.\u2026_]{2,}.*$/, "").replace(/^[\s(]+|[\s:).]+$/g, "").slice(0, 80);

function labelOf(row: Row, named: RegExp): string {
  const before = row.before(named), after = row.after(named);
  return tidy(after?.text.trimStart().startsWith("(") ? after.text : (before ?? after)?.text);
}

function glyphBoxes(words: readonly Word[]): Found[] {
  const seen: { word: Word; at: number; sign: string; box: Box }[] = [];
  for (const word of words) {
    for (const match of word.text.matchAll(BOX_SIGNS)) {
      const sign = part(word, match.index, match.index + match[0].length);
      const side = Math.min(word.size, Math.max(word.size * 0.55, sign.right - sign.x)) + 2.4;
      const middle = (sign.x + sign.right) / 2, centre = word.base - word.size * 0.32;
      seen.push({
        word, at: match.index, sign: match[0],
        box: { x: middle - side / 2, right: middle + side / 2, y: centre - side / 2, bottom: centre + side / 2 },
      });
    }
  }
  return seen.flatMap(({ word, box, sign }) => {
    const row = new Row(words, box, word.base, word.size);
    const after = row.after(), before = row.before();
    const labelled = !!after && after.x - box.right < word.size * 3;
    const paired = !!before && box.x - before.right < word.size * 3
      && seen.some((o) => o.box !== box && Math.abs(o.word.base - word.base) < 2);
    if (sign === CUP ? !labelled || !!before : !labelled && !paired) return [];
    return [{ kind: "check" as const, box, cells: 0, size: 0, label: tidy((labelled ? after : before)?.text) }];
  });
}

function textLine(x: number, right: number, base: number, size: number, label: string): Found {
  return { kind: "text", box: { x, right, y: base - size * 0.925 - 2, bottom: base + size * 0.025 + 2 }, cells: 0, size, label };
}

function dottedLines(words: readonly Word[], named: RegExp): Found[] {
  return words.flatMap((word) => [...word.text.matchAll(FILLERS)].flatMap((match) => {
    const dots = match[0].replace(/\s/g, "").replace(/\u2026/g, "...").length;
    const line = part(word, match.index, match.index + match[0].length);
    if (dots < 5 || line.right - line.x < 9) return [];
    const row = new Row(words, line, word.base, word.size);
    const after = row.after();
    if (after && FIGURE.test(after.text)) return [];
    const label = labelOf(row, named);
    return SIGNATURE.test(label) ? [] : [textLine(line.x, line.right, word.base, word.size, label)];
  }));
}

function ruledLines(words: readonly Word[], { across, down }: Rules, named: RegExp): Found[] {
  const free = across.filter((rule) => {
    const width = rule.right - rule.x;
    if (width < 30 || width > 480) return false;
    if (down.some((d) => d.x > rule.x - 2 && d.x < rule.right + 2 && d.y < rule.bottom + 2 && d.bottom > rule.y - 2)) return false;
    return !words.some((w) => overlap(w, rule) > 2 && w.base > rule.y - 8 && w.base - w.size < rule.y);
  }).sort((p, q) => p.y - q.y);
  const lines: Found[] = [];
  for (const rule of free) {
    const label = words.find((w) => w.right <= rule.x + 3 && rule.x - w.right < 15 && rule.y > w.base - 2 && rule.y < w.base + 5 && named.test(w.text));
    if (label) {
      if (!SIGNATURE.test(label.text)) lines.push(textLine(rule.x, rule.right, label.base, label.size, tidy(label.text)));
      continue;
    }
    const above = lines.filter((l) => rule.y - l.box.bottom > 6 && rule.y - l.box.bottom < 60
      && (Math.abs(l.box.x - rule.x) < 3 || Math.abs(l.box.right - rule.right) < 3)).at(-1);
    if (above && rule.right - rule.x > 60) lines.push(textLine(rule.x, rule.right, rule.y - 1, above.size, above.label));
  }
  return lines;
}

function clusters<T>(items: readonly T[], by: (item: T) => number, within: number): T[][] {
  const sorted = [...items].sort((p, q) => by(p) - by(q));
  const groups: T[][] = [];
  for (const item of sorted) {
    const last = groups.at(-1);
    if (last && by(item) - by(last[0]!) <= within) last.push(item);
    else groups.push([item]);
  }
  return groups;
}

const TALLEST_CELL = 32;
const MAX_CROSSINGS = 4_000_000;

function cutPosts({ across, down }: Rules): Post[] {
  if (across.length * down.length > MAX_CROSSINGS) return [];
  return down.flatMap(({ x, y, bottom }) => {
    if (bottom - y <= 12) return [{ x, y, bottom }];
    const cuts = across.filter((h) => h.x <= x + 2 && h.right >= x - 2 && h.y > y + 2 && h.y < bottom - 2).map((h) => h.y);
    const ends = clusters([y, ...cuts, bottom], (at) => at, 1.5).map((same) => same[0]!);
    return ends.slice(1).map((end, i) => ({ x, y: ends[i]!, bottom: end }));
  });
}

type Joins = (at: number, from: number, to: number) => boolean;

const joinedBy = (across: readonly Box[]): Joins => (at, from, to) =>
  across.some((h) => Math.abs((h.y + h.bottom) / 2 - at) < 1.8 && h.x <= from + 2 && h.right >= to - 2);

function cellRows(posts: readonly Post[], joins: Joins): CellRow[] {
  const rows: CellRow[] = [];
  for (const level of clusters(posts.filter((p) => p.bottom - p.y <= TALLEST_CELL), (p) => p.bottom, 1.5)) {
    const line = clusters(level, (p) => p.x, 1).map((same) => same.reduce((a, b) => (b.y < a.y ? b : a)));
    const bottom = level[0]!.bottom;
    let first = 0;
    const close = (last: number) => {
      const start = line[first]!, end = line[last]!;
      const y = Math.max(start.y, end.y);
      if (last > first && bottom - y >= 5) {
        rows.push({ x: start.x, right: end.x, y, bottom, cells: last - first, closed: joins(y, start.x, line[first + 1]!.x) });
      }
    };
    for (let i = 1; i < line.length; i++) {
      const gap = line[i]!.x - line[i - 1]!.x;
      const usual = i - 1 > first ? line[first + 1]!.x - line[first]!.x : gap;
      if (gap >= 5 && gap <= TALLEST_CELL && Math.abs(gap - usual) <= usual * 0.3 && joins(bottom, line[i - 1]!.x, line[i]!.x)) continue;
      close(i - 1);
      first = joins(bottom, line[i - 1]!.x, line[i]!.x) && gap >= 5 && gap <= TALLEST_CELL ? i - 1 : i;
    }
    close(line.length - 1);
  }
  return rows;
}

const holds = (words: readonly Word[], box: Box): boolean =>
  words.some((w) => overlap(w, box) > 1 && w.base > box.y + 1 && w.base - w.size * 0.6 < box.bottom);

function above(words: readonly Word[], box: Box, within: number, named: RegExp): Word | null {
  return words
    .filter((w) => overlap(w, box) > 1 && w.base <= box.y + 1 && w.base > box.y - within && named.test(w.text))
    .reduce<Word | null>((best, w) => (best && best.base >= w.base ? best : w), null);
}

function emptyCells(words: readonly Word[], posts: readonly Post[], joins: Joins, named: RegExp): Found[] {
  const tall = posts.filter((p) => p.bottom - p.y >= 11 && p.bottom - p.y <= 45);
  return clusters(tall, (p) => p.bottom, 1.5).flatMap((level) => clusters(level, (p) => p.y, 1.5)).flatMap((group) => {
    const line = clusters(group, (p) => p.x, 1).map((same) => same[0]!);
    const { y, bottom } = group[0]!;
    const cells: Box[] = [];
    for (let i = 1; i < line.length; i++) {
      const x = line[i - 1]!.x, right = line[i]!.x;
      if (!joins(bottom, x, right) || !joins(y, x, right)) return [];
      cells.push({ x, right, y, bottom });
    }
    if (cells.length < 2 || cells.every((c) => c.right - c.x <= TALLEST_CELL)) return [];
    const empty = cells.map((c) => !holds(words, c));
    const answers = cells.length <= 4 && empty.every((e, i) => e === (i % 2 === 1));
    const headings = cells.map((c) => above(words, c, (bottom - y) * 12, named));
    const blank = empty.every(Boolean) && headings.filter(Boolean).length > cells.length * 0.7;
    if (!answers && !blank) return [];
    const size = Math.min(10, (bottom - y) * 0.6);
    return cells.flatMap((c, i) => {
      const label = answers ? words.find((w) => overlap(w, cells[i - 1] ?? c) > 1 && w.base > y && w.base < bottom + 2) : headings[i];
      if (!empty[i] || SIGNATURE.test(label?.text ?? "")) return [];
      return [{ kind: "text" as const, box: { x: c.x + 1, right: c.right - 1, y: c.y + 0.5, bottom: c.bottom - 0.5 }, cells: 0, size, label: tidy(label?.text) }];
    });
  });
}

function joinBoxes(rows: readonly CellRow[]): CellRow[] {
  const singles = rows.filter((r) => r.cells === 1 && r.closed);
  const joined: CellRow[] = rows.filter((r) => r.cells > 1);
  for (const level of clusters(singles, (r) => r.bottom, 1.5)) {
    const line = [...level].sort((p, q) => p.x - q.x);
    let run: CellRow[] = [];
    const close = () => {
      if (run.length >= 4) {
        const space = (run[1]!.x - run[0]!.right) / 2;
        joined.push({ ...run[0]!, x: run[0]!.x - space, right: run.at(-1)!.right + space, cells: run.length });
      } else joined.push(...run);
      run = [];
    };
    for (const box of line) {
      const last = run.at(-1);
      const width = box.right - box.x;
      const space = last ? box.x - last.right : 0;
      const usual = run.length > 1 ? run[1]!.x - run[0]!.right : space;
      if (last && (space > width * 0.6 || Math.abs(space - usual) > 1 || Math.abs(last.right - last.x - width) > 1.5)) close();
      run.push(box);
    }
    close();
  }
  return joined;
}

const cellsOf = (row: CellRow): CellRow[] => {
  const width = (row.right - row.x) / row.cells;
  return Array.from({ length: row.cells }, (_, i) => ({ ...row, x: row.x + i * width, right: row.x + (i + 1) * width, cells: 1 }));
};

function tick(box: Box, label: string): Found {
  const side = Math.min(box.right - box.x, box.bottom - box.y);
  const x = (box.x + box.right - side) / 2, y = (box.y + box.bottom - side) / 2;
  return { kind: "check", box: { x, y, right: x + side, bottom: y + side }, cells: 0, size: 0, label: tidy(label) };
}

function rowBeside(words: readonly Word[], box: Box): Row {
  const height = box.bottom - box.y;
  return new Row(words, box, (box.y + box.bottom) / 2 + Math.min(height, 10) * 0.35, Math.max(height, 8) * 1.4);
}

function drawnBoxes(words: readonly Word[], rows: readonly CellRow[], named: RegExp): Found[] {
  const boxes = rows.filter((r) => r.closed).flatMap((row): CellRow[] => {
    if (row.cells === 1) return holds(words, row) ? [] : [row];
    const cells = cellsOf(row);
    const empty = cells.filter((c) => !holds(words, c));
    if (row.cells === 2 && empty.length === 1) return empty;
    const headings = new Set(cells.map((c) => above(words, c, 14, named)));
    return empty.length === row.cells && headings.size === row.cells && !headings.has(null) ? cells : [];
  }).filter((b) => {
    const width = b.right - b.x, height = b.bottom - b.y;
    return width <= 26 && height <= 20 && width / height < 2.4 && height / width < 1.3;
  });
  const near = (box: CellRow): Word | null => {
    const beside = rowBeside(words, box), reach = Math.max(12, (box.right - box.x) * 2.5);
    const after = beside.after(named), before = beside.before(named);
    if (after && after.x - box.right < reach) return after;
    return before && box.x - before.right < reach ? before : above(words, box, 14, named);
  };
  const labels = boxes.map(near);
  const alike = (p: Box, q: Box) => Math.abs(p.right - p.x - (q.right - q.x)) < 1 && Math.abs(p.bottom - p.y - (q.bottom - q.y)) < 1
    && (Math.abs(p.x - q.x) < 1.5 || Math.abs(p.bottom - q.bottom) < 1.5);
  return boxes.flatMap((box, i) => {
    const label = labels[i];
    const family = boxes.filter((other) => other !== box && alike(box, other)).length;
    if (label && (family > 0 || label.text.trim().length > 1)) return [tick(box, label.text)];
    const row = rowBeside(words, box).before(named);
    return family >= 2 && row ? [tick(box, row.text)] : [];
  });
}

function letterBoxes(words: readonly Word[], posts: readonly Post[], joins: Joins, named: RegExp): Found[] {
  const rows = joinBoxes(cellRows(posts, joins));
  const stacked = (row: CellRow) => rows.some((o) => o !== row && overlap(o, row) > (row.right - row.x) / row.cells / 2
    && (Math.abs(o.y - row.bottom) < 1.5 || Math.abs(o.bottom - row.y) < 1.5) && !holds(words, o));
  const single = rows.filter((row) => !stacked(row));
  const ticks = drawnBoxes(words, single, named);
  const combs = single.flatMap((row): Found[] => {
    const width = (row.right - row.x) / row.cells, height = row.bottom - row.y;
    if (row.cells === 1 || holds(words, row) || width / height > 2.6 || height / width > 2.4) return [];
    const beside = rowBeside(words, row);
    const after = beside.after(named);
    const over = above(words, row, 14, named);
    const label = over && !after?.text.trimStart().startsWith("(") ? tidy(over.text) : labelOf(beside, named);
    const box = { x: row.x, right: row.right, y: row.y - 2, bottom: row.bottom + 2 };
    return [{ kind: "comb", box, cells: row.cells, size: Math.min(12, Math.max(6, height * 0.8)), label }];
  });
  return [...ticks, ...combs];
}

function clash(a: Box, b: Box): boolean {
  const shared = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
  return overlap(a, b) > 1 && shared > Math.min(a.bottom - a.y, b.bottom - b.y) * 0.5;
}

function withoutCharts(words: readonly Word[], { across, down }: Rules): Rules {
  const figures = words.filter((w) => FIGURE.test(w.text));
  return {
    across: across.filter((rule) => !figures.some((w) => w.right <= rule.x + 1 && rule.x - w.right < 12
      && Math.abs(w.base - w.size * 0.36 - (rule.y + rule.bottom) / 2) < w.size * 0.2)),
    down,
  };
}

export function fieldsIn(words: readonly Word[], drawn: Rules): Found[] {
  const rules = withoutCharts(words, drawn), named = namedBy(words);
  const posts = cutPosts(rules), joins = joinedBy(rules.across);
  const found: Found[] = [];
  for (const field of [
    ...letterBoxes(words, posts, joins, named),
    ...emptyCells(words, posts, joins, named),
    ...glyphBoxes(words),
    ...dottedLines(words, named),
    ...ruledLines(words, rules, named),
  ]) {
    if (!found.some((o) => clash(o.box, field.box))) found.push(field);
  }
  if (found.length > MAX_FIELDS) return [];
  return found.sort((p, q) => (Math.abs(p.box.bottom - q.box.bottom) < 4 ? p.box.x - q.box.x : p.box.bottom - q.box.bottom));
}

const round = (n: number) => Math.round(n * 100) / 100;

export function placesOn(page: PDFPageProxy, fields: readonly Found[]): FlatPlace[] {
  const viewport = page.getViewport({ scale: 1, rotation: page.rotate });
  return fields.map(({ kind, box, cells, size, label }, i) => {
    const [x0, y0] = viewport.convertToPdfPoint(box.x, box.y) as [number, number];
    const [x1, y1] = viewport.convertToPdfPoint(box.right, box.bottom) as [number, number];
    return {
      page: page.pageNumber, kind, cells, size: round(size), label: label || String(i + 1),
      rect: [round(Math.min(x0, x1)), round(Math.min(y0, y1)), round(Math.max(x0, x1)), round(Math.max(y0, y1))],
    };
  });
}

export async function findFlatFields(page: PDFPageProxy, items: readonly unknown[]): Promise<FlatPlace[]> {
  const { transform } = page.getViewport({ scale: 1, rotation: page.rotate });
  const words = wordsOf(items, transform);
  return placesOn(page, fieldsIn(words, await rulesOn(page, transform)));
}
