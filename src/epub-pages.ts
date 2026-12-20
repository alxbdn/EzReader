import type { BookInfo } from "./epub-book";
import type { Spread } from "./view-controls";

export const A4 = { width: 794, height: 1123 } as const;
export const PAGE_MARGIN = 76;
export const STAGE_PADDING = 24;
export const ZOOMS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;
export const MIN_ZOOM = ZOOMS[0];
export const MAX_ZOOM = ZOOMS[ZOOMS.length - 1]!;

export type Zoom = number | "fit";

export function parseZoom(stored: string | null): Zoom {
  const n = Number(stored);
  return stored && Number.isFinite(n) && n >= MIN_ZOOM && n <= MAX_ZOOM ? n : "fit";
}

export function parseSpread(stored: string | null): Spread {
  return stored === "2-odd" || stored === "2-even" ? stored : "1";
}

export function perView(spread: Spread): 1 | 2 {
  return spread === "1" ? 1 : 2;
}

export function leadPages(spread: Spread): number {
  return spread === "2-even" ? 1 : 0;
}

export function fitScale(room: { width: number; height: number }, pages: 1 | 2): number {
  const w = (room.width - 2 * STAGE_PADDING) / (A4.width * pages);
  const h = (room.height - 2 * STAGE_PADDING) / A4.height;
  return Math.min(MAX_ZOOM, Math.max(0.1, Math.min(w, h)));
}

export function stepZoom(current: number, dir: 1 | -1): number {
  if (dir === 1) return ZOOMS.find((z) => z > current + 0.005) ?? MAX_ZOOM;
  return [...ZOOMS].reverse().find((z) => z < current - 0.005) ?? MIN_ZOOM;
}

export function viewStart(slot: number, pages: 1 | 2): number {
  return pages === 2 ? slot - (slot % 2) : slot;
}

export function clampSlot(slot: number, slots: number, pages: 1 | 2): number {
  return viewStart(Math.min(Math.max(0, slot), Math.max(0, slots - 1)), pages);
}

export function sectionAt(starts: readonly number[], page: number): number {
  let found = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i]! <= page) found = i;
  return found;
}

function sectionSpan(starts: readonly number[], count: number, section: number): [number, number] {
  const first = starts[section] ?? 0;
  return [first, Math.max(first, (starts[section + 1] ?? count) - 1)];
}

export function pageForPosition(starts: readonly number[], count: number, section: number, fraction: number): number {
  if (starts.length === 0) return 0;
  const s = Math.min(Math.max(0, section), starts.length - 1);
  const [first, end] = sectionSpan(starts, count, s);
  return Math.min(Math.max(0, count - 1), Math.round(first + Math.min(1, Math.max(0, fraction)) * (end - first)));
}

export function positionForPage(starts: readonly number[], count: number, page: number): { section: number; fraction: number } {
  const section = sectionAt(starts, page);
  const [first, end] = sectionSpan(starts, count, section);
  return { section, fraction: end > first ? (page - first) / (end - first) : 0 };
}

export function encodePosition(p: { section: number; fraction: number }): string {
  return `${p.section}:${Math.min(1, Math.max(0, p.fraction)).toFixed(4)}`;
}

export function decodePosition(raw: string | null | undefined): { section: number; fraction: number } | null {
  const m = /^(\d+):([\d.]+)$/.exec(raw ?? "");
  return m ? { section: Number(m[1]), fraction: Number(m[2]) || 0 } : null;
}

export function pagesLabel(firstSlot: number, lead: number, pages: 1 | 2, count: number): string {
  const shown = Array.from({ length: pages }, (_, i) => firstSlot + i - lead).filter((p) => p >= 0 && p < count);
  if (shown.length === 0) return `0 / ${count}`;
  const a = shown[0]! + 1;
  const b = shown[shown.length - 1]! + 1;
  return a === b ? `${a} / ${count}` : `${a}–${b} / ${count}`;
}

export function chapterBreaks(info: BookInfo, pictures: readonly boolean[], startsWithH1: readonly boolean[]): Set<number> {
  const out = new Set<number>();
  for (const entry of info.toc) {
    if (entry.depth !== 0) continue;
    const at = info.spine.indexOf(entry.path);
    if (at > 0) out.add(at);
  }
  if (out.size === 0) startsWithH1.forEach((h1, i) => { if (h1 && i > 0) out.add(i); });
  pictures.forEach((p, i) => {
    if (!p) return;
    if (i > 0) out.add(i);
    if (i + 1 < pictures.length) out.add(i + 1);
  });
  return out;
}

export const CHAPTER_DROP = 80;
export const TEXT_ROOM = A4.height - 2 * PAGE_MARGIN;
export const LOW_HEADING = 0.75;
export const MIN_FIT = 0.8;
export const FIT_STEP = 0.02;

export function headingTooLow(top: number, room: number = TEXT_ROOM): boolean {
  return top > room * LOW_HEADING && top < room;
}

export function fitRatio(height: number, room: number = TEXT_ROOM): number | null {
  if (!(height > 0) || height <= room) return 1;
  const ratio = Math.floor((room / height) * 100) / 100;
  return ratio >= MIN_FIT ? ratio : null;
}

export function nextFit(current: number): number | null {
  const next = Math.round((current - FIT_STEP) * 100) / 100;
  return next >= MIN_FIT ? next : null;
}

export const ROW_GAP = 0.02;
export const ROW_STRETCH = 0.05;

export function rowPlan(width: number): { perRow: 2 | 3; zoom: number } | null {
  if (!(width > 0)) return null;
  if (width <= (1 - 2 * ROW_GAP) / 3) return { perRow: 3, zoom: 1 };
  const half = (1 - ROW_GAP) / 2;
  if (width <= half) return { perRow: 2, zoom: 1 };
  if (width <= half + ROW_STRETCH) return { perRow: 2, zoom: Math.floor((half / width) * 100) / 100 };
  return null;
}

export const FLOAT_TABLE_MAX_WIDTH = 0.45;
export const FLOAT_TABLE_MAX_HEIGHT = 0.6;
export const FLOAT_TABLE_MIN_TEXT = 60;

export function shouldFloatTable(
  widthRatio: number,
  height: number,
  followingText: number,
  room: number = TEXT_ROOM,
): boolean {
  if (!(widthRatio > 0) || widthRatio > FLOAT_TABLE_MAX_WIDTH) return false;
  if (!(height > 0) || height > room * FLOAT_TABLE_MAX_HEIGHT) return false;
  return followingText >= FLOAT_TABLE_MIN_TEXT;
}

export const MIN_BAR_GAP = 10;
export const DEFAULT_BAR_GAP = 12;
export const MAX_BAR_GAP = 28;

export function barGap(current: number, siblingGap?: number): number | null {
  if (!Number.isFinite(current) || current >= MIN_BAR_GAP) return null;
  if (siblingGap !== undefined && Number.isFinite(siblingGap) && siblingGap >= MIN_BAR_GAP) {
    return Math.min(MAX_BAR_GAP, Math.round(siblingGap));
  }
  return DEFAULT_BAR_GAP;
}
