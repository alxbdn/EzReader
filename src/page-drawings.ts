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

type Matrix = readonly [number, number, number, number, number, number];

const NO_ANNOTATIONS = 0;

const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix =>
  [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f];

function boxOf([a, b, c, d, e, f]: Matrix, [x0, y0, x1, y1]: ArrayLike<number> & Iterable<number>): Box {
  const xs = [a * x0! + c * y0!, a * x1! + c * y0!, a * x0! + c * y1!, a * x1! + c * y1!].map((x) => x + e);
  const ys = [b * x0! + d * y0!, b * x1! + d * y0!, b * x0! + d * y1!, b * x1! + d * y1!].map((y) => y + f);
  return { x: Math.min(...xs), y: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export async function drawingsOn(page: PDFPageProxy, transform: readonly number[]): Promise<Drawing[]> {
  const [{ OPS }, { fnArray, argsArray }] = await Promise.all([import("pdfjs-dist"), page.getOperatorList({ annotationMode: NO_ANNOTATIONS })]);
  const pictures = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject]);
  const drawings: Drawing[] = [];
  const saved: Matrix[] = [];
  let matrix = transform as unknown as Matrix;
  const add = (corners: ArrayLike<number> & Iterable<number>, picture: boolean) => {
    const box = boxOf(matrix, corners);
    if (Number.isFinite(box.x + box.y + box.right + box.bottom)) drawings.push({ ...box, picture });
  };
  fnArray.forEach((operation, i) => {
    const args = argsArray[i];
    if (operation === OPS.save) saved.push(matrix);
    else if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) matrix = saved.pop() ?? matrix;
    else if (operation === OPS.transform) matrix = times(matrix, args as Matrix);
    else if (operation === OPS.paintFormXObjectBegin) {
      saved.push(matrix);
      if (args?.[0]) matrix = times(matrix, args[0] as Matrix);
    } else if (operation === OPS.constructPath) {
      if (args?.[2] && args[0] !== OPS.endPath) add(args[2] as Float32Array, false);
    } else if (pictures.has(operation)) add([0, 0, 1, 1], true);
  });
  return drawings;
}
