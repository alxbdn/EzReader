import type { PDFPageProxy } from "pdfjs-dist";

export interface Box {
  x: number;
  y: number;
  right: number;
  bottom: number;
}

export interface Drawing extends Box {
  picture: boolean;
}

export type Matrix = readonly [number, number, number, number, number, number];

export const NO_ANNOTATIONS = 0;

export const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix =>
  [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

export function boxOf([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>): Box {
  const xs = [a * x0! + c * y0!, a * x1! + c * y0!, a * x0! + c * y1!, a * x1! + c * y1!].map((x) => x + e);
  const ys = [b * x0! + d * y0!, b * x1! + d * y0!, b * x0! + d * y1!, b * x1! + d * y1!].map((y) => y + f);
  return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

interface PathArgs {
  painted: number;
  data: ArrayLike<number> | null;
  corners: ArrayLike<number> & Iterable<number>;
}

interface Visitor {
  path(matrix: Matrix, args: PathArgs): void;
  picture?(matrix: Matrix): void;
}

async function visitDrawings(page: PDFPageProxy, transform: readonly number[], visitor: Visitor): Promise<void> {
  const [{ OPS }, { fnArray, argsArray }] = await Promise.all([import("pdfjs-dist"), page.getOperatorList({ annotationMode: NO_ANNOTATIONS })]);
  const pictures = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  const saved: Matrix[] = [];
  let matrix = transform as unknown as Matrix;
  fnArray.forEach((operation, i) => {
    const args = argsArray[i];
    if (operation === OPS.save) saved.push(matrix);
    else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) matrix = saved.pop() ?? matrix;
    else if (operation === OPS.transform) matrix = times(matrix, args as Matrix);
    else if (operation === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
      if (args?.[0]) matrix = times(matrix, args[0] as Matrix);
    } else if (operation === OPS.constructPath) {
      if (args?.[2] && args[0] !== OPS.endPath) visitor.path(matrix, { painted: args[0], data: args[1]?.[0] ?? null, corners: args[2] });
    } else if (pictures.has(operation)) visitor.picture?.(matrix);
  });
}

export async function drawingsOn(page: PDFPageProxy, transform: readonly number[]): Promise<Drawing[]> {
  const drawings: Drawing[] = [];
  const add = (matrix: Matrix, corners: ArrayLike<number> & Iterable<number>, picture: boolean) => {
    const box = boxOf(matrix, corners);
    if (Number.isFinite(box.x + box.y + box.right + box.bottom)) drawings.push({ ...box, picture });
  };
  await visitDrawings(page, transform, {
    path: (matrix, { corners }) => add(matrix, corners, false),
    picture: (matrix) => add(matrix, [0, 0, 1, 1], true),
  });
  return drawings;
}

export interface Rules {
  across: Box[];
  down: Box[];
}

const MAX_RULES = 6000;
const HAIRLINE = 2.2;
const SHORTEST_ACROSS = 4;
const SHORTEST_DOWN = 2.3;
const MOVE = 0, LINE = 1, CURVE = 2, QUADRATIC = 3, CLOSE = 4;

function subpathsOf(data: ArrayLike<number>, matrix: Matrix): { points: [number, number][]; straight: boolean }[] {
  const [a, b, c, d, e, f] = matrix;
  const at = (x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];
  const subpaths: { points: [number, number][]; straight: boolean }[] = [];
  let current = { points: [] as [number, number][], straight: true };
  for (let i = 0; i < data.length;) {
    const step = data[i++]!;
    if (step === MOVE) {
      current = { points: [at(data[i++]!, data[i++]!)], straight: true };
      subpaths.push(current);
    } else if (step === LINE) current.points.push(at(data[i++]!, data[i++]!));
    else if (step === CURVE || step === QUADRATIC) {
      i += step === CURVE ? 6 : 4;
      current.straight = false;
    } else if (step === CLOSE) {
      if (current.points[0]) current.points.push(current.points[0]);
    } else break;
  }
  return subpaths;
}

export async function rulesOn(page: PDFPageProxy, transform: readonly number[]): Promise<Rules> {
  const { OPS } = await import("pdfjs-dist");
  const filledOnly = new Set<number>([OPS.fill, OPS.eoFill]);
  const across: Box[] = [], down: Box[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const box = { x: Math.min(x0, x1), y: Math.min(y0, y1), right: Math.max(x0, x1), bottom: Math.max(y0, y1) };
    const width = box.right - box.x, height = box.bottom - box.y;
    if (height <= HAIRLINE && width >= SHORTEST_ACROSS) across.push(box);
    else if (width <= HAIRLINE && height >= SHORTEST_DOWN && height > width) down.push(box);
  };
  await visitDrawings(page, transform, {
    path: (matrix, { painted, data }) => {
      if (!data || across.length + down.length > MAX_RULES) return;
      for (const { points, straight } of subpathsOf(data, matrix)) {
        if (!straight || points.length < 2) continue;
        if (filledOnly.has(painted)) {
          const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
          add(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys));
        } else {
          for (let i = 1; i < points.length; i++) add(...points[i - 1]!, ...points[i]!);
        }
      }
    },
  });
  return across.length + down.length > MAX_RULES ? { across: [], down: [] } : { across, down };
}
