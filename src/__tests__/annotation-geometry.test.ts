import { describe, expect, it } from "vitest";
import {
  annotationAt,
  boundsOf,
  handleAt,
  handlePosition,
  handlesFor,
  highlightAt,
  outlineOf,
  resizer,
  selectionBox,
  setOutline,
  shiftInside,
  shiftWithinReach,
  vertexAt,
  type PageView,
  type ResizeHandle,
} from "../annotation-geometry";
import type { Annotation, HighlightAnnotation, RedactAnnotation, SignatureAnnotation, TextAnnotation } from "../models";

const W = 600, H = 800;

function page(rotation = 0, scale = 1): PageView & { toPdf(x: number, y: number): [number, number] } {
  const to: Record<number, (x: number, y: number) => [number, number]> = {
    0: (x, y) => [x, H - y], 90: (x, y) => [y, x], 180: (x, y) => [W - x, y], 270: (x, y) => [H - y, W - x],
  };
  const back: Record<number, (x: number, y: number) => [number, number]> = {
    0: (x, y) => [x, H - y], 90: (x, y) => [y, x], 180: (x, y) => [W - x, y], 270: (x, y) => [W - y, H - x],
  };
  return {
    scale, rotation, textLineCount: () => 2,
    toCanvas: (x, y) => { const [a, b] = to[rotation](x, y); return [a * scale, b * scale]; },
    toPdf: (x, y) => back[rotation](x / scale, y / scale),
  };
}

const color = { r: 0, g: 0, b: 0 };
const rect = (x: number, y: number, width: number, height: number): Annotation =>
  ({ kind: "rect", page: 1, x, y, width, height, color, strokeWidth: 1 });
const signature = (): SignatureAnnotation =>
  ({ kind: "signature", page: 1, x: 100, y: 100, width: 100, height: 50, imageData: "" }) as SignatureAnnotation;
const cross = (size: number): Annotation =>
  ({ kind: "stamp", page: 1, x: 100, y: 100, width: size, height: size, mark: "cross", color });
const text = (): TextAnnotation => ({
  kind: "text", page: 1, x: 100, y: 500, width: 80, content: "a", color, fontSize: 10,
  bold: false, italic: false, underline: false, alignment: "left",
}) as TextAnnotation;
const note = (folded: boolean): Annotation =>
  ({ kind: "note", page: 1, x: 100, y: 200, width: 170, height: 110, content: "", color, folded });
const highlight = (): HighlightAnnotation => ({
  kind: "highlight", page: 1, x: 0, y: 0, width: 300, height: 300, color, opacity: 0.4,
  rects: [{ x: 10, y: 700, width: 50, height: 10 }, { x: 10, y: 600, width: 50, height: 10 }],
}) as HighlightAnnotation;

const drag = (ann: Annotation, handle: ResizeHandle, dx: number, dy: number, view: ReturnType<typeof page>): void => {
  const at = handlePosition(boundsOf(ann, view), handle);
  resizer(ann, handle, view.rotation)(...view.toPdf(at.x + dx, at.y + dy));
};

describe("sticky notes", () => {
  it("take only the place of their bar when folded", () => {
    expect(boundsOf(note(false), page())).toEqual({ left: 100, top: 490, right: 270, bottom: 600 });
    expect(boundsOf(note(true), page())).toEqual({ left: 100, top: 490, right: 270, bottom: 512 });
    expect(annotationAt([note(true)], 150, 560, page())).toBeNull();
  });

  it("grow from any point of an edge, and only sideways when folded", () => {
    expect(handleAt(note(false), 150, 602, page())).toBe("s");
    expect(handleAt(note(false), 272, 530, page())).toBe("e");
    expect(handleAt(note(false), 180, 550, page())).toBeNull();
    expect(handleAt(note(true), 272, 500, page())).toBe("e");
    expect(handleAt(note(true), 150, 513, page())).toBeNull();
  });

  it("stay large enough to write in", () => {
    const ann = note(false);
    drag(ann, "se", -400, -400, page());
    expect(ann).toMatchObject({ width: 80, height: 50 });
  });
});

describe("bounds and hits", () => {
  it("measures boxes and text on the page as it is shown", () => {
    expect(boundsOf(rect(10, 20, 30, 40), page(0, 2))).toEqual({ left: 20, top: 1480, right: 80, bottom: 1560 });
    expect(boundsOf(rect(10, 20, 30, 40), page(90))).toEqual({ left: 20, top: 10, right: 60, bottom: 40 });
    expect(boundsOf(text(), page())).toEqual({ left: 100, top: 288, right: 180, bottom: 326 });
    const turned = boundsOf(text(), page(90));
    expect(turned.right - turned.left).toBe(38);
    expect(turned.bottom - turned.top).toBe(80);
  });

  it("finds the topmost annotation, and highlights only on their own lines", () => {
    const below = rect(0, 0, 200, 200), above = rect(50, 50, 50, 50), mark = highlight();
    const all = [below, mark, above];
    expect(annotationAt(all, 60, H - 60, page())).toBe(above);
    expect(annotationAt(all, 10, H - 10, page())).toBe(below);
    expect(annotationAt(all, 20, H - 705, page())).toBeNull();
    expect(highlightAt(all, 20, H - 705, page())).toBe(mark);
    expect(highlightAt(all, 20, H - 650, page())).toBeNull();
  });
});

describe("resizing", () => {
  it.each([0, 90, 180, 270])("moves the dragged side and keeps the other one, page turned by %d", (rotation) => {
    const view = page(rotation);
    for (const handle of ["n", "e", "s", "w", "ne", "se", "sw", "nw"] as const) {
      const ann = rect(200, 200, 100, 100);
      const before = boundsOf(ann, view);
      drag(ann, handle, 20, 30, view);
      const after = boundsOf(ann, view);
      expect(after.left - before.left).toBeCloseTo(handle.includes("w") ? 20 : 0);
      expect(after.right - before.right).toBeCloseTo(handle.includes("e") ? 20 : 0);
      expect(after.top - before.top).toBeCloseTo(handle.includes("n") ? 30 : 0);
      expect(after.bottom - before.bottom).toBeCloseTo(handle.includes("s") ? 30 : 0);
    }
  });

  it.each([[0, ["e", "w"]], [90, ["n", "s"]], [180, ["e", "w"]], [270, ["n", "s"]]] as const)(
    "puts the handles of a text on the ends of its lines, page turned by %d", (rotation, handles) => {
      const view = page(rotation);
      expect(handlesFor(text(), rotation)).toEqual(handles);
      for (const handle of handles) {
        const ann = text();
        const out = { n: [0, -25], s: [0, 25], e: [25, 0], w: [-25, 0] }[handle];
        drag(ann, handle, out[0], out[1], view);
        expect(ann.width).toBeCloseTo(105);
        expect([75, 100]).toContain(Math.round(ann.x));
      }
    });

  it("keeps the shape of a signature and its opposite corner", () => {
    const ann = signature();
    drag(ann, "nw", -100, 0, page());
    expect(ann).toMatchObject({ x: 0, y: 100, width: 200, height: 100 });
    drag(ann, "sw", 100, 0, page());
    expect(ann.width / ann.height).toBeCloseTo(2);
    expect(ann.y + ann.height).toBeCloseTo(200);
  });

  it("does not shrink below the smallest size", () => {
    const ann = rect(100, 100, 50, 50);
    drag(ann, "se", -500, -500, page());
    expect(ann).toMatchObject({ x: 100, y: 140, width: 10, height: 10 });
  });

  it.each(["nw", "ne", "se", "sw"] as const)("shrinks a check or cross to 1 mm from its %s corner", (handle) => {
    const ann = cross(20);
    drag(ann, handle, handle.includes("w") ? 500 : -500, handle.includes("n") ? 500 : -500, page());
    expect(ann).toMatchObject({ width: expect.closeTo(72 / 25.4), height: expect.closeTo(72 / 25.4) });
  });

  it.each([0.5, 0.78, 1, 2])("leaves room to move a 1 mm mark between its handles at zoom %d", (scale) => {
    const ann = cross(72 / 25.4), view = page(0, scale), box = selectionBox(ann, view);
    const x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
    for (const [dx, dy] of [[0, 0], [-2, -2], [2, -2], [2, 2], [-2, 2]]) {
      expect(handleAt(ann, x + dx, y + dy, view)).toBeNull();
      expect(annotationAt([ann], x + dx, y + dy, view)).toBe(ann);
    }
    for (const handle of ["nw", "ne", "se", "sw"] as const) {
      const at = handlePosition(box, handle);
      expect(handleAt(ann, at.x, at.y, view)).toBe(handle);
    }
  });

  it("offers a handle only where one is drawn", () => {
    const ann = rect(100, 100, 50, 50), box = selectionBox(ann, page());
    expect(handleAt(ann, box.right, box.bottom, page())).toBe("se");
    expect(handleAt(signature(), 150, H - 155, page())).toBeNull();
    expect(handlesFor(highlight(), 0)).toEqual([]);
  });
});

describe("outlines", () => {
  it("keeps the points of a marked area and finds its corners", () => {
    const ann = { kind: "redact", shape: "poly", page: 1, x: 0, y: 0, width: 1, height: 1 } as RedactAnnotation;
    setOutline(ann, [[10, 10], [110, 10], [60, 210]]);
    expect(ann).toMatchObject({ x: 10, y: 10, width: 100, height: 200 });
    expect(outlineOf(ann)).toEqual([[10, 10], [110, 10], [60, 210]]);
    expect(vertexAt(ann, 62, H - 208, page())).toBe(2);
    expect(vertexAt(ann, 300, 300, page())).toBeNull();
    expect(vertexAt(rect(0, 0, 10, 10), 0, H, page())).toBeNull();
    expect(handlesFor(ann, 0)).toEqual([]);
  });
});

describe("staying on the page", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

  it("moves a new annotation fully inside", () => {
    expect(shiftInside(box(-20, 790, 30, 830), W, H)).toEqual([20, -30]);
    expect(shiftInside(box(10, 10, 700, 20), W, H)).toEqual([-10, 0]);
    expect(shiftInside(box(-20, 0, 30, 10), 0, 0)).toEqual([0, 0]);
  });

  it("keeps a dragged annotation within reach", () => {
    expect(shiftWithinReach(box(-100, 795, -10, 900), W, H)).toEqual([34, -19]);
    expect(shiftWithinReach(box(-50, 100, 50, 200), W, H)).toEqual([0, 0]);
  });
});
