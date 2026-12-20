import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetSparePdfWorker, takePdfWorker, warmPdfWorker } from "../pdf-worker";
import type { PdfjsLib } from "../pdfjs";

describe("pre-warmed PDF.js worker pool", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetSparePdfWorker();
  });

  afterEach(() => {
    resetSparePdfWorker();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("returns undefined when browser workers are unavailable", () => {
    vi.stubGlobal("Worker", undefined);
    const fakeLib = { PDFWorker: class {} } as unknown as PdfjsLib;
    expect(takePdfWorker(fakeLib)).toBeUndefined();
  });

  it("hands out the pre-warmed spare worker and replenishes the next one on idle", () => {
    vi.stubGlobal("Worker", class {});
    let created = 0;
    class FakePdfWorker {
      id = ++created;
      destroyed = false;
      destroy(): void {
        this.destroyed = true;
      }
    }
    const fakeLib = { PDFWorker: FakePdfWorker } as unknown as PdfjsLib;

    warmPdfWorker(fakeLib);
    vi.advanceTimersByTime(50);
    expect(created).toBe(1);

    const first = takePdfWorker(fakeLib) as unknown as FakePdfWorker;
    expect(first.id).toBe(1);
    expect(created).toBe(1);

    vi.advanceTimersByTime(700);
    expect(created).toBe(2);

    const second = takePdfWorker(fakeLib) as unknown as FakePdfWorker;
    expect(second.id).toBe(2);
    expect(created).toBe(2);
  });

  it("replaces a spare worker that was destroyed before being claimed", () => {
    vi.stubGlobal("Worker", class {});
    const instances: Array<{ id: number; destroyed: boolean; destroy: () => void }> = [];
    class FakePdfWorker {
      id = instances.length + 1;
      destroyed = false;
      constructor() {
        instances.push(this);
      }
      destroy(): void {
        this.destroyed = true;
      }
    }
    const fakeLib = { PDFWorker: FakePdfWorker } as unknown as PdfjsLib;

    warmPdfWorker(fakeLib);
    vi.advanceTimersByTime(50);
    expect(instances).toHaveLength(1);
    instances[0]!.destroy();

    const claimed = takePdfWorker(fakeLib) as unknown as FakePdfWorker;
    expect(claimed.id).toBe(2);
  });
});
