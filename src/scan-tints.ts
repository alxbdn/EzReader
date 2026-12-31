import type { Box } from "./page-drawings";
import type { Band } from "./scan-rules";

export interface Tint {
  mean: number;
  spread: number;
}

export type Look = (box: Box) => Tint;

export interface TintedPlace {
  kind: "check" | "comb";
  box: Box;
  cells: number;
}

const NARROWEST = 8, NARROWEST_BOX = 10, WIDEST = 24;
const SMOOTH = 7;
const PALER = 7;
const FEWEST_CELLS = 3;

const inset = (box: Box, by: number): Box => ({ x: box.x + by, right: box.right - by, y: box.y + by, bottom: box.bottom - by });

function cellsOf(band: Band): Box[] {
  return band.dividers.slice(1).map((d, i) => ({ x: band.dividers[i]!.x, right: d.x, y: band.y, bottom: band.bottom }));
}

function isTinted(cell: Box, look: Look): boolean {
  const inside = look(inset(cell, 2.2));
  const under = look({ x: cell.x + 2, right: cell.right - 2, y: cell.bottom + 1.5, bottom: cell.bottom + 3.5 });
  return inside.spread < SMOOTH && under.mean - inside.mean > PALER / 2;
}

function isPaleBox(cell: Box, look: Look): boolean {
  const inside = look(inset(cell, 2.2));
  if (inside.spread >= SMOOTH) return false;
  const beside = [{ x: cell.x - 5, right: cell.x - 2 }, { x: cell.right + 2, right: cell.right + 5 }]
    .map(({ x, right }) => look({ x, right, y: cell.y + 2.5, bottom: cell.bottom - 2.5 }));
  return beside.every((side) => inside.mean - side.mean > PALER && side.spread < SMOOTH * 2);
}

export function placesInTints(bands: readonly Band[], look: Look): TintedPlace[] {
  const found = bands.flatMap((band): TintedPlace[] => {
    const cells = cellsOf(band);
    const places: TintedPlace[] = [];
    let run: Box[] = [];
    const close = () => {
      if (run.length >= FEWEST_CELLS) places.push({ kind: "comb", box: { ...run[0]!, right: run.at(-1)!.right }, cells: run.length });
      run = [];
    };
    for (const cell of cells) {
      const width = cell.right - cell.x;
      const fits = width >= NARROWEST && width <= WIDEST;
      if (fits && width >= NARROWEST_BOX && isPaleBox(cell, look)) {
        close();
        places.push({ kind: "check", box: cell, cells: 0 });
        continue;
      }
      const usual = run.length ? (run.at(-1)!.right - run[0]!.x) / run.length : width;
      if (!fits || !isTinted(cell, look)) { close(); continue; }
      if (Math.abs(width - usual) > usual * 0.2) close();
      run.push(cell);
    }
    close();
    return places;
  });
  const area = ({ box }: TintedPlace) => (box.right - box.x) * (box.bottom - box.y);
  const kept: TintedPlace[] = [];
  for (const place of found.sort((p, q) => area(q) - area(p))) {
    if (!kept.some(({ box }) => box.x < place.box.right && box.right > place.box.x && box.y < place.box.bottom && box.bottom > place.box.y)) kept.push(place);
  }
  return kept;
}
