import { describe, expect, it } from "vitest";
import { selectionBox } from "../annotation-geometry";
import { handlePosition } from "../annotations/box";
import type { ResizeHandle } from "../annotations/kind";
import { kindOf } from "../annotations/kinds";
import {
  defaultToolState,
  type ActiveToolState,
  type Annotation,
  type InkAnnotation,
  type NoteAnnotation,
  type RedactAnnotation,
  type SignatureAnnotation,
  type TextAnnotation,
} from "../models";
import { turnedPage } from "./turned-page";

const blue = { r: 1, g: 2, b: 200 };
const pale = { r: 240, g: 230, b: 220 };
const box = { page: 1, x: 100, y: 200, width: 120, height: 60 };

const ink = (): InkAnnotation => ({
  kind: "ink", ...box, points: [[0, 0], [0.5, 1], [1, 0]], color: blue, strokeWidth: 3, fillColor: pale, opacity: 0.5, brush: "marker",
});
const arrow = (): InkAnnotation => {
  const { brush: _brush, ...line } = ink();
  return { ...line, arrow: true, look: "cartoon" };
};
const note = (): NoteAnnotation => ({
  kind: "note", ...box, content: "Call Bob", color: pale, textColor: blue, fontSize: 12, bold: true, italic: false,
  underline: true, strikethrough: false, fontFamily: "times", fontName: "Georgia",
});
const text = (): TextAnnotation => ({
  kind: "text", page: 1, x: 100, y: 200, width: 120, content: "Hello", color: blue, fontSize: 10, bold: true, italic: false,
  underline: true, strikethrough: true, alignment: "center", fontFamily: "times", fontName: "Georgia", backgroundColor: pale,
});
const signature = (): SignatureAnnotation => ({
  kind: "signature", ...box, imageData: "", vector: { w: 50, h: 20, segs: [] }, color: blue,
});
const poly = (): RedactAnnotation => ({ kind: "redact", ...box, shape: "poly", points: [[0, 1], [1, 1], [1, 0], [0, 0]] });

const samples: Record<Annotation["kind"], () => Annotation> = {
  rect: () => ({ kind: "rect", ...box, color: blue, strokeWidth: 3, fillColor: pale, opacity: 0.5, look: "sketch" }),
  circle: () => ({ kind: "circle", ...box, color: blue, strokeWidth: 0, fillColor: null, opacity: 1, look: "dashed" }),
  ink,
  highlight: () => ({ kind: "highlight", ...box, rects: [{ x: 100, y: 200, width: 120, height: 60 }], color: blue, opacity: 0.4, style: "underline" }),
  note,
  text,
  signature,
  image: () => ({ kind: "image", ...box, imageData: "" }),
  stamp: () => ({ kind: "stamp", ...box, mark: "check", color: blue }),
  redact: () => ({ kind: "redact", ...box }),
};

const kinds = Object.keys(samples) as Annotation["kind"][];
const rotations = [0, 90, 180, 270] as const;
const everyTurn = kinds.flatMap((kind) => rotations.map((rotation) => [kind, rotation] as const));

const ALL: ResizeHandle[] = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
const CORNERS: ResizeHandle[] = ["ne", "se", "sw", "nw"];
const upright: Record<Annotation["kind"], ResizeHandle[]> = {
  rect: ALL, circle: ALL, ink: ALL, note: ALL, redact: ALL,
  signature: CORNERS, image: CORNERS, stamp: CORNERS, text: ["e", "w"], highlight: [],
};

describe("where each kind is on the page", () => {
  const boxes = {
    0: { left: 100, top: 540, right: 220, bottom: 600 },
    90: { left: 200, top: 100, right: 260, bottom: 220 },
    180: { left: 380, top: 200, right: 500, bottom: 260 },
    270: { left: 540, top: 380, right: 600, bottom: 500 },
  };
  const lines = {
    0: { left: 100, top: 588, right: 220, bottom: 626 },
    90: { left: 174, top: 100, right: 212, bottom: 220 },
    180: { left: 380, top: 174, right: 500, bottom: 212 },
    270: { left: 588, top: 380, right: 626, bottom: 500 },
  };

  it.each(everyTurn)("finds the edges of %s, page turned by %d", (kind, rotation) => {
    const ann = samples[kind]();
    expect(kindOf(ann).bounds(ann, turnedPage(rotation))).toEqual((kind === "text" ? lines : boxes)[rotation]);
  });

  it.each(everyTurn)("is under the pointer a little outside of %s too, page turned by %d", (kind, rotation) => {
    const ann = samples[kind](), view = turnedPage(rotation), { isUnder, bounds } = kindOf(ann);
    const b = bounds(ann, view), reach = kind === "highlight" ? 3 : 5;
    const middle = (b.top + b.bottom) / 2;
    expect(isUnder(ann, (b.left + b.right) / 2, middle, view)).toBe(true);
    expect(isUnder(ann, b.left - reach, middle, view)).toBe(true);
    expect(isUnder(ann, b.left - reach - 1, middle, view)).toBe(false);
    expect(isUnder(ann, b.right + reach + 1, middle, view)).toBe(false);
  });
});

describe("the handles of each kind", () => {
  it.each(everyTurn)("are where %s shows them, page turned by %d", (kind, rotation) => {
    const ann = samples[kind](), view = turnedPage(rotation), { handles, handleAt } = kindOf(ann);
    const sideways = rotation === 90 || rotation === 270;
    const expected = kind === "text" && sideways ? ["n", "s"] : upright[kind];
    const shown = handles(ann, rotation);
    expect([...shown].sort()).toEqual([...expected].sort());
    for (const handle of shown) {
      const at = handlePosition(selectionBox(ann, view), handle);
      expect(handleAt(ann, at.x, at.y, view)).toBe(handle);
    }
  });

  it.each(everyTurn)("pull one side of %s and leave the other one, page turned by %d", (kind, rotation) => {
    const view = turnedPage(rotation);
    for (const handle of kindOf(samples[kind]()).handles(samples[kind](), rotation)) {
      const ann = samples[kind](), { bounds, resizer } = kindOf(ann);
      const before = bounds(ann, view), at = handlePosition(before, handle);
      const dx = handle.includes("e") ? 20 : handle.includes("w") ? -20 : 0;
      const dy = handle.includes("s") ? 20 : handle.includes("n") ? -20 : 0;
      resizer(ann, handle, rotation)(...view.toPdf(at.x + dx, at.y + dy));
      const after = bounds(ann, view);
      if (!handle.includes("w")) expect(after.left).toBeCloseTo(before.left);
      if (!handle.includes("e")) expect(after.right).toBeCloseTo(before.right);
      if (!handle.includes("n")) expect(after.top).toBeCloseTo(before.top);
      if (!handle.includes("s")) expect(after.bottom).toBeCloseTo(before.bottom);
      const wider = after.right - after.left - (before.right - before.left);
      const taller = after.bottom - after.top - (before.bottom - before.top);
      if (dx) expect(wider).toBeGreaterThan(19.99);
      if (dy) expect(taller).toBeGreaterThan(19.99);
      if (upright[kind] === CORNERS) expect((after.right - after.left) / (after.bottom - after.top)).toBeCloseTo((before.right - before.left) / (before.bottom - before.top));
    }
  });

  it("leave a folded note its two ends, and a marked outline its corners only", () => {
    const folded: NoteAnnotation = { ...note(), folded: true };
    expect([...kindOf(folded).handles(folded, 0)].sort()).toEqual(["e", "w"]);
    expect([...kindOf(folded).handles(folded, 90)].sort()).toEqual(["n", "s"]);
    expect(kindOf(poly()).handles(poly(), 0)).toEqual([]);
    expect(kindOf(poly()).handleAt(poly(), 95, 605, turnedPage())).toBeNull();
    expect(kindOf(poly()).points(poly())).toEqual([[100, 260], [220, 260], [220, 200], [100, 200]]);
    for (const kind of kinds) expect(kindOf(samples[kind]()).points(samples[kind]())).toEqual([]);
  });

  it("show a frame around every kind but the note, which lifts from the page", () => {
    for (const kind of kinds) {
      const { frame } = kindOf(samples[kind]());
      if (kind === "note") expect(frame).toBeNull();
      else expect(frame).toEqual(kind === "highlight" ? { pad: 2, color: "#4f46e5", dash: [] } : { pad: 5, color: "#E53935", dash: [5, 3] });
    }
  });
});

describe("the options of each kind", () => {
  const chosen: ActiveToolState = {
    ...defaultToolState(),
    color: { r: 9, g: 9, b: 1 }, fontSize: 20, italic: true, alignment: "right", fontFamily: "courier", textBackground: { r: 9, g: 9, b: 2 },
    shapeColor: { r: 9, g: 9, b: 3 }, fillColor: { r: 9, g: 9, b: 4 }, strokeWidth: 7, opacity: 0.3, brush: "airbrush", look: "quill",
    highlightColor: { r: 9, g: 9, b: 5 }, highlightOpacity: 0.9, highlightStyle: "strikeout",
    noteColor: { r: 9, g: 9, b: 6 }, noteText: { ...defaultToolState().noteText, fontSize: 18, italic: true },
    stampColor: { r: 9, g: 9, b: 7 }, signatureColor: { r: 9, g: 9, b: 8 },
  };
  const styled: [string, () => Annotation][] = [
    ...kinds.filter((kind) => kind !== "image" && kind !== "redact").map((kind): [string, () => Annotation] => [kind, samples[kind]]),
    ["arrow", arrow],
  ];

  it.each(styled)("come back the same from the bar for %s", (_name, make) => {
    const ann = make(), style = kindOf(ann).style!;
    style.write(ann, { ...chosen, ...style.read(ann) }, {});
    expect(ann).toEqual(make());
  });

  it.each(styled)("change with the bar for %s", (_name, make) => {
    const ann = make(), style = kindOf(ann).style!;
    style.write(ann, chosen, {});
    const now = style.read(ann);
    expect(Object.keys(now).length).toBeGreaterThan(0);
    expect(chosen).toMatchObject(now);
    expect(now).not.toEqual(style.read(make()));
  });

  it("open the right part of the bar", () => {
    const part = (ann: Annotation) => [kindOf(ann).style?.panel(ann) ?? null, kindOf(ann).style?.shape?.(ann) ?? null];
    expect(Object.fromEntries(kinds.map((kind) => [kind, part(samples[kind]())]))).toEqual({
      rect: ["shape", "rect"], circle: ["shape", "circle"], ink: ["shape", "ink"], highlight: ["highlight", null], note: ["note", null],
      text: ["text", null], signature: ["signature", null], image: [null, null], stamp: ["stamp", null], redact: [null, null],
    });
    expect(part(arrow())).toEqual(["shape", "arrow"]);
  });

  it("are missing for a scanned signature, and the same ink again is not a change", () => {
    const { vector: _vector, ...scanned } = signature();
    expect(kindOf(scanned).style!.panel(scanned)).toBeNull();
    const drawn = signature(), style = kindOf(drawn).style!;
    expect(style.alreadyHas!(drawn, { ...chosen, signatureColor: { ...blue } })).toBe(true);
    expect(style.alreadyHas!(drawn, chosen)).toBe(false);
  });

  it("keep a pencil stroke visible, and take the default values out of the annotation", () => {
    const line = ink(), frame = samples.rect();
    kindOf(line).style!.write(line, { ...chosen, strokeWidth: 0, brush: "pen" }, {});
    kindOf(frame).style!.write(frame, { ...chosen, strokeWidth: 0, look: "clean" }, {});
    expect(line).toMatchObject({ strokeWidth: 1 });
    expect(line).not.toHaveProperty("brush");
    expect(frame).toMatchObject({ strokeWidth: 0 });
    expect(frame).not.toHaveProperty("look");
  });

  it("measure a covering text again, and leave the width of a text box", () => {
    const measure = { fitTextWidth: () => 42 };
    const plain = text(), cover: TextAnnotation = { ...text(), cover: { x: 0, y: 0, width: 1, height: 1, color: pale } };
    for (const ann of [plain, cover]) kindOf(ann).style!.write(ann, chosen, measure);
    expect(plain.width).toBe(120);
    expect(cover.width).toBe(42);
  });
});

describe("copying each kind", () => {
  it("takes the mark, the words of a highlight, or nothing", () => {
    const copies = (ann: Annotation) => kindOf(ann).copies(ann);
    for (const kind of kinds) expect(copies(samples[kind]())).toBe(kind === "highlight" ? "words" : kind === "redact" ? null : "mark");
    expect(copies({ ...text(), cover: { x: 0, y: 0, width: 1, height: 1, color: pale } })).toBeNull();
  });
});
