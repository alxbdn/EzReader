const CHISEL_RAD = (35 * Math.PI) / 180;
const CHISEL_COS = Math.cos(CHISEL_RAD);
const CHISEL_SIN = Math.sin(CHISEL_RAD);

export function buildRibbonPolygon(
  pts: readonly [number, number][],
  baseWidth: number,
  pressures?: readonly number[],
  calligraphy = false,
): [number, number][] {
  const n = pts.length;
  if (n < 2) return [];
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const rawP = pressures && i < pressures.length ? pressures[i] : 0.65;
    const p = Number.isFinite(rawP) ? Math.min(1, Math.max(0.15, rawP)) : 0.65;
    const half = Math.max(0.35, baseWidth * (0.35 + 1.15 * p) * 0.5);
    let ox = 0;
    let oy = half;
    if (calligraphy) {
      ox = CHISEL_COS * half;
      oy = CHISEL_SIN * half;
    } else {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(n - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dy = next[1] - prev[1];
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        ox = (-dy / len) * half;
        oy = (dx / len) * half;
      }
    }
    left.push([pts[i][0] + ox, pts[i][1] + oy]);
    right.push([pts[i][0] - ox, pts[i][1] - oy]);
  }
  right.reverse();
  return [...left, ...right];
}

function pointToSegmentDistSq(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const ex = px - ax;
    const ey = py - ay;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ex = px - cx;
  const ey = py - cy;
  return ex * ex + ey * ey;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const cross = (ux: number, uy: number, vx: number, vy: number) => ux * vy - uy * vx;
  const d1 = cross(dx - cx, dy - cy, ax - cx, ay - cy);
  const d2 = cross(dx - cx, dy - cy, bx - cx, by - cy);
  const d3 = cross(bx - ax, by - ay, cx - ax, cy - ay);
  const d4 = cross(bx - ax, by - ay, dx - ax, dy - ay);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

export function strokeHitSegment(
  pts: readonly [number, number][],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
): boolean {
  if (pts.length === 0) return false;
  const rSq = radius * radius;
  if (pts.length === 1) {
    return pointToSegmentDistSq(pts[0][0], pts[0][1], ax, ay, bx, by) <= rSq;
  }
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1];
    const [x1, y1] = pts[i];
    if (segmentsIntersect(x0, y0, x1, y1, ax, ay, bx, by)) return true;
    if (pointToSegmentDistSq(ax, ay, x0, y0, x1, y1) <= rSq) return true;
    if (pointToSegmentDistSq(bx, by, x0, y0, x1, y1) <= rSq) return true;
    if (pointToSegmentDistSq(x0, y0, ax, ay, bx, by) <= rSq) return true;
    if (pointToSegmentDistSq(x1, y1, ax, ay, bx, by) <= rSq) return true;
  }
  return false;
}
