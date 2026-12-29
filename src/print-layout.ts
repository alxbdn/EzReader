export interface Size {
  width: number;
  height: number;
}

export interface Rect extends Size {
  x: number;
  y: number;
}

export interface Sheet extends Size {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const A4_SHEET: Sheet = { width: 595.28, height: 841.89, left: 0, top: 0, right: 0, bottom: 0 };

export const MIN_SCALE_PERCENT = 10;
export const MAX_SCALE_PERCENT = 800;
export const ACTUAL_SIZE_PERCENT = 100;

const CROP_TOLERANCE = 1;
const SAME_PAPER = 3;
const PRINT_PIXELS_PER_POINT = 200 / 72;

const PAPERS: { name: string; width: number; height: number; inches?: boolean }[] = [
  { name: "A3", width: 842, height: 1191 },
  { name: "A4", width: 595, height: 842 },
  { name: "A5", width: 420, height: 595 },
  { name: "A6", width: 298, height: 420 },
  { name: "Letter", width: 612, height: 792, inches: true },
  { name: "Legal", width: 612, height: 1008, inches: true },
  { name: "Tabloid", width: 792, height: 1224, inches: true },
];

export function sheetOfPage(page: Size): Sheet {
  return { ...page, left: 0, top: 0, right: 0, bottom: 0 };
}

export function placePage(page: Size, sheet: Sheet, scalePercent: number | null): Rect {
  if (scalePercent === null) {
    const roomX = sheet.width - sheet.left - sheet.right;
    const roomY = sheet.height - sheet.top - sheet.bottom;
    const scale = Math.min(roomX / page.width, roomY / page.height);
    const width = page.width * scale, height = page.height * scale;
    return { x: sheet.left + (roomX - width) / 2, y: sheet.top + (roomY - height) / 2, width, height };
  }
  const width = page.width * scalePercent / 100, height = page.height * scalePercent / 100;
  return { x: (sheet.width - width) / 2, y: (sheet.height - height) / 2, width, height };
}

export function partOnPaper(placed: Rect, sheet: Size): Rect {
  const x = Math.max(0, placed.x), y = Math.max(0, placed.y);
  return {
    x,
    y,
    width: Math.min(sheet.width, placed.x + placed.width) - x,
    height: Math.min(sheet.height, placed.y + placed.height) - y,
  };
}

export function isCropped(placed: Rect, sheet: Sheet): boolean {
  return placed.x < sheet.left - CROP_TOLERANCE
    || placed.y < sheet.top - CROP_TOLERANCE
    || placed.x + placed.width > sheet.width - sheet.right + CROP_TOLERANCE
    || placed.y + placed.height > sheet.height - sheet.bottom + CROP_TOLERANCE;
}

export function printPixelsPerPoint(page: Size, placed: Rect): number {
  return PRINT_PIXELS_PER_POINT * Math.max(1, page.width / placed.width);
}

export function paperLabel(sheet: Size): string {
  const short = Math.min(sheet.width, sheet.height), long = Math.max(sheet.width, sheet.height);
  const paper = PAPERS.find((p) => Math.abs(p.width - short) <= SAME_PAPER && Math.abs(p.height - long) <= SAME_PAPER);
  const inches = (points: number) => Number((points / 72).toFixed(1));
  const millimeters = (points: number) => Math.round(points * 25.4 / 72);
  const measure = paper?.inches ? inches : millimeters;
  const size = `${measure(sheet.width)} × ${measure(sheet.height)} ${paper?.inches ? "in" : "mm"}`;
  return paper ? `${paper.name} · ${size}` : size;
}
