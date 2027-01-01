import { describe, expect, it } from "vitest";
import type { BrushKind, InkAnnotation, RectAnnotation, ShapeLook } from "../models";
import { brushParts, drawingOf, shapeParts, smoothArrow, withDrawing } from "../strokes";

const red = { r: 229, g: 57, b: 53 };
const LOOKS: ShapeLook[] = ["clean", "quill", "brush", "sketch", "dashed", "cartoon"];
const BRUSHES: Exclude<BrushKind, "pen">[] = ["fountain", "marker", "brush", "pencil", "airbrush"];

const frame = (more: Partial<RectAnnotation> = {}): RectAnnotation => ({
  kind: "rect", page: 1, x: 100, y: 200, width: 120, height: 60, color: red, strokeWidth: 2, ...more,
});
const ink = (more: Partial<InkAnnotation> = {}): InkAnnotation => ({
  kind: "ink", page: 1, x: 100, y: 200, width: 100, height: 50, points: [[0, 0], [0.5, 0.7], [1, 1]], color: red, strokeWidth: 3, ...more,
});
const spots = (parts: { lines: [number, number][][] }[]) => parts.flatMap((p) => p.lines.flat());

describe("looks of a shape", () => {
  it("leaves a clean frame and a pen stroke as they are", () => {
    for (const ann of [frame(), frame({ look: "clean" }), frame({ look: "brush", strokeWidth: 0 }), ink(), ink({ calligraphy: true })]) {
      expect(drawingOf(ann)).toBeNull();
      expect(withDrawing(ann)).toBe(ann);
    }
  });

  it("does not trust a look or a brush from a file", () => {
    expect(drawingOf(frame({ look: "constructor" as ShapeLook }))).toBeNull();
    expect(drawingOf(ink({ brush: "toString" as BrushKind }))).toBeNull();
    expect(drawingOf(ink({ arrow: true, look: "neon" as ShapeLook }))).toEqual(drawingOf(ink({ arrow: true })));
  });

  it("draws every look the same way each time, close to its shape", () => {
    for (const look of LOOKS.slice(1)) {
      const first = withDrawing(frame({ look }));
      expect(withDrawing(frame({ look }))).toEqual(first);
      for (const [x, y] of spots((first as { drawing: { lines: [number, number][][] }[] }).drawing)) {
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
        expect(x).toBeGreaterThan(90);
        expect(x).toBeLessThan(230);
        expect(y).toBeGreaterThan(190);
        expect(y).toBeLessThan(270);
      }
    }
  });

  it("gives every arrow a head at the end of the gesture, even a very short one", () => {
    for (const look of LOOKS) {
      for (const length of [4, 30, 300]) {
        const all = spots(shapeParts("arrow", [[0, 0], [length, 0]], look, 3));
        expect(all.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
        expect(Math.max(...all.map(([x]) => x))).toBeGreaterThan(length - 1.5);
        expect(Math.min(...all.map(([x]) => x))).toBeGreaterThan(-6);
      }
    }
  });

  it("puts the background below the stroke", () => {
    const blue = { r: 0, g: 0, b: 255 };
    const drawing = drawingOf(frame({ look: "cartoon", fillColor: blue }))!;
    expect(drawing[0]).toMatchObject({ closed: true, fill: blue });
    expect(drawing.at(-1)).toMatchObject({ stroke: red });
  });

  it("draws again after an edit, and not after a move", () => {
    const ann = frame({ look: "sketch" });
    const first = drawingOf(ann);
    ann.x += 40;
    expect(drawingOf(ann)).toBe(first);
    ann.width += 40;
    expect(drawingOf(ann)).not.toBe(first);
  });
});

describe("brushes", () => {
  const wave = Array.from({ length: 200 }, (_, i): [number, number] => [i * 2, 30 * Math.sin(i / 12)]);

  it("draws every brush as vectors within its thickness", () => {
    for (const brush of BRUSHES) {
      const all = spots(brushParts(wave, brush, 8));
      expect(all.length).toBeGreaterThan(20);
      expect(Math.max(...all.map(([, y]) => Math.abs(y)))).toBeLessThan(42);
    }
  });

  it("keeps a very long pencil stroke light", () => {
    const long = Array.from({ length: 6000 }, (_, i): [number, number] => [i * 3, (i % 7) * 4]);
    expect(brushParts(long, "pencil", 12)[0].lines.length).toBeLessThanOrEqual(10000);
  });

  it("follows the pressure of a pen", () => {
    const height = (pressure: number) => {
      const line = Array.from({ length: 50 }, (_, i): [number, number] => [i * 4, 0]);
      return Math.max(...spots(brushParts(line, "fountain", 8, line.map(() => pressure))).map(([, y]) => y));
    };
    expect(height(1)).toBeGreaterThan(height(0.3) * 1.5);
  });
});

describe("the gesture of an arrow", () => {
  it("becomes straight when it is nearly straight", () => {
    const shaky = Array.from({ length: 60 }, (_, i): [number, number] => [i * 3, i % 2 ? 1.5 : -1.5]);
    shaky[0] = [0, 0];
    expect(smoothArrow(shaky)).toEqual([[0, 0], shaky.at(-1)]);
    expect(smoothArrow([[1, 2], [30, 40]])).toEqual([[1, 2], [30, 40]]);
  });

  it("keeps a curve and its two ends", () => {
    const curve = Array.from({ length: 80 }, (_, i): [number, number] => [100 * Math.cos(i / 50), 100 * Math.sin(i / 50) + (i % 2)]);
    const smooth = smoothArrow(curve);
    expect(smooth.length).toBeGreaterThan(10);
    expect(smooth[0]).toEqual(curve[0]);
    expect(smooth.at(-1)).toEqual(curve.at(-1));
  });

  it("keeps a gesture that turns back on itself", () => {
    const back: [number, number][] = [...Array.from({ length: 40 }, (_, i): [number, number] => [i * 4, 0]), ...Array.from({ length: 20 }, (_, i): [number, number] => [156 - i * 4, 1])];
    expect(smoothArrow(back).length).toBeGreaterThan(2);
  });
});
