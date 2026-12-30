import type { Box, Drawing } from "./page-drawings";
import { type Line, lineText } from "./reading-order";
import { bodySize } from "./text-layout";

type Kind = "figure" | "table";
type Side = "below" | "above";
interface Caption extends Box { kind: Kind; lines: Line[] }
interface Zone extends Box { count: number; picture: boolean }

const NUMBER = "(?:[A-Z]{0,2}\\.?\\d{1,3}(?:[.-]\\d{1,3})*[a-z]?|[IVXL]{1,6})";
const LABELS: readonly [Kind, RegExp][] = [
  ["figure", new RegExp(`^e?(?:fig(?:ure|ura|uur)?|abb(?:ildung)?|afb(?:eelding)?)\\.?\\s*${NUMBER}(?![\\p{L}\\d])`, "iu")],
  ["table", new RegExp(`^e?(?:table(?:au)?|tab(?:la|elle|ella|ela|el)?)\\.?\\s*${NUMBER}(?![\\p{L}\\d])`, "iu")],
];
const AFTER_LABEL = /^\s*(?:[.:|–—-]|$|\p{Lu})/u;

const SMALL = 0.93;
const FULL_LINE = 40;
const PROSE_LETTERS = 0.55;
const CELL = 1.4;
const MIN_DRAWINGS = 5;
const MIN_ZONE = 4;
const CAPTION_REACH = 5;
const LABEL_ABOVE = 2.5;
const LABEL_BESIDE = 8;
const PAGE_SIZED = 0.85;
const RULE_HEIGHT = 2;
const TABLE_ROWS = 0.4;
const TIGHT = 1.25;
const PARAGRAPH_WIDTH = 0.4;

const boxOf = (line: Line): Box => ({ x: line.x, y: line.y - line.size * 0.8, right: line.right, bottom: line.y + line.size * 0.2 });
const across = (a: Box, b: Box): number => Math.max(0, a.x - b.right, b.x - a.right);
const down = (a: Box, b: Box): number => Math.max(0, a.y - b.bottom, b.y - a.bottom);
const aligned = (a: Box, b: Box): boolean => across(a, b) === 0 || down(a, b) === 0;
const inside = (line: Line, box: Box, slack: number): boolean => {
  const { x, y, right, bottom } = boxOf(line);
  const [cx, cy] = [(x + right) / 2, (y + bottom) / 2];
  return cx >= box.x - slack && cx <= box.right + slack && cy >= box.y - slack && cy <= box.bottom + slack;
};
const around = (boxes: readonly Box[]): Box => ({
  x: Math.min(...boxes.map((b) => b.x)), y: Math.min(...boxes.map((b) => b.y)),
  right: Math.max(...boxes.map((b) => b.right)), bottom: Math.max(...boxes.map((b) => b.bottom)),
});
const letterShare = (text: string): number => (text.match(/\p{L}/gu)?.length ?? 0) / Math.max(1, text.replace(/\s/g, "").length);

function kindOf(line: Line): Kind | null {
  const text = lineText(line);
  for (const [kind, label] of LABELS) {
    const found = label.exec(text);
    if (found && AFTER_LABEL.test(text.slice(found[0].length))) return kind;
  }
  return null;
}

export function hasCaption(rows: readonly Line[][]): boolean {
  return rows.some((row) => row.some((line) => kindOf(line) !== null));
}

function blocksOf(lines: readonly Line[]): Line[][] {
  const blocks: Line[][] = [];
  for (const line of lines) {
    const block = blocks.find((b) => {
      const last = b[b.length - 1]!;
      const step = line.y - last.y;
      return Math.abs(last.size - line.size) < 0.3 && Math.abs(last.x - line.x) < line.size * 2.5 && step > 0 && step < line.size * 1.7;
    });
    if (block) block.push(line);
    else blocks.push([line]);
  }
  return blocks;
}

function captionsIn(lines: readonly Line[]): Caption[] {
  return blocksOf(lines).flatMap((block) => {
    const starts = block.flatMap((line, i) => (kindOf(line) ? [i] : []));
    return starts.map((from, n) => {
      const own = block.slice(from, starts[n + 1]);
      return { kind: kindOf(own[0]!)!, lines: own, ...around(own.map(boxOf)) };
    });
  });
}

function zonesOf(drawings: readonly Drawing[], body: number): Zone[] {
  const cell = body * CELL;
  const owner = new Map<string, number>();
  const parent: number[] = [];
  const root = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  drawings.forEach((box, i) => {
    parent.push(i);
    for (let column = Math.floor(box.x / cell); column <= Math.floor(box.right / cell) + 1; column++) {
      for (let row = Math.floor(box.y / cell); row <= Math.floor(box.bottom / cell) + 1; row++) {
        const key = `${column},${row}`;
        const other = owner.get(key);
        if (other === undefined) owner.set(key, i);
        else parent[root(other)] = root(i);
      }
    }
  });
  const zones = new Map<number, Zone>();
  drawings.forEach((box, i) => {
    const zone = zones.get(root(i));
    if (zone) Object.assign(zone, around([zone, box]), { count: zone.count + 1, picture: zone.picture || box.picture });
    else zones.set(root(i), { ...box, count: 1 });
  });
  return [...zones.values()].filter((zone) => {
    const large = Math.min(zone.right - zone.x, zone.bottom - zone.y) >= body * MIN_ZONE;
    return large && (zone.picture || zone.count >= MIN_DRAWINGS);
  });
}

function zonesByCaption(captions: readonly Caption[], zones: readonly Zone[], body: number): Map<Caption, Box[]> {
  const groups = new Map<Caption, Box[]>(captions.map((caption) => [caption, []]));
  const free = new Set(zones);
  for (;;) {
    let best: { caption: Caption; zone: Zone; reach: number } | null = null;
    for (const [caption, group] of groups) {
      for (const zone of free) {
        for (const box of [caption, ...group]) {
          const reach = across(box, zone) + down(box, zone);
          if (aligned(box, zone) && reach <= body * CAPTION_REACH && reach < (best?.reach ?? Infinity)) best = { caption, zone, reach };
        }
      }
    }
    if (!best) return groups;
    groups.get(best.caption)!.push(best.zone);
    free.delete(best.zone);
  }
}

function proseTest(lines: readonly Line[], body: number): (block: readonly Line[]) => boolean {
  const lengths = lines.filter((line) => line.size >= body * SMALL).map((line) => lineText(line).length).sort((a, b) => a - b);
  const full = Math.min(FULL_LINE, (lengths[lengths.length >> 1] ?? FULL_LINE) * 0.75);
  return (block) => {
    const texts = block.map(lineText);
    const measured = texts.length > 1 ? texts.slice(0, -1) : texts;
    return measured.reduce((n, text) => n + text.length, 0) / measured.length >= full && letterShare(texts.join("")) >= PROSE_LETTERS;
  };
}

function labelsOf(caption: Caption, zones: readonly Box[], blocks: readonly Line[][], body: number, isProse: (block: readonly Line[]) => boolean): Line[] {
  const labels: Line[] = [];
  const reached = [...zones];
  const area = around(zones);
  const captionBelow = caption.y + caption.bottom > area.y + area.bottom;
  const isPastCaption = (box: Box) => (captionBelow ? box.y > caption.bottom : box.bottom < caption.y);
  let left = blocks.filter((block) => {
    const isBody = block[0]!.size >= body * SMALL && isProse(block);
    if (isBody || !block.some((line) => zones.some((zone) => inside(line, zone, 0)))) return true;
    labels.push(...block);
    return false;
  }).filter((block) => block[0]!.size < body * SMALL && !isProse(block));
  for (;;) {
    const near = left.filter((block) => {
      const box = around(block.map(boxOf));
      return !isPastCaption(box) && reached.some((zone) => (across(box, zone) === 0 && down(box, zone) <= body * LABEL_ABOVE) || (down(box, zone) === 0 && across(box, zone) <= body * LABEL_BESIDE));
    });
    if (near.length === 0) return labels;
    labels.push(...near.flat());
    reached.push(...near.map((block) => around(block.map(boxOf))));
    left = left.filter((block) => !near.includes(block));
  }
}

function ruleLevels(drawings: readonly Drawing[], body: number): Box[] {
  const rules = drawings.filter((d) => d.bottom - d.y <= RULE_HEIGHT && d.right - d.x >= body).sort((a, b) => a.y - b.y || a.x - b.x);
  const levels: Box[] = [];
  for (const rule of rules) {
    const level = levels.find((l) => Math.abs(l.y - rule.y) <= RULE_HEIGHT && across(l, rule) <= body);
    if (level) Object.assign(level, around([level, rule]));
    else levels.push({ x: rule.x, y: rule.y, right: rule.right, bottom: rule.bottom });
  }
  return levels;
}

function ruledArea(caption: Caption, side: Side, levels: readonly Box[], captions: readonly Caption[], bodyText: readonly Box[], body: number): Box | null {
  const near = levels.filter((l) => across(l, caption) === 0 && down(l, caption) <= body * CAPTION_REACH);
  const edge = side === "below" ? near.find((l) => l.y >= caption.bottom - body) : near.filter((l) => l.y <= caption.y + body / 2).pop();
  if (!edge) return null;
  const isBeyond = (y: number, from: number) => (side === "below" ? y > from : y < from);
  const paragraphs = bodyText.filter((box) => Math.abs(box.x - edge.x) <= body * 2 && box.right - box.x >= (edge.right - edge.x) * PARAGRAPH_WIDTH);
  const stops = [...captions.filter((c) => c !== caption), ...paragraphs].filter((box) => isBeyond(box.y, edge.y) && across(box, edge) === 0);
  const ends = levels.filter((l) => isBeyond(l.y, edge.y) && Math.abs(l.x - edge.x) <= body * 2 && Math.abs(l.right - edge.right) <= body * 2
    && !stops.some((stop) => isBeyond(l.y, stop.y)));
  const end = side === "below" ? ends[ends.length - 1] : ends[0];
  return end ? around([edge, end]) : null;
}

function ruledAreas(captions: readonly Caption[], levels: readonly Box[], bodyText: readonly Box[], body: number): Map<Caption, Box> {
  const tables = captions.filter((caption) => caption.kind === "table");
  const on = (side: Side) => tables.flatMap((caption): [Caption, Box][] => {
    const area = ruledArea(caption, side, levels, captions, bodyText, body);
    return area ? [[caption, area]] : [];
  });
  const [below, above] = [on("below"), on("above")];
  const [usual, other] = above.length > below.length ? [above, below] : [below, above];
  const areas = new Map(usual);
  for (const [caption, area] of other) {
    if (!areas.has(caption) && ![...areas.values()].some((used) => across(used, area) === 0 && down(used, area) === 0)) areas.set(caption, area);
  }
  return areas;
}

function tableLines(rows: readonly Line[][], separators: readonly Box[]): Line[] {
  const steps = rows.slice(1).map((row, i) => row[0]!.y - rows[i]![0]!.y);
  const size = Math.max(...rows.flat().map((line) => line.size));
  const tight = Math.max(size, Math.min(...steps)) * TIGHT;
  const spaced = steps.filter((step) => step > tight).length >= steps.length * 0.25;
  const entries: Line[][][] = [];
  rows.forEach((row, i) => {
    const entry = entries[entries.length - 1];
    const before = rows[i - 1];
    const goesOn = () => {
      if (!entry || !before || steps[i - 1]! > tight) return false;
      if (separators.some((s) => s.y > before[0]!.y && s.y < row[0]!.y && across(s, boxOf(row[0]!)) === 0)) return false;
      const words = row.filter((line) => /^\(/.test(lineText(line)) || letterShare(lineText(line)) >= PROSE_LETTERS);
      if (words.length * 2 <= row.length) return false;
      const startsLow = /^[\p{Ll}(]/u.test(lineText(row[0]!)) || across(boxOf(row[0]!), around(entry[0]!.map(boxOf))) > 0;
      return spaced || (startsLow && row.length < entry.length && words.length === row.length);
    };
    if (!goesOn()) {
      entries.push(row.map((line) => [line]));
      return;
    }
    for (const line of row) {
      const cell = entry!.find((c) => across(around(c.map(boxOf)), boxOf(line)) === 0);
      if (cell) cell.push(line);
      else entry!.push([line]);
    }
  });
  return entries.map((cells) => {
    cells.sort((a, b) => a[0]!.x - b[0]!.x);
    const lines = cells.flat();
    return {
      runs: lines.flatMap((line) => line.runs), cells, y: Math.min(...lines.map((line) => line.y)),
      size: Math.max(...lines.map((line) => line.size)), x: Math.min(...lines.map((line) => line.x)), right: Math.max(...lines.map((line) => line.right)),
    };
  });
}

function withTable(rows: readonly Line[][], area: Box, taken: ReadonlySet<Line>, drawings: readonly Drawing[], body: number): Line[][] {
  const isCell = (line: Line) => !taken.has(line) && !line.cells && inside(line, area, body / 2);
  const own = rows.map((row) => row.filter(isCell)).filter((row) => row.length > 0);
  if (own.length < 2 || own.filter((row) => row.length > 1).length < own.length * TABLE_ROWS) return [...rows];
  const separators = drawings.filter((d) => d.bottom - d.y <= RULE_HEIGHT && inside({ runs: [], size: 0, x: d.x, right: d.right, y: d.y }, area, body));
  const entries = tableLines(own, separators).map((line) => ({ ...line, x: Math.min(line.x, area.x), right: Math.max(line.right, area.right) }));
  const firsts = new Map(entries.map((entry) => [own.find((row) => row.some((line) => entry.cells![0]!.includes(line) || entry.cells!.some((c) => c.includes(line))))![0]!, entry]));
  return rows.map((row) => {
    const entry = row.map((line) => firsts.get(line)).find((found) => found !== undefined);
    const kept = row.filter((line) => !isCell(line));
    return entry ? [...kept, entry].sort((a, b) => a.x - b.x) : kept;
  }).filter((row) => row.length > 0);
}

export function withFigures(rows: readonly Line[][], drawings: readonly Drawing[], width: number, height: number): Line[][] {
  const lines = rows.flat();
  const captions = captionsIn(lines);
  if (captions.length === 0) return [...rows];
  const body = bodySize(lines.flatMap((line) => line.runs));
  const isProse = proseTest(lines, body);
  const drawn = drawings.filter((d) => d.right > 0 && d.bottom > 0 && d.x < width && d.y < height
    && (d.right - d.x < width * PAGE_SIZED || d.bottom - d.y < height * PAGE_SIZED));
  const taken = new Set(captions.flatMap((caption) => caption.lines));
  const blocks = blocksOf(lines.filter((line) => !taken.has(line)));
  const bodyText = blocks.filter((block) => block.length > 2 && block[0]!.size >= body * SMALL && isProse(block)).map((block) => around(block.map(boxOf)));
  const ruled = ruledAreas(captions, ruleLevels(drawn, body), bodyText, body);
  const groups = zonesByCaption(captions, zonesOf(drawn, body), body);
  let result = [...rows];
  const cells = new Set<Line>();
  for (const [caption, zones] of groups) {
    if (caption.kind !== "table") continue;
    const area = ruled.get(caption) ?? (zones.length > 0 ? around(zones) : null);
    if (!area) continue;
    result = withTable(result, area, taken, drawn, body);
    for (const line of lines) if (!taken.has(line) && inside(line, area, body / 2)) cells.add(line);
  }
  const free = blocks.map((block) => block.filter((line) => !cells.has(line))).filter((block) => block.length > 0);
  const labels = new Set([...groups].flatMap(([caption, zones]) => (caption.kind === "figure" && zones.length > 0 ? labelsOf(caption, zones, free, body, isProse) : [])));
  return result.map((row) => row.filter((line) => !labels.has(line))).filter((row) => row.length > 0);
}
