import { raisedFigures } from "./spoken-text";
import { bodySize, type TextRun } from "./text-layout";
import { isTitleLabel } from "./title-label";

export interface Line {
  runs: TextRun[];
  x: number;
  right: number;
  y: number;
  size: number;
  cells?: Line[][];
}

export interface Piece {
  start: number;
  end: number;
  x: number;
  y: number;
  width: number;
  size: number;
  font?: string;
}

export interface Paragraph {
  text: string;
  pieces: Piece[];
  size: number;
  heading: boolean;
  main: boolean;
}

export interface PageEdge {
  key: string;
  y: number;
  size: number;
}

const SAME_ROW = 0.5;
const WORD_GAP = 0.15;
const COLUMN_GAP = 0.8;
const CELL_GAP = 2.2;
const MIN_COLUMN_ROWS = 3;
const MIN_COLUMN_CHARACTERS = 12;
const EDGE_ROWS = 3;
const EDGE_ZONE = 0.15;
const EDGE_TOLERANCE = 8;
const HEADING_SIZE = 1.15;
const STYLED_HEADING_SIZE = 1.05;
const CELL_LETTERS = 0.4;
const TITLE_NUMBER_SIZE = 1.4;
const SMALL_PRINT = 0.93;
const LONG_PARAGRAPH = 80;
const SENTENCE_END = /[.!?…:;][)\]"'»”’\s]*$/u;
const LIST_ITEM = /^(?:[•◦▪‣●■–—-]\s|\(?\d{1,3}[.)]\s|\(?\p{L}\)\s)/u;
const PAGE_NUMBER = /^[-–—\s|]*(?:p(?:age|ágina|\.)?\s*)?(?:\d{1,4}|[ivxlc]{1,7})(?:\s*(?:\/|of|sur|de)\s*\d{1,4})?[-–—\s|]*$/iu;
const NOTE_MARK = /^[\s,]*(?:\d{1,3}(?:\s*[,–—-]\s*\d{1,3})*|[*†‡§]{1,3})[\s,]*$/u;

const median = (values: number[]): number => [...values].sort((a, b) => a - b)[values.length >> 1] ?? 0;
export const lineText = (line: Line): string => textOf(line.runs, line.size);
const charactersIn = (lines: readonly Line[]): number => lines.reduce((n, line) => n + lineText(line).length, 0);

function textOf(runs: readonly TextRun[], size: number): string {
  let text = "";
  let right = -Infinity;
  for (const run of runs) {
    if (text && run.x - right > size * WORD_GAP && !/\s$/.test(text) && !/^\s/.test(run.str)) text += " ";
    text += run.str;
    right = run.x + run.width;
  }
  return text.replace(/\s+/g, " ").trim();
}

function lineOf(runs: TextRun[]): Line {
  const size = Math.max(...runs.map((run) => run.size));
  const base = runs.filter((run) => run.size >= size * 0.9);
  return { runs, size, y: median(base.map((run) => run.y)), x: runs[0]!.x, right: Math.max(...runs.map((run) => run.x + run.width)) };
}

export function rowsOf(runs: readonly TextRun[]): Line[][] {
  const sorted = runs.filter((run) => run.str.trim() && run.size > 0 && Number.isFinite(run.x + run.y)).sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: TextRun[][] = [];
  for (const run of sorted) {
    const group = groups[groups.length - 1];
    const first = group?.[0];
    if (group && first && run.y - first.y < Math.max(first.size, run.size) * SAME_ROW) group.push(run);
    else groups.push([run]);
  }
  return groups.map((group) => {
    group.sort((a, b) => a.x - b.x);
    const parts: TextRun[][] = [];
    let right = -Infinity;
    for (const run of group) {
      const part = parts[parts.length - 1];
      if (part && run.x - right <= Math.max(run.size, part[part.length - 1]!.size) * COLUMN_GAP) part.push(run);
      else parts.push([run]);
      right = Math.max(right, run.x + run.width);
    }
    return parts.map(lineOf);
  });
}

export function pageEdges(rows: readonly Line[][], height: number): PageEdge[] {
  return edgeRows(rows, height).map((row) => ({ key: edgeKey(row), y: rowY(row), size: rowSize(row) }));
}

const rowY = (row: readonly Line[]): number => row[0]!.y;
const rowSize = (row: readonly Line[]): number => Math.max(...row.map((line) => line.size));
const edgeKey = (row: readonly Line[]): string => row.map(lineText).join(" ").toLowerCase().replace(/\d+/g, "#");

function edgeRows(rows: readonly Line[][], height: number): Line[][] {
  const near = new Set([...rows.slice(0, EDGE_ROWS), ...rows.slice(-EDGE_ROWS)]);
  return [...near].filter((row) => rowY(row) < height * EDGE_ZONE || rowY(row) > height * (1 - EDGE_ZONE));
}

export function withoutFurniture(rows: readonly Line[][], height: number, neighbours: readonly PageEdge[]): Line[][] {
  const body = bodySize(rows.flat().flatMap((line) => line.runs));
  const furniture = new Set(edgeRows(rows, height).filter((row) => {
    if (PAGE_NUMBER.test(row.map(lineText).join(" "))) return rows.length === 1 || rowSize(row) < body * TITLE_NUMBER_SIZE;
    const key = edgeKey(row);
    return neighbours.some((edge) => edge.key === key && Math.abs(edge.size - rowSize(row)) < 1 && Math.abs(edge.y - rowY(row)) <= EDGE_TOLERANCE);
  }));
  return rows.filter((row) => !furniture.has(row));
}

interface Band { from: number; to: number; at: number }

function columnBand(rows: readonly Line[][], gap: number): Band | null {
  let best: Band | null = null;
  const all = rows.flat();
  const [low, high] = [Math.min(...all.map((l) => l.x)), Math.max(...all.map((l) => l.right))];
  for (let from = 0; from < rows.length; from++) {
    if (best && rows.length - from <= best.to - best.from + 1) break;
    let free: [number, number][] = [[low, high]];
    for (let to = from; to < rows.length && free.length > 0; to++) {
      for (const line of rows[to]!) {
        free = free.flatMap(([a, b]): [number, number][] => [[a, Math.min(b, line.x)], [Math.max(a, line.right), b]]).filter(([a, b]) => b - a >= gap);
      }
      if (best && to - from <= best.to - best.from) continue;
      const lines = rows.slice(from, to + 1).flat();
      const gutter = free.find(([a, b]) => holdsText(lines.filter((l) => l.right <= a)) && holdsText(lines.filter((l) => l.x >= b)));
      if (gutter) best = { from, to, at: (gutter[0] + gutter[1]) / 2 };
    }
  }
  return best;
}

function holdsText(lines: readonly Line[]): boolean {
  const text = lines.map(lineText).join("").replace(/\s/g, "");
  return lines.length >= MIN_COLUMN_ROWS && charactersIn(lines) / lines.length >= MIN_COLUMN_CHARACTERS
    && (text.match(/\p{L}/gu)?.length ?? 0) >= text.length * CELL_LETTERS;
}

function trimmed(rows: readonly Line[][], band: Band): Band {
  let { from, to } = band;
  const oneSided = (row: readonly Line[]) => row.every((l) => l.x < band.at) || row.every((l) => l.x > band.at);
  const step = median(rows.slice(from + 1, to + 1).map((row, i) => rowY(row) - rowY(rows[from + i]!)));
  const apart = (a: number, b: number) => rowY(rows[b]!) - rowY(rows[a]!) > step * 1.8;
  for (let i = from; i < from + MIN_COLUMN_ROWS && i < to; i++) if (rows.slice(from, i + 1).every(oneSided) && apart(i, i + 1)) from = i + 1;
  for (let i = to; i > to - MIN_COLUMN_ROWS && i > from; i--) if (rows.slice(i, to + 1).every(oneSided) && apart(i - 1, i)) to = i - 1;
  return { from, to, at: band.at };
}

export function columnsInOrder(rows: readonly Line[][], gap: number): Line[][][] {
  if (rows.length === 0) return [];
  const found = rows.length >= MIN_COLUMN_ROWS ? columnBand(rows, gap) : null;
  if (!found) return [rows.map((row) => [...row])];
  const { from, to, at } = trimmed(rows, found);
  const band = rows.slice(from, to + 1);
  const side = (keep: (line: Line) => boolean) => columnsInOrder(band.map((row) => row.filter(keep)).filter((row) => row.length > 0), gap);
  return [
    ...columnsInOrder(rows.slice(0, from), gap),
    ...side((line) => line.x < at),
    ...side((line) => line.x > at),
    ...columnsInOrder(rows.slice(to + 1), gap),
  ];
}

function withoutNotes(rows: readonly Line[][], body: number, height: number): Line[][] {
  for (let i = 0; i < rows.length; i++) {
    const [first, second] = rows[i]![0]!.runs;
    const marked = first && second && NOTE_MARK.test(first.str) && first.size < second.size * 0.85;
    if (marked && rowY(rows[i]!) > height / 2 && rows.slice(i).every((row) => row.every((line) => line.size <= body * SMALL_PRINT))) return rows.slice(0, i);
  }
  return [...rows];
}

function isRaised(run: TextRun, line: Line): boolean {
  return run.size < line.size * 0.85 && run.y < line.y - line.size * 0.12;
}

function isPower(run: TextRun, line: Line, before: string): boolean {
  return /^\s*\d{1,2}\s*$/.test(run.str) && isRaised(run, line) && /[\p{L}\d)]$/u.test(before);
}

function isNoteReference(run: TextRun, line: Line, before: string): boolean {
  return NOTE_MARK.test(run.str) && isRaised(run, line) && /(?:\p{L}{3}|\bal|[.,;:!?»”")\]])\s*$/u.test(before);
}

class ParagraphWriter {
  text = "";
  pieces: Piece[] = [];

  constructor(readonly size: number, readonly heading: boolean, public font: string | null, readonly table = false) {}

  addCells(cells: readonly Line[][]): void {
    for (const cell of cells) {
      if (this.text) this.text = `${this.text.trimEnd()}, `;
      for (const line of cell) this.add([line]);
    }
  }

  add(row: readonly Line[]): void {
    if (/\p{L}[-\u00ad‐]$/u.test(this.text) && /^\p{Ll}/u.test(lineText(row[0]!))) {
      this.text = this.text.slice(0, -1);
      const last = this.pieces[this.pieces.length - 1];
      if (last) last.end = Math.min(last.end, this.text.length);
    } else if (this.text && !/\s$|[\p{L}\d]-$/u.test(this.text)) {
      this.text += " ";
    }
    row.forEach((line, i) => {
      if (i > 0) this.text = `${this.text.trimEnd()}${line.x - row[i - 1]!.right > line.size * CELL_GAP ? ", " : " "}`;
      let right = -Infinity;
      for (const run of line.runs) {
        if (isNoteReference(run, line, this.text)) continue;
        if (run.x - right > line.size * WORD_GAP && right > -Infinity && !/\s$/.test(this.text) && !/^\s/.test(run.str)) this.text += " ";
        const start = this.text.length;
        this.text += isPower(run, line, this.text) ? raisedFigures(run.str) : run.str;
        this.pieces.push({ start, end: this.text.length, x: run.x, y: run.y, width: run.width, size: run.size, ...(run.font && { font: run.font }) });
        right = run.x + run.width;
      }
    });
  }

  done(body: number): Paragraph {
    const main = !this.heading && !this.table && Math.abs(this.size - body) <= body * 0.05 && /\p{L}{3}/u.test(this.text);
    return { text: this.text, pieces: this.pieces, size: this.size, heading: this.heading, main };
  }
}

function fontOf(row: readonly Line[]): string | null {
  const fonts = new Set(row.flatMap((line) => line.runs).filter((run) => /[\p{L}\d]/u.test(run.str)).map((run) => run.font ?? null));
  return fonts.size === 1 ? [...fonts][0]! : null;
}

function mainFont(lines: readonly Line[]): string | null {
  const share = new Map<string, number>();
  for (const { font, str } of lines.flatMap((line) => line.runs)) if (font) share.set(font, (share.get(font) ?? 0) + str.length);
  return [...share].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function paragraphsIn(rows: readonly Line[][], body: number, step: number, bodyFont: string | null): Paragraph[] {
  const [left, right] = [Math.min(...rows.map((row) => row[0]!.x)), Math.max(...rows.map((row) => row[row.length - 1]!.right))];
  const out: ParagraphWriter[] = [];
  const cells = (row: readonly Line[]) => row.some((line, i) => i > 0 && line.x - row[i - 1]!.right > line.size * CELL_GAP);
  rows.forEach((row, i) => {
    const line = row[0]!;
    const before = rows[i - 1];
    const current = out[out.length - 1];
    const size = Math.max(...row.map((l) => l.size));
    const font = fontOf(row);
    const endsEarly = row[row.length - 1]!.right < right - (right - left) * 0.12;
    const table = line.cells !== undefined;
    const follows = before !== undefined && Math.abs(Math.max(...before.map((l) => l.size)) - size) < size * 0.03;
    const styled = font !== null && font !== bodyFont && size >= body * STYLED_HEADING_SIZE && endsEarly && (!follows || current?.heading === true);
    const heading = !table && (size >= body * HEADING_SIZE || styled) && charactersIn(row) < 200;
    const starts = () => {
      if (!before || !current || table || current.table) return true;
      const gap = rowY(row) - rowY(before);
      const last = before[before.length - 1]!;
      const endedEarly = last.right < right - Math.max(3 * last.size, (right - left) * 0.12) && SENTENCE_END.test(current.text);
      const indented = line.x > left + size * 0.8 && before[0]!.x <= left + size * 0.4 && line.x < left + size * 5 && SENTENCE_END.test(current.text);
      const titleBefore = current.font !== null && current.font !== bodyFont && font === bodyFont
        && !SENTENCE_END.test(current.text) && !/^\P{L}*\p{Ll}/u.test(lineText(line)) && last.right < right - (right - left) * 0.12;
      const titleHere = font !== null && font !== bodyFont && current.font === bodyFont && endsEarly && SENTENCE_END.test(current.text);
      return heading !== current.heading
        || titleBefore || titleHere
        || (isTitleLabel(current.text) && (heading || (current.font !== null && current.font !== bodyFont)))
        || Math.abs(size - current.size) > Math.max(size, current.size) * 0.15
        || gap > Math.max(step * 1.35, size * 1.6)
        || endedEarly || indented || cells(row) || cells(before)
        || LIST_ITEM.test(lineText(line) + " ");
    };
    if (starts()) out.push(new ParagraphWriter(size, heading, font, table));
    const writer = out[out.length - 1]!;
    if (writer.font !== font) writer.font = null;
    if (line.cells) writer.addCells(line.cells);
    else writer.add(row);
  });
  return out.map((writer) => writer.done(body));
}

export interface Resumption {
  from: number;
  to: number;
}

export function resumption(before: readonly Paragraph[], after: readonly Paragraph[]): Resumption | null {
  const from = before.reduce((last, paragraph, i) => (paragraph.main ? i : last), -1);
  const to = after.findIndex((paragraph) => paragraph.main);
  const [open, next] = [before[from], after[to]];
  if (!open || !next || SENTENCE_END.test(open.text) || LIST_ITEM.test(next.text) || Math.abs(open.size - next.size) > open.size * 0.05) return null;
  const goesOn = /^[\s"'«“(]*\p{Ll}/u.test(next.text) || /[,\u00ad‐-]\s*$/u.test(open.text) || open.text.length > LONG_PARAGRAPH;
  return goesOn ? { from, to } : null;
}

export function joined(before: Paragraph, after: Paragraph): Paragraph {
  const broken = /\p{L}[-\u00ad‐]$/u.test(before.text) && /^\p{Ll}/u.test(after.text);
  const head = broken ? before.text.slice(0, -1) : `${before.text.trimEnd()} `;
  const pieces = before.pieces.map((piece) => ({ ...piece, end: Math.min(piece.end, head.length) }));
  return {
    ...before,
    text: head + after.text,
    pieces: [...pieces, ...after.pieces.map((piece) => ({ ...piece, start: piece.start + head.length, end: piece.end + head.length }))],
  };
}

export function readingOrder(rows: readonly Line[][], height: number): Paragraph[] {
  const lines = rows.flat();
  if (lines.length === 0) return [];
  const body = bodySize(lines.flatMap((line) => line.runs));
  const columns = columnsInOrder(rows, body * COLUMN_GAP).map((column) => withoutNotes(column, body, height)).filter((column) => column.length > 0);
  const bodyFont = mainFont(lines);
  const steps = columns.flatMap((column) => column.slice(1).map((row, i) => rowY(row) - rowY(column[i]!))).filter((step) => step > 0);
  const step = median(steps) || body * 1.2;
  const paragraphs: Paragraph[] = [];
  for (const column of columns) {
    const added = paragraphsIn(column, body, step, bodyFont);
    const resumes = resumption(paragraphs, added);
    if (resumes) {
      const [next] = added.splice(resumes.to, 1);
      paragraphs[resumes.from] = joined(paragraphs[resumes.from]!, next!);
    }
    paragraphs.push(...added);
  }
  return paragraphs.filter(({ text, size }) => /\p{L}{2}/u.test(text) || (/[\p{L}\p{N}]/u.test(text) && size > body * SMALL_PRINT));
}
