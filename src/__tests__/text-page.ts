import { OPS, type PDFPageProxy } from "pdfjs-dist";

const SIZE = 12;
const WIDTH = 500;

export interface TextAt { str: string; x: number; y: number; drawn?: readonly string[] }

export function textPage(lines: readonly TextAt[]) {
  const operations = lines.flatMap(({ str, x, y, drawn = [...str] }) => [
    [OPS.beginText, null],
    [OPS.setFont, ["F1", SIZE]],
    [OPS.moveText, [x, y]],
    [OPS.showText, [drawn.map((unicode) => ({ unicode, width: WIDTH, isSpace: unicode === " ", vmetric: null }))]],
    [OPS.endText, null],
  ] as const);
  const items = lines.map(({ str, x, y, drawn = [...str] }) => ({ str, transform: [SIZE, 0, 0, SIZE, x, y], width: (drawn.length * SIZE * WIDTH) / 1000, height: SIZE }));
  return {
    getTextContent: async () => ({ items }),
    getOperatorList: async () => ({ fnArray: operations.map(([fn]) => fn), argsArray: operations.map(([, args]) => args), lastChunk: true, separateAnnots: null }),
    commonObjs: { has: () => false } as unknown as PDFPageProxy["commonObjs"],
    cleanup: () => true,
  } as Pick<PDFPageProxy, "getOperatorList" | "commonObjs" | "cleanup"> & { getTextContent(): Promise<{ items: typeof items }> };
}
