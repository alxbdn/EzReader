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
const SIGNATURE = /signature|signed|handtekening|unterschrift|firma\b|assinatura|podpis|подпис|imza|allekirjoitus|underskrift|sign here|签名|簽名|署名|서명|توقيع/i;

interface Word {
  text: string;
  x: number;
  right: number;
  base: number;
  size: number;
}

interface Found {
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

function wordsOf(items: readonly unknown[], transform: readonly number[]): Word[] {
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

const overlap = (a: { x: number; right: number }, b: { x: number; right: number }) => Math.min(a.right, b.right) - Math.max(a.x, b.x);

function part(word: Word, from: number, to = word.text.length): Word {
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

function labelOf(row: Row): string {
  const before = row.before(LETTER), after = row.after(LETTER);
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
  return { kind: "text", box: { x, right, y: base - size * 1.05 - 2, bottom: base + size * 0.15 + 2 }, cells: 0, size, label };
}

function dottedLines(words: readonly Word[]): Found[] {
  return words.flatMap((word) => [...word.text.matchAll(FILLERS)].flatMap((match) => {
    const dots = match[0].replace(/\s/g, "").replace(/\u2026/g, "...").length;
    const line = part(word, match.index, match.index + match[0].length);
    if (dots < 5 || line.right - line.x < 12) return [];
    const row = new Row(words, line, word.base, word.size);
    const after = row.after();
    if (after && FIGURE.test(after.text)) return [];
    const label = labelOf(row);
    return SIGNATURE.test(label) ? [] : [textLine(line.x, line.right, word.base, word.size, label)];
  }));
}

function ruledLines(words: readonly Word[], { across, down }: Rules): Found[] {
  return across.flatMap((rule) => {
    const width = rule.right - rule.x;
    if (width < 30 || width > 480) return [];
    if (down.some((d) => d.x > rule.x - 2 && d.x < rule.right + 2 && d.y < rule.bottom + 2 && d.bottom > rule.y - 2)) return [];
    const label = words.find((w) => w.right <= rule.x + 3 && rule.x - w.right < 15 && rule.y > w.base - 2 && rule.y < w.base + 5);
    if (!label || !LETTER.test(label.text) || SIGNATURE.test(label.text)) return [];
    if (words.some((w) => overlap(w, rule) > 2 && w.base > rule.y - label.size * 1.3 && w.base - w.size < rule.y)) return [];
    return [textLine(rule.x, rule.right, label.base, label.size, tidy(label.text))];
  });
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

function cellRows({ across, down }: Rules): CellRow[] {
  const bars = down.filter((d) => d.bottom - d.y >= 5 && d.bottom - d.y <= 32);
  const rows: CellRow[] = [];
  for (const level of clusters(bars, (b) => b.bottom, 1.5)) {
    for (const group of clusters(level, (b) => b.y, 1.5)) {
      const { y, bottom } = group[0]!;
      const joins = (at: number, from: number, to: number) =>
        across.some((h) => Math.abs((h.y + h.bottom) / 2 - at) < 1.8 && h.x <= from + 2 && h.right >= to - 2);
      const posts = clusters(group, (b) => b.x, 1).map((same) => same[0]!);
      let first = 0;
      const close = (last: number) => {
        const x = posts[first]!.x, right = posts[last]!.right;
        if (last > first) rows.push({ x, right, y, bottom, cells: last - first, closed: joins(y, x, posts[first + 1]!.x) });
      };
      for (let i = 1; i < posts.length; i++) {
        const gap = posts[i]!.x - posts[i - 1]!.x;
        const usual = i - 1 > first ? posts[first + 1]!.x - posts[first]!.x : gap;
        const fits = gap >= 5 && gap <= 32 && Math.abs(gap - usual) <= usual * 0.3 && joins(bottom, posts[i - 1]!.x, posts[i]!.x);
        if (fits) continue;
        close(i - 1);
        first = i;
      }
      if (posts.length > 1) close(posts.length - 1);
    }
  }
  return rows;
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

function letterBoxes(words: readonly Word[], rules: Rules): Found[] {
  const rows = joinBoxes(cellRows(rules));
  return rows.flatMap((row) => {
    const width = (row.right - row.x) / row.cells, height = row.bottom - row.y;
    if (words.some((w) => overlap(w, row) > 1 && w.base > row.y + 1 && w.base - w.size * 0.6 < row.bottom)) return [];
    if (rows.some((o) => o !== row && overlap(o, row) > width / 2 && (Math.abs(o.y - row.bottom) < 1.5 || Math.abs(o.bottom - row.y) < 1.5))) return [];
    const middle = (row.y + row.bottom) / 2;
    const text = new Row(words, row, middle + Math.min(height, 10) * 0.35, Math.max(height, 8) * 1.4);
    if (row.cells === 1) {
      if (width > 18 || Math.abs(width - height) > width * 0.25) return [];
      const after = text.after(), before = text.before();
      const label = after && after.x - row.right < width * 2.5 ? after : before && row.x - before.right < width * 2.5 ? before : null;
      return label ? [{ kind: "check" as const, box: { x: row.x, y: row.y, right: row.right, bottom: row.bottom }, cells: 0, size: 0, label: tidy(label.text) }] : [];
    }
    if (width / height > 2.4 || height / width > 2.4) return [];
    const box = { x: row.x, right: row.right, y: row.y - 2, bottom: row.bottom + 2 };
    return [{ kind: "comb" as const, box, cells: row.cells, size: Math.min(12, Math.max(6, height * 0.8)), label: labelOf(text) }];
  });
}

export function fieldsIn(words: readonly Word[], rules: Rules): Found[] {
  const found: Found[] = [];
  for (const field of [...letterBoxes(words, rules), ...glyphBoxes(words), ...dottedLines(words), ...ruledLines(words, rules)]) {
    const clashes = found.some((o) => overlap(o.box, field.box) > 1 && Math.min(o.box.bottom, field.box.bottom) - Math.max(o.box.y, field.box.y) > 4);
    if (!clashes) found.push(field);
  }
  if (found.length > MAX_FIELDS) return [];
  return found.sort((p, q) => (Math.abs(p.box.bottom - q.box.bottom) < 4 ? p.box.x - q.box.x : p.box.bottom - q.box.bottom));
}

const round = (n: number) => Math.round(n * 100) / 100;

export async function findFlatFields(page: PDFPageProxy, items: readonly unknown[]): Promise<FlatPlace[]> {
  const viewport = page.getViewport({ scale: 1, rotation: page.rotate });
  const words = wordsOf(items, viewport.transform);
  const rules = await rulesOn(page, viewport.transform);
  return fieldsIn(words, rules).map(({ kind, box, cells, size, label }, i) => {
    const [x0, y0] = viewport.convertToPdfPoint(box.x, box.y) as [number, number];
    const [x1, y1] = viewport.convertToPdfPoint(box.right, box.bottom) as [number, number];
    return {
      page: page.pageNumber, kind, cells, size: round(size), label: label || String(i + 1),
      rect: [round(Math.min(x0, x1)), round(Math.min(y0, y1)), round(Math.max(x0, x1)), round(Math.max(y0, y1))],
    };
  });
}
