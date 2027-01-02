import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageCanvas } from "../annotations/kind";
import { kindOf } from "../annotations/kinds";
import { noteScrollRoom } from "../annotations/note";
import type { Annotation, HighlightAnnotation, NoteAnnotation, TextAnnotation } from "../models";
import { STAMP_OUTLINES } from "../stamp-marks";
import { turnedPage } from "./turned-page";

const ink = { r: 1, g: 2, b: 3 }, paint = { r: 4, g: 5, b: 6 };
const INK = "rgb(1,2,3)", PAINT = "rgb(4,5,6)";
const box = { page: 1, x: 10, y: 20, width: 30, height: 40 };

type Call = [string, ...unknown[]];

function recorder() {
  const log: Call[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1, font: "", canvas: { width: 600, height: 800 } };
  const ctx = new Proxy(state, {
    get: (target, name: string) => {
      if (name in target) return target[name];
      if (name === "measureText") return (text: string) => ({ width: text.length * 5 });
      return (...args: unknown[]) => { log.push([name, ...args]); };
    },
    set: (target, name: string, value: unknown) => {
      target[name] = value;
      log.push([`${name}=`, value]);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

function draw(ann: Annotation, rotation = 0, scale = 2, more: Partial<PageCanvas> = {}): Call[] {
  const { ctx, log } = recorder();
  const page: PageCanvas = {
    ...turnedPage(rotation, scale), ctx, underText: null, redraw: () => {},
    notePaint: () => ({ open: 1, lifted: false, scroll: 0, hides: null, placeholder: "Title" }),
    ...more,
  };
  kindOf(ann).draw(ann, page);
  return log;
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("drawing shapes", () => {
  it("fills a frame, then draws its line", () => {
    expect(draw({ kind: "rect", ...box, color: ink, strokeWidth: 2, fillColor: paint, opacity: 0.5 })).toEqual([
      ["globalAlpha=", 0.5],
      ["fillStyle=", PAINT], ["fillRect", 20, 1480, 60, 80],
      ["strokeStyle=", INK], ["lineWidth=", 4], ["strokeRect", 20, 1480, 60, 80],
    ]);
  });

  it("draws no line of zero thickness", () => {
    expect(draw({ kind: "circle", ...box, color: ink, strokeWidth: 0, fillColor: paint })).toEqual([
      ["beginPath"], ["ellipse", 50, 1520, 30, 40, 0, 0, Math.PI * 2], ["fillStyle=", PAINT], ["fill"],
    ]);
  });

  it("turns a circle with the page", () => {
    expect(draw({ kind: "circle", ...box, color: ink, strokeWidth: 1 }, 90, 1)).toEqual([
      ["beginPath"], ["ellipse", 40, 25, 20, 15, 0, 0, Math.PI * 2], ["strokeStyle=", INK], ["lineWidth=", 1], ["stroke"],
    ]);
  });

  it("joins the points of a pen stroke", () => {
    expect(draw({ kind: "ink", ...box, points: [[0, 0], [1, 1]], color: ink, strokeWidth: 2 })).toEqual([
      ["save"], ["lineCap=", "round"], ["lineJoin=", "round"], ["lineWidth=", 4], ["strokeStyle=", INK],
      ["beginPath"], ["moveTo", 20, 1560], ["lineTo", 80, 1480], ["stroke"], ["restore"],
    ]);
  });

  it("fills a ribbon when the pressure of the pen changes", () => {
    const log = draw({ kind: "ink", ...box, points: [[0, 0], [0.5, 0.5], [1, 1]], color: ink, strokeWidth: 2, pressures: [0.2, 0.5, 0.9] });
    expect(log.slice(0, 3)).toEqual([["save"], ["fillStyle=", INK], ["beginPath"]]);
    expect(log.slice(-3)).toEqual([["closePath"], ["fill"], ["restore"]]);
    expect(log.some(([name]) => name === "stroke")).toBe(false);
  });

  const stubPath = () => {
    vi.stubGlobal("Path2D", class { moveTo() {} lineTo() {} closePath() {} });
  };

  it("places a computed drawing on the page", () => {
    stubPath();
    const log = draw({ kind: "rect", ...box, color: ink, strokeWidth: 2, look: "dashed" });
    expect(log.slice(0, 4)).toEqual([["save"], ["transform", 2, 0, 0, 2, 20, 1480], ["lineCap=", "round"], ["lineJoin=", "round"]]);
    expect(log.some(([name]) => name === "strokeRect")).toBe(false);
    expect(log.at(-1)).toEqual(["restore"]);
  });

  it("paints a see-through drawing on a layer first, so that its parts do not add up", () => {
    stubPath();
    const on = recorder();
    const layer = { width: 0, height: 0, getContext: () => on.ctx };
    vi.stubGlobal("document", { createElement: () => layer });
    const log = draw({ kind: "rect", ...box, color: ink, strokeWidth: 2, fillColor: paint, opacity: 0.5, look: "dashed" });
    expect(layer).toMatchObject({ width: 600, height: 800 });
    expect(on.log).toContainEqual(["transform", 2, 0, 0, 2, 20, 1480]);
    expect(on.log).toContainEqual(["fillStyle=", PAINT]);
    expect(log).toEqual([["globalAlpha=", 0.5], ["getTransform"], ["save"], ["resetTransform"], ["drawImage", layer, 0, 0], ["restore"]]);
  });
});

describe("drawing highlights", () => {
  const highlight = (style?: HighlightAnnotation["style"]): HighlightAnnotation => ({
    kind: "highlight", ...box, rects: [{ x: 10, y: 700, width: 50, height: 10 }], color: ink, opacity: 0.4, ...(style ? { style } : {}),
  });
  const line = (y: number): Call[] => [
    ["save"], ["globalAlpha=", 0.4], ["strokeStyle=", INK], ["lineCap=", "round"],
    ["lineWidth=", 2], ["beginPath"], ["moveTo", 20, y], ["lineTo", 120, y], ["stroke"], ["restore"],
  ];

  it("draws a line under the words or through them", () => {
    expect(draw(highlight("underline"))).toEqual(line(200 - 20 * 0.12));
    expect(draw(highlight("strikeout"))).toEqual(line(180 + 20 * 0.52));
  });

  it("tints the canvas under the text, or the page canvas without one", () => {
    const tint: Call[] = [
      ["save"], ["globalAlpha=", 0.4], ["globalCompositeOperation=", "multiply"], ["fillStyle=", INK],
      ["fillRect", 20, 180, 100, 20], ["restore"],
    ];
    const under = recorder();
    expect(draw(highlight(), 0, 2, { underText: under.ctx })).toEqual([]);
    expect(under.log).toEqual(tint);
    expect(draw(highlight())).toEqual(tint);
  });
});

describe("drawing text and notes", () => {
  const text = (more: Partial<TextAnnotation> = {}): TextAnnotation => ({
    kind: "text", page: 1, x: 100, y: 500, width: 80, content: "a b", color: ink, fontSize: 10,
    bold: false, italic: false, underline: false, alignment: "left", ...more,
  });

  it("covers the old words, then writes along the turned page", () => {
    const log = draw(text({ cover: { x: 90, y: 490, width: 20, height: 30, color: paint }, underline: true, alignment: "right" }), 90, 1);
    expect(log).toEqual([
      ["fillStyle=", PAINT], ["fillRect", 490, 90, 30, 20],
      ["save"], ["translate", 500, 100], ["rotate", (90 * Math.PI) / 180],
      ["font=", expect.stringMatching(/^normal 300 10px /)],
      ["fillStyle=", INK], ["textAlign=", "right"], ["fillText", "a b", 80, 0],
      ["strokeStyle=", INK], ["lineWidth=", 1], ["beginPath"], ["moveTo", 65, 0 - 10 * -0.12], ["lineTo", 80, 0 - 10 * -0.12], ["stroke"],
      ["restore"],
    ]);
  });

  it("paints the background of a text box around its lines", () => {
    const log = draw(text({ content: "a\nb", backgroundColor: paint }), 0, 1);
    const top = -(10 * 0.95 + 2), bottom = 12 + 10 * 0.3 + 2;
    expect(log).toContainEqual(["fillRect", -3, top, 86, bottom - top]);
    expect(log.filter(([name]) => name === "fillText")).toEqual([["fillText", "a", 0, 0], ["fillText", "b", 0, 12]]);
  });

  it("draws a note from its top corner and learns how far its text scrolls", () => {
    vi.stubGlobal("window", { devicePixelRatio: 1 });
    const note: NoteAnnotation = { kind: "note", page: 1, x: 100, y: 200, width: 170, height: 110, content: "a\n".repeat(9) + "a", color: paint };
    expect(noteScrollRoom(note)).toBe(0);
    const log = draw(note, 180, 1);
    expect(log.slice(0, 3)).toEqual([["save"], ["translate", 500, 310], ["rotate", (180 * Math.PI) / 180]]);
    expect(log.at(-1)).toEqual(["restore"]);
    expect(noteScrollRoom(note)).toBeCloseTo(48);
  });
});

describe("drawing pictures, stamps and marks", () => {
  it("scales the lines of a drawn signature to its box", () => {
    const segs = [0, 0, 1, 1, 2, 2, 3, 3, 2];
    const log = draw({ kind: "signature", ...box, imageData: "", vector: { w: 60, h: 80, segs }, color: ink });
    expect(log.slice(0, 4)).toEqual([["save"], ["translate", 20, 1480], ["scale", 1, 1], ["save"]]);
    expect(log).toContainEqual(["bezierCurveTo", 1, 1, 2, 2, 3, 3]);
    expect(log.slice(-2)).toEqual([["restore"], ["restore"]]);
  });

  it("waits for a picture, asks for the page again, then draws it", () => {
    const made: { onload: () => void; src: string; complete: boolean; naturalWidth: number }[] = [];
    vi.stubGlobal("Image", class {
      onload = () => {}; src = ""; complete = false; naturalWidth = 0;
      constructor() { made.push(this); }
    });
    const ann: Annotation = { kind: "image", ...box, imageData: "/9j/picture" };
    const redraw = vi.fn();
    expect(draw(ann, 0, 2, { redraw })).toEqual([]);
    expect(made[0].src).toBe("data:image/jpeg;base64,/9j/picture");
    Object.assign(made[0], { complete: true, naturalWidth: 10 });
    made[0].onload();
    expect(redraw).toHaveBeenCalledTimes(1);
    expect(draw(ann)).toEqual([["save"], ["translate", 20, 1480], ["drawImage", made[0], 0, 0, 60, 80], ["restore"]]);
    expect(made).toHaveLength(1);
  });

  it("fills every outline of a stamp at once", () => {
    const log = draw({ kind: "stamp", ...box, mark: "cross", color: ink });
    expect(log.slice(0, 3)).toEqual([["save"], ["fillStyle=", INK], ["beginPath"]]);
    expect(log.filter(([name]) => name === "closePath")).toHaveLength(STAMP_OUTLINES.cross.length);
    expect(log.slice(-2)).toEqual([["fill"], ["restore"]]);
  });

  const black: Call[] = [["fillStyle=", "#000"], ["fill"], ["strokeStyle=", "#000"], ["lineWidth=", 1.5], ["stroke"]];

  it("blackens the shape of a mark", () => {
    expect(draw({ kind: "redact", ...box })).toEqual([["beginPath"], ["rect", 20, 1480, 60, 80], ...black]);
    expect(draw({ kind: "redact", ...box, shape: "ellipse" })).toEqual([["beginPath"], ["ellipse", 50, 1520, 30, 40, 0, 0, Math.PI * 2], ...black]);
    expect(draw({ kind: "redact", ...box, shape: "lasso", points: [[0, 0], [1, 0], [0, 1]] })).toEqual([
      ["beginPath"], ["moveTo", 20, 1560], ["lineTo", 80, 1560], ["lineTo", 20, 1480], ["closePath"], ...black,
    ]);
  });
});
