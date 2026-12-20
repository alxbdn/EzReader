import type { PDFWorker } from "pdfjs-dist";
import type { PdfjsLib } from "./pdfjs";

let spareWorker: PDFWorker | null = null;
let spareTimer: ReturnType<typeof setTimeout> | null = null;

function canUseWorkers(lib: PdfjsLib | null | undefined): lib is PdfjsLib {
  return Boolean(lib && typeof Worker !== "undefined" && typeof lib.PDFWorker === "function");
}

function runWhenIdle(fn: () => void, delayMs: number): void {
  if (spareTimer !== null) clearTimeout(spareTimer);
  spareTimer = setTimeout(() => {
    spareTimer = null;
    const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) ric(fn, { timeout: 1500 });
    else fn();
  }, delayMs);
}

function ensureSpare(lib: PdfjsLib): void {
  if (!canUseWorkers(lib)) return;
  if (spareWorker && !spareWorker.destroyed) return;
  try {
    spareWorker = new lib.PDFWorker();
  } catch {
    spareWorker = null;
  }
}

export function warmPdfWorker(lib: PdfjsLib): void {
  if (!canUseWorkers(lib) || (spareWorker && !spareWorker.destroyed)) return;
  runWhenIdle(() => ensureSpare(lib), 0);
}

export function takePdfWorker(lib: PdfjsLib | null | undefined): PDFWorker | undefined {
  if (!canUseWorkers(lib)) return undefined;
  let worker: PDFWorker | undefined;
  if (spareWorker && !spareWorker.destroyed) {
    worker = spareWorker;
  } else {
    try {
      worker = new lib.PDFWorker();
    } catch {
      worker = undefined;
    }
  }
  spareWorker = null;
  runWhenIdle(() => ensureSpare(lib), 600);
  return worker;
}

export function resetSparePdfWorker(): void {
  if (spareTimer !== null) {
    clearTimeout(spareTimer);
    spareTimer = null;
  }
  spareWorker?.destroy();
  spareWorker = null;
}
