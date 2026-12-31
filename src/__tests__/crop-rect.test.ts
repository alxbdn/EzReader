import { describe, expect, it } from "vitest";
import { dragRect, type CropRect } from "../crop-rect";

const box: CropRect = { l: 0.2, t: 0.3, r: 0.6, b: 0.7 };
const close = (got: CropRect, want: CropRect) => {
  for (const side of ["l", "t", "r", "b"] as const) expect(got[side]).toBeCloseTo(want[side]);
};

describe("dragRect", () => {
  it("moves only the sides of the handle", () => {
    close(dragRect(box, "nw", 0.1, -0.1, 0.04), { l: 0.3, t: 0.2, r: 0.6, b: 0.7 });
    close(dragRect(box, "e", 0.1, 0.5, 0.04), { l: 0.2, t: 0.3, r: 0.7, b: 0.7 });
    close(dragRect(box, "s", 0.5, 0.1, 0.04), { l: 0.2, t: 0.3, r: 0.6, b: 0.8 });
  });

  it("keeps the box in the picture and larger than the minimum", () => {
    close(dragRect(box, "se", 5, 5, 0.04), { l: 0.2, t: 0.3, r: 1, b: 1 });
    close(dragRect(box, "se", -5, -5, 0.04), { l: 0.2, t: 0.3, r: 0.24, b: 0.34 });
    close(dragRect(box, "nw", 5, 5, 0.04), { l: 0.56, t: 0.66, r: 0.6, b: 0.7 });
  });

  it("moves the whole box without changing its size", () => {
    close(dragRect(box, "move", 0.1, 0.1, 0.04), { l: 0.3, t: 0.4, r: 0.7, b: 0.8 });
    close(dragRect(box, "move", 5, -5, 0.04), { l: 0.6, t: 0, r: 1, b: 0.4 });
  });
});
