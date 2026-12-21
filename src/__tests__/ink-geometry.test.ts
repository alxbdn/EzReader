import { describe, expect, it } from "vitest";
import { buildRibbonPolygon, strokeHitSegment } from "../ink-geometry";

describe("ink ribbon geometry", () => {
  it("scales stroke width with stylus pressure", () => {
    const pts: [number, number][] = [[0, 0], [10, 0], [20, 0]];
    const poly = buildRibbonPolygon(pts, 4, [0.2, 0.5, 1.0], false);
    expect(poly).toHaveLength(6);
    const startThickness = Math.abs(poly[0][1] - poly[5][1]);
    const endThickness = Math.abs(poly[2][1] - poly[3][1]);
    expect(endThickness).toBeGreaterThan(startThickness * 2);
  });

  it("applies a constant angled chisel nib in calligraphy mode", () => {
    const horiz = buildRibbonPolygon([[0, 0], [40, 0]], 6, undefined, true);
    const vert = buildRibbonPolygon([[0, 0], [0, 40]], 6, undefined, true);
    expect(horiz).toHaveLength(4);
    expect(vert).toHaveLength(4);
    expect(Math.abs(horiz[0][0] - horiz[3][0])).toBeCloseTo(Math.abs(vert[0][0] - vert[3][0]), 4);
  });
});

describe("stroke eraser hit detection", () => {
  it("detects crossing and near-miss eraser segments accurately", () => {
    const stroke: [number, number][] = [[10, 10], [90, 10], [90, 80]];
    expect(strokeHitSegment(stroke, 50, 0, 50, 20, 2)).toBe(true);
    expect(strokeHitSegment(stroke, 50, 14, 60, 14, 6)).toBe(true);
    expect(strokeHitSegment(stroke, 50, 30, 60, 30, 6)).toBe(false);
    expect(strokeHitSegment([], 0, 0, 10, 10, 5)).toBe(false);
  });
});
