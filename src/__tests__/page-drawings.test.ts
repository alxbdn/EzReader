import { getDocument } from "pdfjs-dist";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Drawing, drawingsOn } from "../page-drawings";
import { SAFE_PDF } from "../pdf-options";

const FORM = "0 0 10 10 re f";
const CONTENT = [
  "q 1 0 0 1 100 100 cm 0 0 50 20 re S Q",
  "10 10 m 30 10 l S",
  "0 0 5 5 re W n",
  "/Form Do",
  "q 40 0 0 30 20 50 cm /Picture Do Q",
  "60 60 10 10 re f",
].join("\n");
const PDF = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Contents 4 0 R /Resources << /XObject << /Form 5 0 R /Picture 6 0 R >> >> >> endobj
4 0 obj << /Length ${CONTENT.length} >> stream
${CONTENT}
endstream endobj
5 0 obj << /Type /XObject /Subtype /Form /BBox [0 0 10 10] /Matrix [2 0 0 2 150 200] /Length ${FORM.length} >> stream
${FORM}
endstream endobj
6 0 obj << /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >> stream
AbCd
endstream endobj
trailer << /Root 1 0 R /Size 7 >>
%%EOF`;

describe("drawingsOn", () => {
  const task = getDocument({ ...SAFE_PDF, data: new TextEncoder().encode(PDF), verbosity: 0 });
  let drawings: Drawing[];

  beforeAll(async () => {
    const page = await (await task.promise).getPage(1);
    drawings = await drawingsOn(page, page.getViewport({ scale: 1 }).transform);
  });
  afterAll(() => task.destroy());

  const places = (picture: boolean) => drawings.filter((d) => d.picture === picture).map((d) => [d.x, d.y, d.right, d.bottom].map(Math.round));

  it("finds the shapes where the page shows them, without the clipping paths", () => {
    expect(places(false)).toEqual([[100, 180, 150, 200], [10, 290, 30, 290], [150, 80, 170, 100], [60, 230, 70, 240]]);
  });

  it("finds the pictures", () => {
    expect(places(true)).toEqual([[20, 220, 60, 250]]);
  });
});
