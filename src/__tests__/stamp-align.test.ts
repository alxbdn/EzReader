import { describe, expect, it } from "vitest";
import type { Pixels, Point, Quad } from "../page-adjustment";
import { squareToQuad } from "../page-adjustment";
import { alignedQuad, isConvex } from "../stamp-align";
import { flatQuad } from "../stamp-cropper";
import { croppedPaper, isUpright, paperColor, regionSize } from "../stamp-maker";

const W = 300, H = 200;

function draw(ink: (x: number, y: number) => boolean, w = W, h = H): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data.set(ink(x + 0.5, y + 0.5) ? [25, 25, 28, 255] : [235, 233, 226, 255], (y * w + x) * 4);
  }
  return { data, width: w, height: h };
}

const inside = (q: Quad) => (x: number, y: number) => q.every(([ax, ay], i) => {
  const [bx, by] = q[(i + 1) % 4]!;
  return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
});

const within = (q: Quad, m: number): Quad => {
  const map = squareToQuad(q);
  return [map(m, m), map(1 - m, m), map(1 - m, 1 - m), map(m, 1 - m)];
};

const frame = (q: Quad) => {
  const outer = inside(q), inner = inside(within(q, 0.05));
  return (x: number, y: number) => outer(x, y) && !inner(x, y);
};

const away = (got: Quad, want: Quad) => Math.max(...got.map((p, i) => Math.hypot(p[0] - want[i]![0], p[1] - want[i]![1])));

describe("alignedQuad", () => {
  const slanted: Quad = [[62, 38], [262, 66], [250, 168], [34, 142]];

  it("finds the four sides of a slanted frame seen in perspective", () => {
    expect(away(alignedQuad(draw(frame(slanted))), slanted)).toBeLessThan(4);
  });

  it("finds the frame with a gap in it and text inside", () => {
    const ring = frame(slanted), map = squareToQuad(slanted);
    const words = Array.from({ length: 12 }, (_, i) => map(0.2 + (i % 6) * 0.1, i < 6 ? 0.35 : 0.6));
    const px = draw((x, y) => (ring(x, y) && !(x < 70 && y > 85 && y < 100)) || words.some(([a, b]) => Math.abs(x - a) < 5 && Math.abs(y - b) < 4));
    expect(away(alignedQuad(px), slanted)).toBeLessThan(4);
  });

  it("does not take a solid dark object for a frame", () => {
    const q = alignedQuad(draw((x, y) => x > 60 && x < 240 && y > 50 && y < 150));
    expect(away(q, [[0, 0], [W, 0], [W, H], [0, H]])).toBeLessThan(0.01);
  });

  it.each([["round", 1], ["oval", 1.5]])("leaves a stamp that is %s as it is", (_, wide) => {
    const q = alignedQuad(draw((x, y) => Math.abs(Math.hypot((x - 150) / wide, y - 100) - 80) < 4));
    expect(isUpright(q)).toBe(true);
    expect(regionSize(q)).toEqual({ w: W, h: H });
  });

  it("turns with the lines of text when there is no frame", () => {
    const deg = 6, s = Math.sin((deg * Math.PI) / 180), c = Math.cos((deg * Math.PI) / 180);
    const q = alignedQuad(draw((x, y) => {
      const u = (x - W / 2) * c + (y - H / 2) * s, v = (y - H / 2) * c - (x - W / 2) * s;
      return Math.abs(u) < 100 && [-40, -10, 20, 50].some((row) => Math.abs(v - row) < 6) && Math.floor(u / 7) % 3 !== 0;
    }));
    const found = (Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]) * 180) / Math.PI;
    expect(found).toBeCloseTo(deg, 0);
    expect(regionSize(q).w).toBeCloseTo(W);
  });

  it("does nothing on an empty picture", () => {
    expect(isUpright(alignedQuad(draw(() => false)))).toBe(true);
  });
});

describe("croppedPaper", () => {
  it("reads the paper inside a dark frame that touches the edges", () => {
    const px = draw((x, y) => x < 12 || y < 12 || x > W - 12 || y > H - 12);
    expect(paperColor(px)).toEqual({ r: 25, g: 25, b: 28 });
    expect(croppedPaper(px)).toEqual({ r: 235, g: 233, b: 226 });
  });

  it("keeps the edge colour when ink covers most of the picture", () => {
    const px = draw((x, y) => x > 12 && y > 12 && x < W - 12 && y < H - 12);
    expect(croppedPaper(px)).toEqual({ r: 235, g: 233, b: 226 });
  });
});

describe("flatQuad", () => {
  it("adds a margin around the straightened area on the same plane", () => {
    const q: Quad = [[62, 38], [262, 66], [250, 168], [34, 142]];
    const { quad, margin } = flatQuad(q);
    const map = squareToQuad(quad), a = margin / (1 + 2 * margin), b = 1 - a;
    const back = ([[a, a], [b, a], [b, b], [a, b]] as Quad).map(([u, v]): Point => map(u, v)) as Quad;
    expect(margin).toBeGreaterThan(0);
    expect(away(back, q)).toBeLessThan(0.01);
  });

  it("knows a crossed shape", () => {
    expect(isConvex([[0, 0], [1, 0], [1, 1], [0, 1]])).toBe(true);
    expect(isConvex([[0, 0], [1, 0], [0, 1], [1, 1]])).toBe(false);
  });
});
