import { describe, expect, it } from "vitest";
import type { PDFPageProxy } from "pdfjs-dist";
import { cleanScanScale } from "../pdf-file-render";

const page = (width: number, height: number) => ({ getViewport: () => ({ width, height }) }) as unknown as PDFPageProxy;

describe("cleanScanScale", () => {
  it("keeps 300 dpi for an A4 page", () => {
    expect(cleanScanScale(page(595, 842), 300)).toBeCloseTo(300 / 72);
  });

  it.each([[1227, 2130], [1130, 2576], [300, 9000]])("keeps a %d x %d pt phone scan inside the backend limits", (w, h) => {
    const scale = cleanScanScale(page(w, h), 300);
    expect(Math.ceil(Math.max(w, h) * scale)).toBeLessThanOrEqual(8000);
    expect(w * h * scale * scale).toBeLessThanOrEqual(12e6 + 1);
  });
});
