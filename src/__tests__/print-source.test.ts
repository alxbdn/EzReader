// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { sheetOfPage, type Rect } from "../print-layout";
import type { PrintSource } from "../print-source";

const openPdfFile = vi.fn();
vi.mock("../pdf-file-render", () => ({
  openPdfFile,
  shownPageSize: (page: { width: number; height: number }) => page,
  drawPlacedPage: vi.fn(),
}));

const { PdfPrintSource, renderForPrint } = await import("../print-source");

const pdf = (width: number) => ({ numPages: 3, getPage: async () => ({ width, height: 800 }), loadingTask: { destroy: vi.fn(async () => {}) } });

describe("PdfPrintSource", () => {
  it("shows the open document when nothing waits to be saved", async () => {
    const shown = pdf(600);
    const source = new PdfPrintSource(shown as never, null);
    expect(await source.pageSize(1)).toEqual({ width: 600, height: 800 });
    await source.dispose();
    expect(shown.loadingTask.destroy).not.toHaveBeenCalled();
    expect(openPdfFile).not.toHaveBeenCalled();
  });

  it("makes one copy with the changes, and closes it", async () => {
    const copy = pdf(300);
    openPdfFile.mockResolvedValue(copy);
    const edited = vi.fn(async () => "/tmp/current.pdf");
    const source = new PdfPrintSource(pdf(600) as never, edited);
    expect(edited).not.toHaveBeenCalled();
    expect(await source.pageSize(1)).toEqual({ width: 300, height: 800 });
    await source.pageSize(2);
    expect(edited).toHaveBeenCalledTimes(1);
    await source.dispose();
    expect(copy.loadingTask.destroy).toHaveBeenCalledTimes(1);
  });
});

describe("renderForPrint", () => {
  it("draws only the part of each page that is on the paper", async () => {
    const parts: Rect[] = [];
    const source: PrintSource = {
      pageCount: 3,
      pageSize: async () => ({ width: 600, height: 800 }),
      draw: async (_page, _placed, part) => {
        parts.push(part);
        return { toDataURL: () => "data:image/jpeg;base64,QUJD" } as HTMLCanvasElement;
      },
      dispose: async () => {},
    };
    const pages = await renderForPrint(source, [1, 3], sheetOfPage({ width: 600, height: 800 }), 800);
    expect(pages).toEqual([1, 2].map(() => ({ jpeg: "QUJD", x: 0, y: 0, width: 600, height: 800 })));
    expect(parts).toHaveLength(2);
  });
});
